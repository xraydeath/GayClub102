import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  profile, assign, macroFor, userCommands, type UserCommand, device, live, isGShift,
  library, newLibraryMacro, updateLibraryMacro, deleteLibraryMacro, macroUsage,
  downloadBackup, restoreBackup, busy, refresh, say,
} from "../store";
import { codeToModBit, comboText } from "../core/model";
import { hidKeyName } from "../core/model";
import { Binding, platform, bindingBytes, bindingLabel, codeToHid, Macro, MOD, modSymbols, keySymbol, Step, stepLabel, macroBytes } from "../core/model";
import {
  LibAction, LibItem, SYSTEM, SCREENSHOTS, EDITING, BROWSER, MEDIA, MOUSE, DPI_ACTIONS, KEYS, TEMPLATES,
  allPresets, G102_BUTTONS, G102_DEFAULTS, WIN_SYSTEM, WIN_SCREENSHOTS, WIN_EDITING, WIN_BROWSER,
  TEXT_NAV, WIN_TEXT_NAV, CALLS, WIN_CALLS, CODE, WIN_CODE, MODIFIERS, FREE_F, presetTitle, buttonTitle,
} from "../core/presets";
import { Card, Chip, Icon, Segmented } from "./m3";
import { MouseArt, markerAt } from "./MouseArt";
import { clearDiag, diagText } from "../core/diag";
import { lang, tr } from "../core/i18n";

// ---------- общие помощники ----------

const shortcutOf = (b: Binding) => (b.kind === "key" ? comboText(b.mod, b.key ? [b.key] : []) : b.kind === "consumer" ? "медиа" : "");

export function displayLabel(b: Binding): string {
  const m = macroFor(b);
  if (m) return `${tr("Макрос", "Macro")}: ${m.name}`;
  const bytes = bindingBytes(b).join();
  const cmd = userCommands.value.find((c) => c.bytes.join() === bytes);
  if (cmd) return cmd.name;
  const preset = allPresets().find((p) => p.action.kind === "binding" && bindingBytes(p.action.binding).join() === bytes);
  return preset ? presetTitle(preset) : bindingLabel(b);
}

const DRAG_MIME = "application/x-gc102";

// ---------- Назначения ----------

type CatId = "commands" | "system" | "edit" | "browser" | "apps" | "media" | "mouse" | "keys" | "macros";
const getCats = (): { id: CatId; title: string; icon: string }[] => [
  { id: "commands", title: tr("Мои команды", "My commands"), icon: "star" },
  { id: "system", title: tr("Система", "System"), icon: "desktop_windows" },
  { id: "edit", title: tr("Правка", "Editing"), icon: "edit_note" },
  { id: "browser", title: tr("Браузер", "Browser"), icon: "public" },
  { id: "apps", title: tr("Программы", "Apps"), icon: "apps" },
  { id: "media", title: tr("Медиа", "Media"), icon: "play_circle" },
  { id: "mouse", title: tr("Мышь и DPI", "Mouse & DPI"), icon: "mouse" },
  { id: "keys", title: tr("Клавиши", "Keys"), icon: "keyboard" },
  { id: "macros", title: tr("Макросы", "Macros"), icon: "radio_button_checked" },
];

function sectionsFor(c: CatId): { title: string; items: LibItem[] }[] {
  switch (c) {
    case "commands": return [{ title: tr("Мои команды", "My commands"), items: userCommands.value.map((u): LibItem => ({
      id: u.id, title: u.name, icon: u.steps ? "keyboard_command_key" : "star", note: u.combo,
      action: u.steps ? { kind: "steps", name: u.name, steps: u.steps } : { kind: "binding", binding: parseBytes(u.bytes) },
    })) }];
    case "system": return platform.value === "win"
      ? [{ title: tr("Окна и рабочие столы — Windows", "Windows & Desktops — Windows"), items: WIN_SYSTEM }, { title: tr("Снимки экрана — Windows", "Screenshots — Windows"), items: WIN_SCREENSHOTS }]
      : [{ title: tr("Окна и рабочие столы — macOS", "Windows & Desktops — macOS"), items: SYSTEM }, { title: tr("Снимки экрана — macOS", "Screenshots — macOS"), items: SCREENSHOTS }];
    case "edit": return platform.value === "win"
      ? [{ title: tr("Правка — Windows", "Editing — Windows"), items: WIN_EDITING }, { title: tr("Текст и навигация — Windows", "Text & Navigation — Windows"), items: WIN_TEXT_NAV }]
      : [{ title: tr("Правка — macOS", "Editing — macOS"), items: EDITING }, { title: tr("Текст и навигация — macOS", "Text & Navigation — macOS"), items: TEXT_NAV }];
    case "apps": return platform.value === "win"
      ? [{ title: tr("Созвоны и мессенджеры — Windows", "Calls & Messengers — Windows"), items: WIN_CALLS }, { title: "VS Code — Windows", items: WIN_CODE }]
      : [{ title: tr("Созвоны и мессенджеры — macOS", "Calls & Messengers — macOS"), items: CALLS }, { title: "VS Code — macOS", items: CODE }];
    case "browser": return [{ title: platform.value === "win" ? tr("Браузер — Windows", "Browser — Windows") : tr("Браузер — macOS", "Browser — macOS"), items: platform.value === "win" ? WIN_BROWSER : BROWSER }];
    case "media": return [{ title: tr("Медиа и звук", "Media & Audio"), items: MEDIA }];
    case "mouse": return [{ title: tr("Кнопки мыши", "Mouse Buttons"), items: MOUSE }, { title: tr("DPI и G-Shift", "DPI & G-Shift"), items: DPI_ACTIONS }];
    case "keys": return [
      { title: tr("Удерживать модификатор", "Hold Modifier"), items: MODIFIERS },
      { title: tr("Свободные F13–F24 — для своих сочетаний в системе", "Extra F13–F24 — for custom OS shortcuts"), items: FREE_F },
      { title: tr("Одиночные клавиши", "Single Keys"), items: KEYS },
    ];
    case "macros": return [
      { title: tr("Мои макросы (с сайта)", "My Macros (Browser)"), items: library.value.map((m): LibItem => ({ id: m.id, title: m.name, icon: "radio_button_checked", action: { kind: "lib", id: m.id } })) },
      { title: tr("Шаблоны (добавятся в «Мои макросы»)", "Templates (added to My Macros)"), items: TEMPLATES },
    ];
  }
}

