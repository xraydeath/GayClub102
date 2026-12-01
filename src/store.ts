import { signal, computed, batch } from "@preact/signals";
import { G102, LiveState } from "./core/device";
import { knownMice, requestMouse, SUPPORTED_PIDS, isHidppInterface, crcCCITT } from "./core/hidpp";
import {
  Binding, Led, Macro, Profile, bindingBytes, bindingLabel, cloneProfile, fixLegacy, ledBytes, looksLegacy,
  macroBytes, packMacros, parseMacro, sameBinding,
} from "./core/model";
import { G102_BUTTONS, G102_DEFAULTS, LibAction, templateSteps } from "./core/presets";
import { log } from "./core/diag";
import { tr } from "./core/i18n";

// ---------- состояние ----------

export const device = signal<G102 | null>(null);
export const live = signal<LiveState | null>(null);
export const profile = signal<Profile | null>(null);
export const saved = signal<Profile | null>(null);
/** Макросы в мыши (и те, что уйдут туда при записи): у каждого сектор и смещение. */
export const macros = signal<Macro[]>([]);
/**
 * Библиотека макросов на сайте (хранится в браузере). Сюда же попадают макросы, прочитанные из мыши.
 * В мышь макрос уходит, только когда его назначили на кнопку.
 */
function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export const library = signal<Macro[]>(readJson<Macro[]>("gc102.macroLib", []));
library.subscribe((v) => { try { localStorage.setItem("gc102.macroLib", JSON.stringify(v)); } catch { /* переполнено */ } });
export const savedMacros = signal<Macro[]>([]);
export const legacyFixed = signal(0);
export const busy = signal(false);
export const toast = signal<{ text: string; tone?: "error" | "ok"; id: number } | null>(null);
export const scrubbing = signal(false);
const rawMacroSectors = { value: new Map<number, number[]>() };

export const hidSupported = typeof navigator !== "undefined" && "hid" in navigator;