function parseBytes(b: number[]): Binding {
  if (b[0] === 0x80 && b[1] === 0x02) return { kind: "key", mod: b[2], key: b[3] };
  if (b[0] === 0x80 && b[1] === 0x03) return { kind: "consumer", usage: (b[2] << 8) | b[3] };
  if (b[0] === 0x80 && b[1] === 0x01) { const m = (b[2] << 8) | b[3]; return { kind: "mouse", button: m ? 31 - Math.clz32(m) + 1 : 1 }; }
  if (b[0] === 0x90) return { kind: "special", code: b[1], profile: b[3] };
  if (b[0] === 0xff) return { kind: "disabled" };
  return { kind: "raw", bytes: b };
}

export function Buttons() {
  const p = profile.value!;
  const [alt, setAlt] = useState(false);
  const [target, setTarget] = useState<number | null>(null);
  const [cat, setCat] = useState<CatId>("system");
  const [q, setQ] = useState("");
  const [selItem, setSelItem] = useState<LibItem | null>(null);
  const [dropOn, setDropOn] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [flash, setFlash] = useState<number | null>(null);
  const [newCmd, setNewCmd] = useState(false);
  const list = alt ? p.altButtons : p.buttons;

  const cats = getCats();
  const sections = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return sectionsFor(cat);
    return cats.map((c) => ({ title: c.title, items: sectionsFor(c.id).flatMap((x) => x.items).filter((i) => presetTitle(i).toLowerCase().includes(s) || i.title.toLowerCase().includes(s)) }));
  }, [cat, q, userCommands.value, library.value, platform.value, lang.value]);

  const doAssign = (a: LibAction, i: number) => {
    assign(a, i, alt);
    setFlash(i);
    setTimeout(() => setFlash((f) => (f === i ? null : f)), 600);
  };

  // сцена фиксированного размера, масштабируется под окно
  const stageRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setScale(Math.max(0.4, Math.min((e.contentRect.width - 24) / 760, (e.contentRect.height - 56) / 560, 1.3))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // выноски: слева G1, G5, G4; справа G3, G2, G6
  const W = 760, H = 560, artW = 300, artLeft = (W - artW) / 2, artTop = 10;
  const toStage = (i: number) => {
    const m = markerAt(i);
    const s = artW / 380;
    return { x: artLeft + (m.x + 40) * s, y: artTop + (m.y + 10) * s };
  };
  const left = [0, 4, 3], right = [2, 1, 5];
  const chipPos = (i: number) => {
    const isLeft = left.includes(i);
    const order = (isLeft ? left : right).indexOf(i);
    return { x: isLeft ? 20 : W - 20 - 200, y: 110 + order * 92, isLeft };
  };
  const nearest = (clientX: number, clientY: number): number | null => {
    const el = stageRef.current?.querySelector(".assign-canvas") as HTMLElement | null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const x = (clientX - r.left) / scale, y = (clientY - r.top) / scale;
    let best: [number, number] | null = null;
    for (let i = 0; i < 6; i++) {
      const c = chipPos(i), m = toStage(i);
      const dChip = Math.hypot(Math.max(c.x - x, 0, x - (c.x + 200)), Math.max(c.y - y, 0, y - (c.y + 64)));
      const d = Math.min(dChip, Math.hypot(m.x - x, m.y - y));
      if (!best || d < best[1]) best = [i, d];
    }
    return best && best[1] < 140 ? best[0] : null;
  };

  return (
    <div class="split split-buttons">
      <div class="panel">
        <Segmented value={alt} onChange={setAlt} options={[
          { value: false, label: tr("Стандартный", "Standard"), tip: tr("Обычные назначения кнопок", "Standard button bindings") },
          { value: true, label: "G-Shift", tip: tr("Второй слой: включается, пока зажата кнопка мыши с действием G-Shift", "Second layer: active while holding a G-Shift button") },
        ]} />
        {(() => {
          const g = p.buttons.findIndex((b) => isGShift(b));
          if (g < 0) return alt
            ? <div class="banner"><Icon name="warning" /><div class="body-s">{tr("Ни одна кнопка не включает G-Shift, поэтому этот слой сейчас недоступен. Назначьте действие «G-Shift» (в «Мышь и DPI») какой-нибудь кнопке на стандартном слое.", "No button is assigned to G-Shift, so this layer is currently unreachable. Assign “G-Shift” (under Mouse & DPI) on the standard layer.")}</div></div>
            : null;
          return (
            <div class="banner info"><Icon name="layers" /><div class="body-s">
              {alt ? tr(
                `Эти назначения работают, пока зажата ${G102_BUTTONS[g].short} (${buttonTitle(g)}). Сама ${G102_BUTTONS[g].short} на обоих слоях остаётся G-Shift.`,
                `These bindings are active while holding ${G102_BUTTONS[g].short} (${buttonTitle(g)}). ${G102_BUTTONS[g].short} itself stays G-Shift on both layers.`
              ) : tr(
                `${G102_BUTTONS[g].short} — кнопка G-Shift: пока она зажата, остальные кнопки работают как на слое «G-Shift». Нажатая отдельно, ничего не делает.`,
                `${G102_BUTTONS[g].short} is the G-Shift button: while held, other buttons use the G-Shift layer. Pressing it alone does nothing.`
              )}
            </div></div>
          );
        })()}
        <Card title={tr("Кнопка", "Button")} icon="touch_app" extra={target !== null && <button class="btn text small" onClick={() => setTarget(null)}>{tr("Сбросить", "Clear")}</button>}>
          <div class="chips">
            {G102_BUTTONS.map((b, i) => (
              <Chip key={i} selected={target === i} onClick={() => setTarget(target === i ? null : i)} title={tr(`${buttonTitle(i)}: выбрать, затем действие из списка`, `${buttonTitle(i)}: select, then pick an action`)}>{b.short}</Chip>
            ))}
          </div>
          <div class="body-s muted">
            {target === null ? tr("Перетащите действие на кнопку мыши справа — или выберите кнопку здесь, затем действие.", "Drag an action onto a mouse button on the right — or select a button here first.") : `${G102_BUTTONS[target].short} · ${buttonTitle(target)}: ${displayLabel(list[target])}`}
          </div>
        </Card>

        <PressTester />

        <Segmented small value={platform.value} onChange={(v) => (platform.value = v)} options={[
          { value: "mac", label: "macOS", tip: tr("Пресеты и подписи сочетаний для Mac (⌘ ⌥ ⌃ ⇧)", "Presets and shortcut labels for Mac (⌘ ⌥ ⌃ ⇧)") },
          { value: "win", label: "Windows", tip: tr("Пресеты и подписи для Windows: клавиша ⌘ в мыши — это Win", "Presets and labels for Windows: ⌘ on mouse = Win key") },
        ]} />
        <div class="chips">
          {cats.map((c) => <Chip key={c.id} icon={c.icon} selected={!q && cat === c.id} onClick={() => { setCat(c.id); setQ(""); }}>{c.title}</Chip>)}
        </div>
        <label class="search"><Icon name="search" /><input class="text-field" placeholder={tr("Поиск по всем действиям", "Search all actions")} value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} /></label>
        {cat === "commands" && !q && <button class="btn tonal" onClick={() => setNewCmd(true)}><Icon name="add" />{tr("Новая команда", "New command")}</button>}

        <div class="list">
          {sections.every((s) => !s.items.length) && <div class="empty">{cat === "commands" && !q ? tr("Своих команд пока нет — создайте и перетащите на кнопку.", "No custom commands yet — create one and drag it onto a button.") : tr("Ничего не найдено", "Nothing found")}</div>}
          {sections.filter((s) => s.items.length).map((s) => (
            <div key={s.title}>
              <div class="list-head label-m muted">{s.title}</div>
              {s.items.map((it) => (
                <button key={it.id} class={`list-item ${selItem?.id === it.id ? "on" : ""}`} draggable
                  title={it.note ?? tr("Перетащите на кнопку мыши", "Drag onto a mouse button")}
                  onClick={() => setSelItem(it)}
                  onDblClick={() => target !== null && doAssign(it.action, target)}
                  onDragStart={(e) => { e.dataTransfer!.setData(DRAG_MIME, JSON.stringify(it.action)); e.dataTransfer!.effectAllowed = "copy"; setDragging(true); }}
                  onDragEnd={() => { setDragging(false); setDropOn(null); }}>
                  <span class="lead"><Icon name={it.icon} /></span>
                  <span class="grow label-l">{presetTitle(it)}</span>
                  <span class="trail mono">{it.action.kind === "binding" ? shortcutOf(it.action.binding) : it.action.kind === "steps" ? it.note : tr("макрос", "macro")}</span>
                </button>
              ))}
            </div>
          ))}
        </div>

        <div class="assign-bar">
          <button class="btn filled grow" disabled={!selItem || target === null} onClick={() => selItem && target !== null && doAssign(selItem.action, target)}>
            <Icon name="check" />{target === null ? tr("Назначить", "Assign") : tr(`Назначить на ${G102_BUTTONS[target].short}`, `Assign to ${G102_BUTTONS[target].short}`)}
          </button>
          <button class="btn outlined" disabled={target === null || target > 5} onClick={() => target !== null && doAssign({ kind: "binding", binding: G102_DEFAULTS[target] }, target)} title={tr("Вернуть заводское назначение этой кнопки", "Restore factory default for this button")}>
            <Icon name="restart_alt" />{tr("Сброс", "Reset")}
          </button>
        </div>
      </div>

      <div class="stage" ref={stageRef} style={{ alignItems: "center", justifyContent: "center" }}
        onDragOver={(e) => { if (!e.dataTransfer?.types.includes(DRAG_MIME)) return; e.preventDefault(); setDropOn(nearest(e.clientX, e.clientY)); }}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setDropOn(null); }}
        onDrop={(e) => {
          e.preventDefault();
          const i = nearest(e.clientX, e.clientY);
          const raw = e.dataTransfer?.getData(DRAG_MIME);
          setDropOn(null); setDragging(false);
          if (i !== null && raw) doAssign(JSON.parse(raw), i);
        }}>
        <div style={{ width: W * scale, height: H * scale, position: "relative", flex: "none" }}>
        <div class="assign-canvas" style={{ position: "absolute", left: 0, top: 0, width: W, height: H, transform: `scale(${scale})`, transformOrigin: "0 0" }}>
          <div style={{ position: "absolute", left: artLeft, top: artTop }}>
            <MouseArt leds={p.leds} width={artW} markers active={dropOn ?? target} onMarker={(i) => setTarget(target === i ? null : i)} />
          </div>
          <svg width={W} height={H} style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
            {[0, 1, 2, 3, 4, 5].map((i) => {
              const m = toStage(i), c = chipPos(i);
              const on = dropOn === i || target === i || flash === i;
              const ex = c.isLeft ? c.x + 200 : c.x;
              return <path key={i} d={`M ${m.x} ${m.y} L ${c.isLeft ? artLeft - 6 : artLeft + artW + 6} ${m.y} L ${ex} ${c.y + 32}`} fill="none"
                stroke={on ? "var(--md-sys-color-primary)" : "var(--md-sys-color-outline)"} stroke-width={on ? 2 : 1} />;
            })}
          </svg>
          {[0, 1, 2, 3, 4, 5].map((i) => {
            const c = chipPos(i);
            const on = dropOn === i, sel = target === i, fl = flash === i;
            return (
              <button key={i} onClick={() => setTarget(sel ? null : i)}
                style={{
                  position: "absolute", left: c.x, top: c.y, width: 200, height: 64, borderRadius: sel || on ? 28 : 16, textAlign: "left", padding: "8px 14px", cursor: "pointer",
                  border: on || sel ? "2px solid var(--md-sys-color-primary)" : dragging ? "1px dashed var(--md-sys-color-outline)" : "1px solid var(--md-sys-color-outline-variant)",
                  background: on || fl ? "var(--md-sys-color-primary-container)" : sel ? "var(--md-sys-color-secondary-container)" : "var(--md-sys-color-surface-container-high)",
                  color: "var(--md-sys-color-on-surface)", transform: on ? "scale(1.05)" : "none",
                  transition: "background-color .3s var(--md-sys-motion-easing-standard), transform .4s var(--md-sys-motion-spring-fast-spatial), border-radius .4s var(--md-sys-motion-spring-fast-spatial)",
                }}>
                <div class="label-m" style={{ color: on || sel ? "var(--md-sys-color-primary)" : "var(--md-sys-color-on-surface-variant)" }}>{G102_BUTTONS[i].short} · {buttonTitle(i)}{sel ? " ✓" : ""}</div>
                <div class="title-s" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{on ? tr("Отпустите, чтобы назначить", "Drop to assign") : displayLabel(list[i])}</div>
              </button>
            );
          })}
        </div>
        </div>
        <div class="stage-foot"><span class="badge"><Icon name="drag_pan" sm />{tr("Тащите действие к кнопке — подсветится ближайшая", "Drag an action to a button — nearest highlights")}</span></div>
      </div>

      {newCmd && <NewCommandDialog onClose={() => setNewCmd(false)} />}
    </div>
  );
}

/**
 * Запись сочетания: копим всё, что зажато (модификаторы, в том числе правые, и любые клавиши),
 * и заканчиваем, когда всё отпущено. На Mac при зажатом ⌘ браузер не присылает отпускание
 * остальных клавиш — поэтому, когда отпустили ⌘, считаем отпущенными и их.
 */
function useChordRecorder(active: boolean, onDone: (mod: number, keys: number[]) => void) {
  const [mod, setMod] = useState(0);
  const [keys, setKeys] = useState<number[]>([]);
  const [run, setRun] = useState(0); // смена — начать запись заново
  const cur = useRef({ mod: 0, keys: [] as number[] });
  useEffect(() => {
    if (!active) return;
    let m = 0, ks: number[] = [];
    const held = new Set<string>();
    cur.current = { mod: 0, keys: [] };
    setMod(0); setKeys([]);
    const sync = () => { cur.current = { mod: m, keys: ks }; setMod(m); setKeys(ks); };
    const down = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation();
      if (e.repeat) return;
      held.add(e.code);
      const bit = codeToModBit(e.code);
      if (bit) m |= bit;
      else {
        const k = codeToHid(e.code);
        if (k !== undefined && !ks.includes(k)) ks = [...ks, k];
      }
      sync();
    };
    const up = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation();
      held.delete(e.code);
      if (e.code.startsWith("Meta")) for (const c of [...held]) if (!codeToModBit(c)) held.delete(c);
      if (held.size === 0 && (m || ks.length)) onDone(m, ks);
    };
    // окно потеряло фокус (⌘Tab, системное сочетание) — отпускания уже не придут: берём то, что успели
    const blur = () => { held.clear(); if (m || ks.length) onDone(m, ks); };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
    };
  }, [active, run]);
  return { mod, keys, restart: () => setRun((n) => n + 1), current: () => cur.current };
}