let toastId = 0;
export function say(text: string, tone?: "error" | "ok") {
  log(`сообщение: ${text}`);
  toast.value = { text, tone, id: ++toastId };
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- подключение ----------

export async function connect(dev?: HIDDevice) {
  try {
    busy.value = true;
    const d = dev ?? (await requestMouse());
    if (!d) { busy.value = false; return; }
    log(`подключение: ${d.productName} ${d.productId.toString(16)}`);
    const g = await G102.open(d);
    if (await g.ensureOnboard()) say(tr("Мышь оставалась в host-режиме — вернул встроенную память", "Mouse was in host mode — switched back to onboard memory"));
    device.value = g;
    await refresh();
  } catch (e) {
    const msg = errText(e);
    const osHint = /Win/i.test(navigator.platform)
      ? tr("полностью закройте G HUB и Logi Options+ в трее", "completely close G HUB and Logi Options+ in the tray")
      : /Linux/i.test(navigator.platform)
      ? tr("проверьте udev-права на /dev/hidraw* и закройте Piper/ratbagd", "check udev permissions on /dev/hidraw* and close Piper/ratbagd")
      : tr("закройте G HUB и разрешите браузеру «Мониторинг ввода» в настройках macOS", "close G HUB and allow Input Monitoring for the browser in macOS settings");
    say(/open|access|NotAllowed|SecurityError/i.test(msg)
      ? tr(`Нет доступа к мыши: ${osHint}`, `No access to mouse: ${osHint}`)
      : tr(`Не удалось подключиться: ${msg}`, `Failed to connect: ${msg}`), "error");
  } finally {
    busy.value = false;
  }
}

export async function disconnect() {
  const g = device.value;
  await endLive();
  batch(() => {
    device.value = null; profile.value = null; saved.value = null;
    macros.value = []; savedMacros.value = []; live.value = null;
  });
  await g?.close();
}

export async function autoConnect() {
  if (new URLSearchParams(location.search).has("demo")) {
    const { demoDevice } = await import("./core/demo");
    device.value = demoDevice();
    await refresh();
    say(tr("Демо-режим: мышь не нужна, изменения живут только в браузере", "Demo mode: no mouse needed, changes live in browser only"));
    return;
  }
  if (!hidSupported) return;
  const list = await knownMice();
  const d = list.find((x) => SUPPORTED_PIDS.has(x.productId)) ?? list[0];
  if (d) await connect(d);
  navigator.hid.addEventListener("disconnect", (e) => {
    log(`HID отключено: ${e.device.productName}`);
    if (device.value && e.device === device.value.hid.dev) {
      batch(() => { device.value = null; profile.value = null; saved.value = null; live.value = null; });
      say(tr("Мышь отключена — подключите её снова", "Mouse disconnected — reconnect it"));
    }
  });
  navigator.hid.addEventListener("connect", (e) => {
    log(`HID подключено: ${e.device.productName}`);
    if (!device.value && isHidppInterface(e.device)) setTimeout(() => connect(e.device), 800);
  });
}

// ---------- чтение / запись ----------

/** Названия макросов живут в браузере: ключ — содержимое макроса (в мышь пишутся только шаги). */
const NAMES_KEY = "gc102.macroNames";
const macroKey = (m: Macro) => macroBytes(m).join(",");
function rememberNames(list: Macro[]) {
  const map = readJson<Record<string, string>>(NAMES_KEY, {});
  for (const m of list) map[macroKey(m)] = m.name;
  try { localStorage.setItem(NAMES_KEY, JSON.stringify(map)); } catch { /* переполнено */ }
}
function nameFor(m: Macro): string {
  const map = readJson<Record<string, string>>(NAMES_KEY, {});
  return map[macroKey(m)] ?? m.name;
}

function extractMacros(sectors: Map<number, number[]>, p: Profile): Macro[] {
  const seen = new Set<string>();
  const out: Macro[] = [];
  let n = 1;
  for (const b of [...p.buttons, ...p.altButtons]) {
    if (b.kind !== "macro") continue;
    const key = `${b.page}:${b.offset}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const data = sectors.get(b.page);
    const m = data && parseMacro(data, b.page, b.offset, `Макрос ${n}`);
    if (m) { out.push({ ...m, name: nameFor(m) }); n++; }
  }
  return out;
}

macros.subscribe((list) => { if (list.length) rememberNames(list); });

export async function refresh(message?: string) {
  const g = device.value;
  if (!g) return;
  busy.value = true;
  try {
    const p = await g.readProfile();
    const sectors = await g.readMacroSectors();
    const read = extractMacros(sectors, p);
    const legacy = read.filter(looksLegacy).length;
    const st = await g.liveState();
    rawMacroSectors.value = sectors;
    const linked = linkLibrary(read.map((m) => (looksLegacy(m) ? fixLegacy(m) : m)));
    batch(() => {
      profile.value = p;
      saved.value = cloneProfile(p);
      savedMacros.value = read.map((m, i) => ({ ...m, libId: linked[i].libId }));
      macros.value = linked;
      legacyFixed.value = legacy;
      live.value = st;
    });
    if (message) say(message, "ok");
  } catch (e) {
    say(`Ошибка чтения: ${errText(e)}`, "error");
  } finally {
    busy.value = false;
  }
}

/** Что изменилось относительно мыши — по байтам, которые уйдут в мышь. */
export const changes = computed<string[]>(() => {
  const p = profile.value, s = saved.value;
  const out: string[] = [];
  if (p && s) {
    if (p.dpi.join() !== s.dpi.join() || p.defaultDpi !== s.defaultDpi || p.shiftDpi !== s.shiftDpi) out.push("DPI");
    if (p.reportRate !== s.reportRate) out.push(tr("частота опроса", "polling rate"));
    const bb = (l: Binding[]) => l.map((x) => bindingBytes(x).join()).join("|");
    if (bb(p.buttons) !== bb(s.buttons) || bb(p.altButtons) !== bb(s.altButtons)) out.push(tr("назначения кнопок", "button bindings"));
    const lb = (l: Led[]) => l.map((x) => ledBytes(x).join()).join("|");
    if (lb([...p.leds, ...p.altLeds]) !== lb([...s.leds, ...s.altLeds])) out.push(tr("подсветка", "lighting"));
    if (p.name !== s.name) out.push(tr("имя профиля", "profile name"));
  }
  const mb = (l: Macro[]) => l.map((m) => macroBytes(m).join()).join("|");
  const now = usedMacros(macros.value, p), was = usedMacros(savedMacros.value, s);
  if (mb(now) !== mb(was)) {
    const onlyFix = legacyFixed.value > 0 && mb(now) === mb(was.map((m) => (looksLegacy(m) ? fixLegacy(m) : m)));
    out.push(onlyFix ? tr("исправление макроса", "macro fix") : tr("макросы", "macros"));
  }
  return out;
});

export function revert() {
  batch(() => {
    if (saved.value) profile.value = cloneProfile(saved.value);
    macros.value = savedMacros.value;
  });
  void endLive();
}

export async function write() {
  const g = device.value;
  let p = profile.value;
  if (!g || !p) return;
  busy.value = true;
  guardUntil = Date.now() + 15000;
  log(`--- запись: ${changes.value.join(", ")}`);
  try {
    const sig = (l: Macro[]) => l.map((m) => `${m.page}:${m.offset}:${macroBytes(m).join()}`).join("|");
    const used = usedMacros(macros.value, p);
    if (sig(used) !== sig(usedMacros(savedMacros.value, saved.value))) {
      const packed = packMacros(used, g.info.sectorCount, g.info.sectorSize);
      // после перечитывания связать макросы мыши с теми же записями библиотеки, а не с похожими
      pendingLinks = new Map(packed.placed.filter((m) => m.libId).map((m) => [`${m.page}:${m.offset}`, m.libId!]));
      const remap = (l: Binding[]) => l.map((b): Binding => {
        if (b.kind !== "macro") return b;
        const t = packed.remap.get(`${b.page}:${b.offset}`);
        return t ? { kind: "macro", page: t.page, offset: t.offset } : b;
      });
      p = { ...p, buttons: remap(p.buttons), altButtons: remap(p.altButtons) };
      await g.writeMacroSectors(packed.sectors, rawMacroSectors.value);
    }
    if (!pendingLinks.size) pendingLinks = new Map(used.filter((m) => m.libId).map((m) => [`${m.page}:${m.offset}`, m.libId!]));
    rememberNames(macros.value);
    log("запись профиля");
    await g.writeProfile(p);
    log("перечитывание профиля мышью (host → память)");
    await g.reloadProfile(); // новые настройки вступают в силу сразу
    liveTouched = false;
    await refresh(tr("Записано в мышь", "Written to mouse"));
    log("--- запись завершена");
  } catch (e) {
    say(tr(`Ошибка записи: ${errText(e)}`, `Write error: ${errText(e)}`), "error");
  } finally {
    busy.value = false;
  }
}

/** Несколько секунд после записи закрытие вкладки спрашивает подтверждение (см. App). */
let guardUntil = 0;
export const closeGuarded = () => busy.value || Date.now() < guardUntil || changes.value.length > 0;

// ---------- изменения профиля ----------

export function edit(fn: (p: Profile) => void) {
  const p = profile.value;
  if (!p) return;
  const next = cloneProfile(p);
  fn(next);
  profile.value = next;
}

export function addMacro(name: string, steps: Macro["steps"], libId?: string): Macro {
  const g = device.value;
  const maxSector = Math.max(2, (g?.info.sectorCount ?? 16) - 1);
  // Место временное (при записи макросы всё равно перепаковываются), но ключ «сектор:смещение»
  // должен быть уникальным — по нему кнопка находит свой макрос.
  const used = new Set(macros.value.map((m) => `${m.page}:${m.offset}`));
  let page = 2, offset = 0;
  while (used.has(`${page}:${offset}`)) { if (page < maxSector) page++; else offset++; }
  const m: Macro = { id: crypto.randomUUID(), name, page, offset, steps, libId };
  macros.value = [...macros.value, m];
  return m;
}

export function assign(action: LibAction, index: number, alt: boolean) {
  let binding: Binding;
  if (action.kind === "lib") {
    const lib = library.value.find((x) => x.id === action.id);
    if (!lib) return;
    binding = macroBindingFor(lib);
  } else if (action.kind === "steps") {
    const m = addMacro(action.name, action.steps);
    binding = { kind: "macro", page: m.page, offset: m.offset };
  } else if (action.kind === "template") {
    const t = templateSteps(action.id);
    if (!t) return;
    binding = macroBindingFor(newLibraryMacro(t.name, t.steps));
  } else {
    binding = action.binding;
  }
  // Кнопка G-Shift одна и та же на обоих слоях (как в G HUB): иначе при зажатом G-Shift
  // она получила бы назначение второго слоя.
  const p0 = profile.value;
  if (alt && p0 && isGShift(p0.buttons[index]) && !isGShift(binding)) {
    say(tr("Эта кнопка включает G-Shift — поменяйте её на стандартном слое", "This button triggers G-Shift — change it on the standard layer"));
    return;
  }
  edit((p) => {
    const list = alt ? p.altButtons : p.buttons;
    const other = alt ? p.buttons : p.altButtons;
    if (index >= list.length) return;
    const wasG = isGShift(list[index]);
    list[index] = binding;
    if (isGShift(binding) || (wasG && !alt)) other[index] = binding;
  });
}

export const isGShift = (b: Binding | undefined) => b?.kind === "special" && b.code === 0x0b;

/** Макросы, на которые ссылаются кнопки профиля (только они уходят в мышь). */
export function usedMacros(list: Macro[], p: Profile | null): Macro[] {
  if (!p) return [];
  const keys = new Set([...p.buttons, ...p.altButtons].flatMap((b) => (b.kind === "macro" ? [`${b.page}:${b.offset}`] : [])));
  return list.filter((m) => keys.has(`${m.page}:${m.offset}`));
}

/** Куда легли макросы при последней записи: «сектор:смещение» → id в библиотеке. */
let pendingLinks = new Map<string, string>();

/** Связать макросы из мыши с библиотекой: только что записанный — со своей записью, иначе такой же по содержимому, иначе добавить. */
function linkLibrary(list: Macro[]): Macro[] {
  const lib = [...library.value];
  const links = pendingLinks;
  pendingLinks = new Map();
  const out = list.map((m) => {
    const key = macroKey(m);
    const pinned = links.get(`${m.page}:${m.offset}`);
    let l = (pinned && lib.find((x) => x.id === pinned)) || lib.find((x) => macroKey(x) === key);
    if (!l) { l = { id: crypto.randomUUID(), name: m.name, page: 0, offset: 0, steps: m.steps }; lib.push(l); }
    return { ...m, name: l.name, libId: l.id };
  });
  if (lib.length !== library.value.length) library.value = lib;
  return out;
}

export function newLibraryMacro(name: string, steps: Macro["steps"]): Macro {
  const m: Macro = { id: crypto.randomUUID(), name, page: 0, offset: 0, steps };
  library.value = [...library.value, m];
  return m;
}

/** Изменить макрос в библиотеке; если он уже в мыши — там тоже (тогда появится «Не записано»). */
export function updateLibraryMacro(id: string, fn: (m: Macro) => Macro) {
  let next: Macro | undefined;
  library.value = library.value.map((x) => (x.id === id ? (next = fn(x)) : x));
  if (next) {
    const n = next;
    macros.value = macros.value.map((m) => (m.libId === id ? { ...m, name: n.name, steps: n.steps } : m));
  }
}

/**
 * Удалить макрос с сайта. Если он назначен на кнопки — снять: кнопке возвращается заводское
 * действие (на слое G-Shift — то же, что на стандартном). После «Записать» он уйдёт и из мыши.
 */
export function deleteLibraryMacro(id: string) {
  const lib = library.value.find((x) => x.id === id);
  const usage = macroUsage(id);
  const keys = new Set(macros.value.filter((m) => m.libId === id).map((m) => `${m.page}:${m.offset}`));
  const isIt = (b: Binding) => b.kind === "macro" && keys.has(`${b.page}:${b.offset}`);
  const freed: string[] = [];
  if (keys.size) {
    edit((p) => {
      p.buttons.forEach((b, i) => {
        if (!isIt(b)) return;
        p.buttons[i] = G102_DEFAULTS[i] ?? { kind: "disabled" };
        freed.push(`${G102_BUTTONS[i]?.short ?? `кнопка ${i + 1}`} → ${bindingLabel(p.buttons[i])}`);
      });
      p.altButtons.forEach((b, i) => {
        if (!isIt(b)) return;
        p.altButtons[i] = p.buttons[i];
        freed.push(`G-Shift+${G102_BUTTONS[i]?.short ?? i + 1} → ${bindingLabel(p.altButtons[i])}`);
      });
    });
  }
  library.value = library.value.filter((x) => x.id !== id);
  const inMouse = usedMacros(savedMacros.value, saved.value).some((m) => m.libId === id);
  if (freed.length || usage.length) {
    say(tr(
      `«${lib?.name ?? "Макрос"}» удалён и снят с кнопок: ${freed.join(", ")}.${inMouse ? " Нажмите «Записать», чтобы убрать его и из мыши." : ""}`,
      `“${lib?.name ?? "Macro"}” deleted and unbound from: ${freed.join(", ")}.${inMouse ? " Click “Write” to remove it from the mouse." : ""}`,
    ));
  } else {
    say(tr(`«${lib?.name ?? "Макрос"}» удалён`, `“${lib?.name ?? "Macro"}” deleted`));
  }
}

/** Кнопки, на которые назначен макрос из библиотеки. */
export function macroUsage(libId: string): { index: number; alt: boolean }[] {
  const p = profile.value;
  if (!p) return [];
  const keys = new Set(macros.value.filter((m) => m.libId === libId).map((m) => `${m.page}:${m.offset}`));
  const out: { index: number; alt: boolean }[] = [];
  p.buttons.forEach((b, i) => { if (b.kind === "macro" && keys.has(`${b.page}:${b.offset}`)) out.push({ index: i, alt: false }); });
  p.altButtons.forEach((b, i) => { if (b.kind === "macro" && keys.has(`${b.page}:${b.offset}`) && !isGShift(p.buttons[i])) out.push({ index: i, alt: true }); });
  return out;
}

/** Назначение на макрос из библиотеки: уже есть в мыши — берём его место, иначе готовим новое. */
function macroBindingFor(lib: Macro): Binding {
  const have = macros.value.find((m) => m.libId === lib.id);
  if (have) {
    macros.value = macros.value.map((m) => (m === have ? { ...m, name: lib.name, steps: lib.steps } : m));
    return { kind: "macro", page: have.page, offset: have.offset };
  }
  const m = addMacro(lib.name, lib.steps, lib.id);
  return { kind: "macro", page: m.page, offset: m.offset };
}

export function macroFor(b: Binding): Macro | undefined {
  if (b.kind !== "macro") return undefined;
  return macros.value.find((m) => m.page === b.page && m.offset === b.offset);
}

export const isSame = sameBinding;

// ---------- live-превью: DPI и подсветка (во встроенной памяти, без host) ----------

let liveTouched = false;
const pendingLive = new Map<string, () => Promise<void>>();
let liveRunning = false;

async function pump() {
  if (liveRunning) return;
  liveRunning = true;
  try {
    while (pendingLive.size) {
      const [key, op] = pendingLive.entries().next().value as [string, () => Promise<void>];
      pendingLive.delete(key);
      try { await op(); } catch (e) { say(`Live-превью: ${errText(e)}`, "error"); }
    }
  } finally {
    liveRunning = false;
  }
}

export function liveDpi(dpi: number) {
  const g = device.value;
  if (!g || dpi < 200) return;
  liveTouched = true;
  pendingLive.set("dpi", async () => {
    await g.liveDpi(dpi);
    live.value = await g.liveState();
  });
  void pump();
}

export function liveLighting(led: Led) {
  const g = device.value;
  if (!g) return;
  liveTouched = true;
  pendingLive.set("led", () => g.liveLighting(led));
  void pump();
}

/** Вернуть DPI и подсветку из памяти мыши (после live-превью). */
export async function endLive() {
  const g = device.value;
  if (!g || !liveTouched) return;
  liveTouched = false;
  pendingLive.clear();
  try {
    await g.reloadProfile();
    live.value = await g.liveState();
  } catch { /* мышь могли отключить */ }
}

// ---------- бэкап в файл ----------

export async function downloadBackup() {
  const g = device.value;
  if (!g) return;
  busy.value = true;
  try {
    const sectors = await g.readAllSectors();
    const data = {
      app: "GayClub102", device: g.name, pid: g.pid, date: new Date().toISOString(),
      sectorSize: g.info.sectorSize, sectorCount: g.info.sectorCount,
      sectors: sectors.map((s) => ({
        hex: s.map((x) => x.toString(16).padStart(2, "0")).join(""),
        crcOk: crcCCITT(s, s.length - 2) === ((s[s.length - 2] << 8) | s[s.length - 1]),
      })),
    };
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `g102-backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    say(tr("Бэкап сохранён в загрузки", "Backup saved to downloads"), "ok");
  } catch (e) {
    say(tr(`Ошибка бэкапа: ${errText(e)}`, `Backup error: ${errText(e)}`), "error");
  } finally {
    busy.value = false;
  }
}

export async function restoreBackup(file: File) {
  const g = device.value;
  if (!g) return;
  busy.value = true;
  try {
    const data = JSON.parse(await file.text());
    if (!data || typeof data !== "object" || data.sectorSize !== g.info.sectorSize || !Array.isArray(data.sectors)) {
      throw new Error("файл от другой мыши или повреждён");
    }
    if (typeof data.pid === "number" && data.pid !== g.pid) {
      throw new Error(`файл от другой модели мыши (PID 0x${data.pid.toString(16)})`);
    }
    if (data.sectors.length !== g.info.sectorCount) {
      throw new Error(`неверное число секторов (${data.sectors.length}, ожидалось ${g.info.sectorCount})`);
    }
    const hexLen = g.info.sectorSize * 2;
    const sectors: number[][] = data.sectors.map((s: unknown, idx: number) => {
      const h = (s as { hex?: unknown })?.hex;
      if (typeof h !== "string" || h.length !== hexLen || !/^[0-9a-f]+$/i.test(h)) {
        throw new Error(`повреждён сектор ${idx}`);
      }
      return h.match(/../g)!.map((byte) => parseInt(byte, 16));
    });
    for (let i = 0; i < sectors.length; i++) await g.writeSector(i, sectors[i]);
    await g.reloadProfile();
    await refresh(tr("Память мыши восстановлена из бэкапа", "Mouse memory restored from backup"));
  } catch (e) {
    say(tr(`Ошибка восстановления: ${errText(e)}`, `Restore error: ${errText(e)}`), "error");
  } finally {
    busy.value = false;
  }
}

export interface BrowserProfile {
  id: string;
  name: string;
  updatedAt: number;
  profile: Profile;
  macros: Macro[];
}

export const browserProfiles = signal<BrowserProfile[]>(readJson<BrowserProfile[]>("gc102.profiles", []));
browserProfiles.subscribe((v) => { try { localStorage.setItem("gc102.profiles", JSON.stringify(v)); } catch { /* переполнено */ } });
export const activeBrowserProfileId = signal<string | null>(null);

export function saveBrowserProfile(name?: string) {
  const p = profile.value;
  if (!p) return;
  const title = (name ?? p.name).trim() || `Профиль ${browserProfiles.value.length + 1}`;
  const prof = cloneProfile(p);
  if (!prof.name.trim()) prof.name = title.slice(0, 23);
  const bp: BrowserProfile = {
    id: crypto.randomUUID(),
    name: title,
    updatedAt: Date.now(),
    profile: prof,
    macros: structuredClone(usedMacros(macros.value, prof)),
  };
  browserProfiles.value = [...browserProfiles.value, bp];
  activeBrowserProfileId.value = bp.id;
  say(tr(`Профиль «${title}» сохранён в браузере`, `Profile “${title}” saved in browser`), "ok");
}

export function updateBrowserProfile(id: string) {
  const p = profile.value;
  if (!p) return;
  const cur = browserProfiles.value.find((x) => x.id === id);
  if (!cur) return;
  const title = p.name.trim() || cur.name;
  const next: BrowserProfile = {
    ...cur,
    name: title,
    updatedAt: Date.now(),
    profile: cloneProfile(p),
    macros: structuredClone(usedMacros(macros.value, p)),
  };
  browserProfiles.value = browserProfiles.value.map((x) => (x.id === id ? next : x));
  say(tr(`Профиль «${title}» обновлён`, `Profile “${title}” updated`), "ok");
}

export function loadBrowserProfile(id: string) {
  const bp = browserProfiles.value.find((x) => x.id === id);
  if (!bp) return;
  const nextProfile = cloneProfile(bp.profile);
  const bpKeys = new Set(bp.macros.map((m) => `${m.page}:${m.offset}`));
  const nextMacros = [
    ...macros.value.filter((m) => !bpKeys.has(`${m.page}:${m.offset}`)),
    ...structuredClone(bp.macros),
  ];
  batch(() => {
    profile.value = nextProfile;
    macros.value = nextMacros;
    activeBrowserProfileId.value = id;
  });
  say(tr(`Загружен профиль «${bp.name}»`, `Loaded profile “${bp.name}”`));
}

export function deleteBrowserProfile(id: string) {
  const bp = browserProfiles.value.find((x) => x.id === id);
  browserProfiles.value = browserProfiles.value.filter((x) => x.id !== id);
  if (activeBrowserProfileId.value === id) activeBrowserProfileId.value = null;
  if (bp) say(tr(`Профиль «${bp.name}» удалён из браузера`, `Profile “${bp.name}” deleted from browser`));
}

// ---------- свои команды ----------

/** Своя команда: одно сочетание (bytes — назначение кнопки) или аккорд из нескольких клавиш (steps → макрос). */
export interface UserCommand { id: string; name: string; bytes: number[]; steps?: Macro["steps"]; combo?: string }
export const userCommands = signal<UserCommand[]>(readJson<UserCommand[]>("gc102.commands", []));
userCommands.subscribe((v) => { try { localStorage.setItem("gc102.commands", JSON.stringify(v)); } catch { /* переполнено */ } });