/** Шаги макроса для аккорда: нажать все клавиши по порядку, подержать, отпустить в обратном порядке. */
function chordSteps(mod: number, keys: number[]): Step[] {
  const down = keys.flatMap((key): Step[] => [{ t: "keyDown", mod, key }, { t: "delay", ms: 10 }]);
  const up = [...keys].reverse().flatMap((key): Step[] => [{ t: "keyUp", mod, key }, { t: "delay", ms: 10 }]);
  return [...down, { t: "delay", ms: 30 }, ...up];
}

function NewCommandDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [combo, setCombo] = useState<{ mod: number; keys: number[] } | null>(null);
  const [rec, setRec] = useState(false);
  const prev = useRef<{ mod: number; keys: number[] } | null>(null);
  const live = useChordRecorder(rec, (mod, keys) => { setCombo({ mod, keys }); setRec(false); });
  const text = combo ? comboText(combo.mod, combo.keys) : "";
  const chord = !!combo && combo.keys.length > 1;
  const save = () => {
    if (!combo) return;
    const title = name.trim() || text;
    const cmd: UserCommand = chord
      ? { id: crypto.randomUUID(), name: title, bytes: [], steps: chordSteps(combo.mod, combo.keys), combo: text }
      : { id: crypto.randomUUID(), name: title, bytes: bindingBytes({ kind: "key", mod: combo.mod, key: combo.keys[0] ?? 0 }) };
    userCommands.value = [...userCommands.value, cmd];
    onClose();
  };
  const shown = rec ? comboText(live.mod, live.keys) : text;
  return (
    <div class="scrim" onClick={onClose}>
      <div class="dialog-box" onClick={(e) => e.stopPropagation()}>
        <div class="row"><Icon name="star" /><div class="headline-s">{tr("Новая команда", "New command")}</div></div>
        <input class="text-field" placeholder={tr("Название, например «Скриншот в Telegram»", "Name, e.g. “Screenshot in Telegram”")} value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
        <button class={`combo-field ${rec ? "rec" : ""}`} onClick={() => { if (!rec) { prev.current = combo; setCombo(null); setRec(true); } }}>
          <Icon name={rec ? "radio_button_checked" : "keyboard"} />
          <span class="grow">{shown || (rec ? tr("Зажмите клавиши…", "Press keys…") : tr("Записать сочетание", "Record shortcut"))}</span>
          {rec ? <span class="label-m">{tr("отпустите все клавиши", "release all keys")}</span> : combo && <span class="label-m">{tr("записать заново", "record again")}</span>}
        </button>
        {rec && (
          <div class="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button class="btn tonal small" onClick={live.restart} data-tip={tr("Стереть то, что набрано, и записать с начала", "Clear and start over")}><Icon name="restart_alt" />{tr("Заново", "Restart")}</button>
            <button class="btn tonal small" disabled={!live.mod && !live.keys.length}
              onClick={() => { const c = live.current(); setCombo({ mod: c.mod, keys: c.keys }); setRec(false); }}
              data-tip={tr("Закончить запись с тем, что уже набрано — если отпускание клавиш не дошло", "Finish recording with current keys")}><Icon name="check" />{tr("Готово", "Done")}</button>
            <button class="btn text small" onClick={() => { setRec(false); setCombo(prev.current); }} data-tip={tr("Прекратить запись и оставить прежнее сочетание", "Cancel recording")}>{tr("Отмена", "Cancel")}</button>
          </div>
        )}
        {!rec && <ComboBuilder value={combo} onChange={setCombo} />}
        <div class="body-s muted">
          {tr("Можно любое число клавиш: например ⌃⌥⇧K или ⌘A+S.", "Any number of keys: e.g. ⌃⌥⇧K or ⌘A+S.")} {chord && <b>{tr("Здесь больше одной обычной клавиши — команда станет маленьким макросом.", "More than one key — this command will be stored as a small macro.")}</b>}
          {" "}{tr("Сочетания, которые перехватывает система (⌘Space, ⌘Tab, Win+L), не записать — соберите их вручную выше.", "OS-reserved shortcuts (⌘Space, ⌘Tab, Win+L) cannot be recorded — build them manually above.")}
        </div>
        <div class="row" style={{ justifyContent: "flex-end" }}>
          <button class="btn text" onClick={onClose}>{tr("Отмена", "Cancel")}</button>
          <button class="btn filled" disabled={!combo || rec || (!combo.mod && !combo.keys.length)} onClick={save}>{tr("Сохранить", "Save")}</button>
        </div>
      </div>
    </div>
  );
}

/** Клавиши для ручного выбора, по группам. */
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const getKeyGroups = (): { title: string; codes: number[] }[] => [
  { title: tr("Буквы", "Letters"), codes: range(0x04, 0x1d) },
  { title: tr("Цифры", "Numbers"), codes: range(0x1e, 0x27) },
  { title: "F1–F12", codes: range(0x3a, 0x45) },
  { title: tr("F13–F24 (свободные)", "F13–F24 (extra)"), codes: range(0x68, 0x73) },
  { title: tr("Стрелки и навигация", "Arrows & Navigation"), codes: [0x52, 0x51, 0x50, 0x4f, 0x4a, 0x4d, 0x4b, 0x4e, 0x49, 0x4c] },
  { title: tr("Особые", "Special"), codes: [0x28, 0x29, 0x2a, 0x2b, 0x2c, 0x39, 0x46, 0x47, 0x48, 0x65] },
  { title: tr("Символы", "Symbols"), codes: [0x2d, 0x2e, 0x2f, 0x30, 0x31, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x64] },
  { title: tr("Цифровой блок", "Numpad"), codes: [...range(0x59, 0x62), 0x63, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x67] },
];
const keyOption = (c: number) => {
  const sym = keySymbol(c), name = hidKeyName(c);
  return sym.toLowerCase() === name ? sym : `${sym}  ${name[0].toUpperCase()}${name.slice(1)}`;
};

/**
 * Ручная сборка сочетания: модификаторы по отдельности (левые или правые) и клавиша из списка.
 * Так задаются и сочетания, которые система не даёт записать.
 */
function ComboBuilder({ value, onChange }: { value: { mod: number; keys: number[] } | null; onChange: (v: { mod: number; keys: number[] }) => void }) {
  const v = value ?? { mod: 0, keys: [] };
  const win = platform.value === "win";
  const right = (v.mod & 0xf0) !== 0 && (v.mod & 0x0f) === 0;
  const has = (bit: number) => (v.mod & (bit | (bit << 4))) !== 0;
  const toggle = (bit: number) => {
    const b = right ? bit << 4 : bit;
    const on = has(bit);
    onChange({ ...v, mod: on ? v.mod & ~(bit | (bit << 4)) : v.mod | b });
  };
  const setSide = (r: boolean) => {
    const base = (v.mod | (v.mod >> 4)) & 0x0f;
    onChange({ ...v, mod: r ? base << 4 : base });
  };
  const MODS = [
    { bit: MOD.cmd, label: win ? "Win" : "⌘ Command", tip: win ? tr("Клавиша Windows", "Windows key") : tr("Command (на Windows это Win)", "Command (Win key on Windows)") },
    { bit: MOD.alt, label: win ? "Alt" : "⌥ Option", tip: win ? tr("Alt (справа — AltGr)", "Alt (right = AltGr)") : tr("Option (на Windows это Alt)", "Option (Alt on Windows)") },
    { bit: MOD.ctrl, label: win ? "Ctrl" : "⌃ Control", tip: "Control" },
    { bit: MOD.shift, label: win ? "Shift" : "⇧ Shift", tip: "Shift" },
  ];
  return (
    <div class="combo-builder">
      <div class="label-m muted">{tr("Или соберите вручную", "Or build manually")}</div>
      <div class="chips">
        {MODS.map((m) => <Chip key={m.bit} selected={has(m.bit)} onClick={() => toggle(m.bit)} title={m.tip}>{m.label}</Chip>)}
      </div>
      <div class="row" style={{ gap: 12, flexWrap: "wrap" }}>
        <select class="text-field small" style={{ flex: "1 1 200px" }} value={v.keys[0] ?? ""}
          onChange={(e) => { const s = (e.target as HTMLSelectElement).value; onChange({ ...v, keys: s === "" ? [] : [Number(s), ...v.keys.slice(1).filter((k) => k !== Number(s))] }); }}>
          <option value="">{tr("Без клавиши — только модификаторы", "No key — modifiers only")}</option>
          {getKeyGroups().map((g) => (
            <optgroup key={g.title} label={g.title}>
              {g.codes.map((c) => <option key={c} value={c}>{keyOption(c)}</option>)}
            </optgroup>
          ))}
        </select>
        <Segmented small value={right} onChange={setSide} options={[
          { value: false, label: tr("Левые", "Left"), tip: tr("Левые модификаторы — обычный вариант", "Left modifiers — standard") },
          { value: true, label: tr("Правые", "Right"), tip: tr("Правые ⌘/⌥/⌃/⇧ — если их отдельно настраивают в Karabiner, AutoHotkey или AltGr", "Right ⌘/⌥/⌃/⇧ — for Karabiner, AutoHotkey, or AltGr") },
        ]} />
      </div>
      {v.keys.length > 1 && <div class="body-s muted">{tr("Ещё клавиши из записи:", "Extra recorded keys:")} {v.keys.slice(1).map(keySymbol).join(" + ")}</div>}
    </div>
  );
}

// ---------- Макросы ----------

const getModes = () => [
  { value: "once", label: tr("Один раз", "Once"), tip: tr("Нажали кнопку — макрос выполнился один раз", "Runs once per press") },
  { value: "while", label: tr("Пока нажата", "While held"), tip: tr("Макрос повторяется, пока кнопка зажата", "Repeats while button is held") },
  { value: "toggle", label: tr("Переключатель", "Toggle"), tip: tr("Первое нажатие запускает повтор, второе — останавливает", "First press starts repeat, second stops") },
] as const;

function modeOf(m: Macro) {
  const last = m.steps[m.steps.length - 1];
  return last?.t === "repeatWhilePressed" ? "while" : last?.t === "repeatUntilCanceled" ? "toggle" : "once";
}

export function Macros() {
  const [selId, setSelId] = useState<string | null>(library.value[0]?.id ?? null);
  const [rec, setRec] = useState(false);
  const m = library.value.find((x) => x.id === selId) ?? null;
  const p = profile.value!;
  const usage = m ? macroUsage(m.id) : [];
  const sectorSize = device.value?.info.sectorSize ?? 255;

  const update = (fn: (m: Macro) => Macro) => {
    if (!m) return;
    updateLibraryMacro(m.id, fn);
  };
  const setMode = (mode: string) => update((x) => {
    const steps = x.steps.filter((s, i) => !(i === x.steps.length - 1 && (s.t === "repeatWhilePressed" || s.t === "repeatUntilCanceled")));
    if (mode === "while") steps.push({ t: "repeatWhilePressed" });
    if (mode === "toggle") steps.push({ t: "repeatUntilCanceled" });
    return { ...x, steps };
  });
  const insert = (add: Step[]) => update((x) => {
    const steps = [...x.steps];
    const last = steps[steps.length - 1];
    const at = last && (last.t === "repeatWhilePressed" || last.t === "repeatUntilCanceled") ? steps.length - 1 : steps.length;
    steps.splice(at, 0, ...add);
    return { ...x, steps };
  });

  // запись нажатий клавиатуры с реальными паузами
  useEffect(() => {
    if (!rec || !m) return;
    let last = performance.now();
    const h = (e: KeyboardEvent) => {
      const key = codeToHid(e.code);
      if (key === undefined || e.repeat) return;
      e.preventDefault();
      const now = performance.now();
      const gap = Math.min(5000, Math.max(1, Math.round(now - last)));
      last = now;
      const mod = (e.ctrlKey ? MOD.ctrl : 0) | (e.shiftKey ? MOD.shift : 0) | (e.altKey ? MOD.alt : 0) | (e.metaKey ? MOD.cmd : 0);
      insert([{ t: "delay", ms: gap }, { t: e.type === "keydown" ? "keyDown" : "keyUp", mod, key }]);
    };
    window.addEventListener("keydown", h, true);
    window.addEventListener("keyup", h, true);
    return () => { window.removeEventListener("keydown", h, true); window.removeEventListener("keyup", h, true); };
  }, [rec, m?.id]);

  const modes = getModes();
  return (
    <div class="split">
      <div class="panel">
        <button class="btn filled" style={{ alignSelf: "flex-start" }} onClick={() => { const n = newLibraryMacro(`${tr("Макрос", "Macro")} ${library.value.length + 1}`, []); setSelId(n.id); }}><Icon name="add" />{tr("Новый макрос", "New macro")}</button>
        <div class="list">
          {!library.value.length && <div class="empty">{tr("Макросов нет. Создайте здесь или возьмите шаблон в «Кнопках».", "No macros yet. Create one here or pick a template in Buttons.")}</div>}
          {library.value.map((x) => {
            const use = macroUsage(x.id);
            return (
              <button key={x.id} class={`list-item ${x.id === selId ? "on" : ""}`} onClick={() => setSelId(x.id)}>
                <span class="lead"><Icon name={use.length ? "mouse" : "cloud"} /></span>
                <span class="grow"><div class="label-l">{x.name}</div>
                  <div class="body-s muted">{use.length ? `${tr("На", "On")} ${use.map((u) => (u.alt ? "G-Shift+" : "") + G102_BUTTONS[u.index].short).join(", ")}` : tr("Только на сайте", "Browser only")} · {modes.find((q) => q.value === modeOf(x))?.label} · {macroBytes(x).length} {tr("Б", "B")}</div></span>
              </button>
            );
          })}
        </div>
        <div class="hint-row"><Icon name="info" />{tr("Макросы хранятся здесь, в браузере. В мышь попадают только назначенные на кнопки — после «Записать».", "Macros are stored in your browser. Only macros assigned to buttons are written to the mouse on “Write”.")}</div>
      </div>

      <div class="stage" style={{ padding: 24, gap: 16, overflowY: "auto", background: "var(--md-sys-color-surface)" }}>
        {!m ? <div style={{ margin: "auto" }} class="muted">{tr("Выберите или создайте макрос", "Select or create a macro")}</div> : (
          <>
            <div class="row">
              <input class="text-field small" style={{ maxWidth: 260 }} value={m.name} onInput={(e) => update((x) => ({ ...x, name: (e.target as HTMLInputElement).value }))} />
              <span class="grow" />
              <span class={`badge ${macroBytes(m).length > sectorSize - 2 ? "warn" : ""}`}>{macroBytes(m).length}/{sectorSize - 2} {tr("Б", "B")}</span>
              <button class="icon-btn" title={tr("Удалить макрос с сайта", "Delete macro")} onClick={() => {
                if (usage.length && !confirm(tr(
                  `Макрос стоит на ${usage.map((u) => (u.alt ? "G-Shift+" : "") + G102_BUTTONS[u.index].short).join(", ")}. Удалить его? С этих кнопок он тоже снимется — им вернётся заводское действие.`,
                  `This macro is bound to ${usage.map((u) => (u.alt ? "G-Shift+" : "") + G102_BUTTONS[u.index].short).join(", ")}. Delete it? Those buttons will revert to factory defaults.`
                ))) return;
                deleteLibraryMacro(m.id); setSelId(library.value[0]?.id ?? null);
              }}><Icon name="delete" /></button>
            </div>
            <div class="assign-row">
              <span class="label-l">{tr("Назначить на кнопку", "Assign to button")}</span>
              <div class="chips">
                {G102_BUTTONS.map((b, i) => {
                  const on = usage.some((u) => u.index === i && !u.alt);
                  const gs = isGShift(p.buttons[i]);
                  return <Chip key={i} selected={on} onClick={() => !on && !gs && assign({ kind: "lib", id: m.id }, i, false)}
                    title={gs ? tr(`${b.short} включает G-Shift`, `${b.short} is G-Shift`) : on ? tr(`Уже на ${b.short}`, `Already on ${b.short}`) : tr(`${buttonTitle(i)}: назначить этот макрос`, `${buttonTitle(i)}: assign this macro`)}>{b.short}</Chip>;
                })}
              </div>
              <span class="body-s muted">{usage.length ? tr("Назначен. Чтобы он попал в мышь — «Записать».", "Assigned. Click “Write” to save to the mouse.") : tr("Пока только на сайте — в мышь не пишется. Слой G-Shift и перетаскивание — во вкладке «Кнопки».", "Browser only — not on mouse yet. G-Shift layer & drag-and-drop are in Buttons.")}</span>
            </div>
            <Segmented value={modeOf(m)} onChange={setMode} options={modes.map((x) => ({ value: x.value, label: x.label, tip: x.tip }))} />
            <div class="row">
              <button class={`btn ${rec ? "error" : "tonal"}`} title={tr("Нажимайте клавиши — шаги и паузы между ними запишутся в макрос", "Press keys — steps and delays will be recorded")} onClick={() => setRec(!rec)}>
                <Icon name={rec ? "stop_circle" : "fiber_manual_record"} />{rec ? tr("Остановить запись", "Stop recording") : tr("Записать нажатия", "Record keys")}
              </button>
              <button class="btn outlined" title={tr("Добавить нажатие и отпускание левой кнопки мыши", "Add left mouse click")} onClick={() => insert([{ t: "mouseDown", button: 1 }, { t: "delay", ms: 25 }, { t: "mouseUp", button: 1 }])}><Icon name="left_click" />{tr("Клик", "Click")}</button>
              <button class="btn outlined" title={tr("Добавить паузу 50 мс — длительность можно изменить в шаге", "Add 50 ms delay")} onClick={() => insert([{ t: "delay", ms: 50 }])}><Icon name="timer" />{tr("Пауза", "Delay")}</button>
              {m.steps.length > 0 && <button class="btn text" onClick={() => update((x) => ({ ...x, steps: [] }))}>{tr("Очистить", "Clear")}</button>}
            </div>
            {rec && <div class="banner info"><Icon name="keyboard" /><div class="body-s">{tr("Идёт запись — нажимайте клавиши. Паузы между нажатиями сохраняются.", "Recording — press keys. Delays between keystrokes are saved.")}</div></div>}
            <div class="list">
              {m.steps.map((s, i) => (
                <div key={i} class="list-item" style={{ cursor: "default", minHeight: 48, padding: "4px 4px 4px 12px", gap: 12 }}>
                  <span class="label-m muted" style={{ width: 24, textAlign: "right" }}>{i + 1}</span>
                  <Icon name={s.t === "delay" ? "timer" : s.t.startsWith("mouse") ? "mouse" : s.t.startsWith("key") ? "keyboard" : "repeat"} />
                  {s.t === "delay" ? (
                    <span class="grow row">{tr("Пауза", "Delay")} <input class="text-field small mono" type="number" min={1} max={65535} style={{ width: 90 }} value={s.ms}
                      onChange={(e) => update((x) => ({ ...x, steps: x.steps.map((q, k) => (k === i ? { t: "delay", ms: Math.max(1, Math.min(65535, Number((e.target as HTMLInputElement).value) || 1)) } : q)) }))} /> {tr("мс", "ms")}</span>
                  ) : <span class="grow">{stepLabel(s)}</span>}
                  <button class="icon-btn" title={tr("Удалить этот шаг", "Delete step")} onClick={() => update((x) => ({ ...x, steps: x.steps.filter((_, k) => k !== i) }))}><Icon name="close" /></button>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------- Устройство и бэкап ----------

export function DeviceScreen() {
  const g = device.value!;
  const st = live.value;
  const file = useRef<HTMLInputElement>(null);
  return (
    <div class="column">
      <div class="panel">
        <Card title={tr("Мышь", "Mouse")} icon="mouse" >
          <div class="grid2">
            <div><div class="label-m muted">{tr("Модель", "Model")}</div><div class="title-s">{g.name}</div></div>
            <div><div class="label-m muted">PID</div><div class="title-s mono">0x{g.pid.toString(16)}</div></div>
            <div><div class="label-m muted">{tr("Память", "Memory")}</div><div class="title-s">{g.info.sectorCount} × {g.info.sectorSize} {tr("Б", "B")}</div></div>
            <div><div class="label-m muted">{tr("Режим", "Mode")}</div><div class="title-s">{st?.onboard ? tr("встроенная память", "onboard memory") : "host"}</div></div>
            <div><div class="label-m muted">{tr("Сейчас", "Current")}</div><div class="title-s">{st ? `${st.dpi} DPI · ${st.rateHz} ${tr("Гц", "Hz")}` : "—"}</div></div>
            <div><div class="label-m muted">{tr("Кнопок", "Buttons")}</div><div class="title-s">{g.info.buttonCount}</div></div>
          </div>
          <button class="btn outlined" disabled={busy.value} onClick={() => refresh(tr("Профиль перечитан", "Profile reloaded"))}><Icon name="refresh" />{tr("Перечитать из мыши", "Re-read from mouse")}</button>
        </Card>

        <Card title={tr("Бэкап памяти", "Memory backup")} icon="backup" >
          <div class="body-s muted">{tr("Все 16 секторов памяти в JSON-файл. Восстановление записывает их обратно — например, после экспериментов или G HUB.", "All 16 memory sectors in a JSON file. Restore writes them back to the mouse.")}</div>
          <div class="row">
            <button class="btn tonal" disabled={busy.value} onClick={downloadBackup}><Icon name="download" />{tr("Скачать бэкап", "Download backup")}</button>
            <button class="btn outlined" disabled={busy.value} onClick={() => file.current?.click()}><Icon name="upload" />{tr("Восстановить из файла", "Restore from file")}</button>
            <input ref={file} type="file" accept="application/json" hidden onChange={(e) => {
              const f = (e.target as HTMLInputElement).files?.[0];
              if (f && confirm(tr(`Перезаписать всю память мыши из «${f.name}»?`, `Overwrite all mouse memory from “${f.name}”?`))) void restoreBackup(f);
              (e.target as HTMLInputElement).value = "";
            }} />
          </div>
        </Card>

        <DiagCard />

        <Card title={tr("Встроенная память", "Onboard memory")} icon="info">
          <div class="body-s">
            {tr("Всё, что вы настраиваете, записывается в профиль самой мыши и работает без браузера и программ на любом компьютере. Подсветка и DPI показываются на мыши сразу (live-превью) и не выключают кнопки и макросы.", "Everything you configure is written to the mouse's onboard profile and works without the browser on any computer. Lighting and DPI preview live on the mouse without disabling buttons or macros.")}
          </div>
        </Card>
      </div>
    </div>
  );
}

function DiagCard() {
  const [text, setText] = useState(diagText());
  const tail = text.split("\n").slice(-60).join("\n");
  const download = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    a.download = `g102-journal-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <Card title={tr("Журнал", "Journal")} icon="receipt_long">
      <div class="body-s muted">{tr("Обмен с мышью, ошибки и закрытие страницы — хранится в браузере и переживает закрытие вкладки. Пригодится, если что-то пошло не так.", "Mouse HID traffic, errors, and page lifecycle — stored in browser for troubleshooting.")}</div>
      <pre class="journal">{tail || tr("Пусто", "Empty")}</pre>
      <div class="row" style={{ flexWrap: "wrap" }}>
        <button class="btn tonal" onClick={() => setText(diagText())}><Icon name="refresh" />{tr("Обновить", "Refresh")}</button>
        <button class="btn outlined" onClick={() => { void navigator.clipboard.writeText(text); say(tr("Журнал скопирован", "Journal copied"), "ok"); }}><Icon name="content_copy" />{tr("Копировать", "Copy")}</button>
        <button class="btn outlined" onClick={download}><Icon name="download" />{tr("Скачать", "Download")}</button>
        <button class="btn text" onClick={() => { clearDiag(); setText(""); }}>{tr("Очистить", "Clear")}</button>
      </div>
    </Card>
  );
}

/** Проверка: что мышь на самом деле присылает (кнопки мыши и сочетания клавиш). */
function PressTester() {
  const [log, setLog] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const push = (t: string) => setLog((l) => [t, ...l].slice(0, 6));
  useEffect(() => {
    if (!over) return;
    const k = (e: KeyboardEvent) => {
      if (e.repeat || ["Meta", "Control", "Alt", "Shift"].includes(e.key)) return;
      const mod = (e.ctrlKey ? MOD.ctrl : 0) | (e.shiftKey ? MOD.shift : 0) | (e.altKey ? MOD.alt : 0) | (e.metaKey ? MOD.cmd : 0);
      const key = codeToHid(e.code);
      push(`${tr("Клавиши", "Keys")}: ${modSymbols(mod)}${key !== undefined ? keySymbol(key) : e.key}`);
      e.preventDefault();
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [over]);
  const names = [
    tr("левая", "left"),
    tr("средняя", "middle"),
    tr("правая", "right"),
    tr("назад (4)", "back (4)"),
    tr("вперёд (5)", "forward (5)"),
  ];
  return (
    <div class="tester" onMouseEnter={() => setOver(true)} onMouseLeave={() => setOver(false)}
      onMouseDown={(e) => { e.preventDefault(); push(`${tr("Кнопка мыши", "Mouse button")}: ${names[e.button] ?? e.button + 1}`); }}
      onContextMenu={(e) => e.preventDefault()}
      onWheel={(e) => push(e.deltaX ? `${tr("Колесо вбок", "Wheel tilt")} ${e.deltaX > 0 ? "→" : "←"}` : `${tr("Колесо", "Wheel")} ${e.deltaY > 0 ? tr("вниз", "down") : tr("вверх", "up")}`)}
      data-tip={tr("Проверка того, что записано в мышь: наведите сюда и нажимайте кнопки, в том числе с зажатым G-Shift", "Test what the mouse sends: hover here and press buttons, including with G-Shift held")}>
      <div class="row"><Icon name="ads_click" /><span class="label-l grow">{tr("Проверка нажатий", "Press tester")}</span>
        {log.length > 0 && <button class="btn text small" onMouseDown={(e) => e.stopPropagation()} onClick={() => setLog([])}>{tr("Очистить", "Clear")}</button>}</div>
      {log.length ? log.map((l, i) => <div key={i} class={`body-s mono ${i ? "muted" : ""}`}>{l}</div>)
        : <div class="body-s muted">{tr("Наведите сюда и нажимайте кнопки мыши — тут появится, что она присылает. Медиаклавиши и спецфункции (DPI, G-Shift) браузер не видит.", "Hover here and press mouse buttons to see what it sends. Media keys and special functions (DPI, G-Shift) aren't visible to the browser.")}</div>}
    </div>
  );
}
