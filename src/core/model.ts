import { signal } from "@preact/signals";
import { crcCCITT, le16, be16 } from "./hidpp";
import { tr } from "./i18n";

/** Для какой системы показывать сочетания и пресеты (бит «cmd» = ⌘ на Mac и Win на Windows). */
export type Platform = "mac" | "win";
export const platform = signal<Platform>(
  (localStorage.getItem("gc102.platform") as Platform) ?? (/Win/i.test(navigator.platform || navigator.userAgent) ? "win" : "mac"),
);
platform.subscribe((v) => localStorage.setItem("gc102.platform", v));

// ---------- Клавиши ----------

export const MOD = { ctrl: 0x01, shift: 0x02, alt: 0x04, cmd: 0x08 } as const;

export function hidKeyName(code: number): string {
  if (code >= 0x04 && code <= 0x1d) return String.fromCharCode(0x61 + code - 0x04);
  if (code >= 0x1e && code <= 0x26) return String(code - 0x1e + 1);
  if (code === 0x27) return "0";
  if (code >= 0x3a && code <= 0x45) return `f${code - 0x3a + 1}`;
  if (code >= 0x68 && code <= 0x73) return `f${code - 0x68 + 13}`;
  if (code >= 0x59 && code <= 0x61) return `num${code - 0x59 + 1}`;
  if (code === 0x62) return "num0";
  const named: Record<number, string> = {
    0x28: "enter", 0x29: "esc", 0x2a: "backspace", 0x2b: "tab", 0x2c: "space",
    0x2d: "-", 0x2e: "=", 0x2f: "[", 0x30: "]", 0x31: "\\", 0x33: ";", 0x34: "'",
    0x35: "`", 0x36: ",", 0x37: ".", 0x38: "/", 0x39: "capslock", 0x46: "printscreen", 0x47: "scrolllock", 0x48: "pause", 0x49: "insert", 0x4a: "home", 0x4b: "pageup",
    0x4c: "delete", 0x4d: "end", 0x4e: "pagedown", 0x53: "numlock", 0x54: "num/", 0x55: "num*", 0x56: "num-", 0x57: "num+", 0x58: "numenter",
    0x63: "num.", 0x64: "intl\\", 0x65: "menu", 0x67: "num=", 0x4f: "right", 0x50: "left", 0x51: "down", 0x52: "up",
  };
  return named[code] ?? `0x${code.toString(16)}`;
}

export function keySymbol(code: number): string {
  if (platform.value === "win") {
    const w: Record<number, string> = { 0x28: "Enter", 0x29: "Esc", 0x2a: "Backspace", 0x2b: "Tab", 0x2c: "Space", 0x46: "PrtSc", 0x4c: "Del",
      0x4f: "→", 0x50: "←", 0x51: "↓", 0x52: "↑" };
    return w[code] ?? hidKeyName(code).toUpperCase();
  }
  const s: Record<number, string> = {
    0x46: "PrtSc", 0x4c: "⌦",
    0x28: "↩", 0x29: "⎋", 0x2a: "⌫", 0x2b: "⇥", 0x2c: "Space",
    0x4f: "→", 0x50: "←", 0x51: "↓", 0x52: "↑",
  };
  return s[code] ?? hidKeyName(code).toUpperCase();
}

export function modSymbols(mod: number): string {
  mod = (mod | (mod >> 4)) & 0x0f; // правые Ctrl/Shift/Alt/⌘ подписываем как левые
  if (platform.value === "win") {
    return (mod & MOD.ctrl ? "Ctrl+" : "") + (mod & MOD.cmd ? "Win+" : "") + (mod & MOD.alt ? "Alt+" : "") + (mod & MOD.shift ? "Shift+" : "");
  }
  return (mod & MOD.ctrl ? "⌃" : "") + (mod & MOD.alt ? "⌥" : "") + (mod & MOD.shift ? "⇧" : "") + (mod & MOD.cmd ? "⌘" : "");
}

/** Код клавиши браузера (KeyboardEvent.code) → HID usage. */
export function codeToHid(code: string): number | undefined {
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return 0x04 + m[1].charCodeAt(0) - 65;
  m = /^Digit([0-9])$/.exec(code);
  if (m) return m[1] === "0" ? 0x27 : 0x1e + Number(m[1]) - 1;
  m = /^F([0-9]{1,2})$/.exec(code);
  if (m && +m[1] >= 1 && +m[1] <= 12) return 0x3a + +m[1] - 1;
  const t: Record<string, number> = {
    Enter: 0x28, Escape: 0x29, Backspace: 0x2a, Tab: 0x2b, Space: 0x2c, Minus: 0x2d, Equal: 0x2e,
    BracketLeft: 0x2f, BracketRight: 0x30, Backslash: 0x31, Semicolon: 0x33, Quote: 0x34,
    Backquote: 0x35, Comma: 0x36, Period: 0x37, Slash: 0x38,
    ArrowRight: 0x4f, ArrowLeft: 0x50, ArrowDown: 0x51, ArrowUp: 0x52, Delete: 0x4c,
    Home: 0x4a, End: 0x4d, PageUp: 0x4b, PageDown: 0x4e,
    PrintScreen: 0x46, ScrollLock: 0x47, Pause: 0x48, Insert: 0x49, CapsLock: 0x39, ContextMenu: 0x65, IntlBackslash: 0x64,
    NumLock: 0x53, NumpadDivide: 0x54, NumpadMultiply: 0x55, NumpadSubtract: 0x56, NumpadAdd: 0x57, NumpadEnter: 0x58,
    NumpadDecimal: 0x63, NumpadEqual: 0x67,
  };
  m = /^Numpad([0-9])$/.exec(code);
  if (m) return m[1] === "0" ? 0x62 : 0x59 + Number(m[1]) - 1;
  m = /^F(1[3-9]|2[0-4])$/.exec(code);
  if (m) return 0x68 + Number(m[1]) - 13;
  return t[code];
}

/** Модификатор по коду клавиши (бит в байте модификаторов HID, правые — старшие биты). */
export function codeToModBit(code: string): number | undefined {
  return ({ ControlLeft: 0x01, ShiftLeft: 0x02, AltLeft: 0x04, MetaLeft: 0x08,
    ControlRight: 0x10, ShiftRight: 0x20, AltRight: 0x40, MetaRight: 0x80 } as Record<string, number>)[code];
}

/** Подпись сочетания: модификаторы + одна или несколько клавиш. */
export function comboText(mod: number, keys: number[]): string {
  const k = keys.map(keySymbol).join("+");
  const t = `${modSymbols(mod)}${k}`;
  return (platform.value === "win" ? t.replace(/\+$/, "") : t) || "—";
}

// ---------- Назначения кнопок (4 байта, см. REPORT.md §6.11) ----------

export type Binding =
  | { kind: "mouse"; button: number }            // 1-based
  | { kind: "key"; mod: number; key: number }
  | { kind: "consumer"; usage: number }
  | { kind: "special"; code: number; profile: number }
  | { kind: "macro"; page: number; offset: number }
  | { kind: "disabled" }
  | { kind: "raw"; bytes: number[] };

export const SPECIAL_NAMES: Record<number, string> = {
  0x00: "нет действия", 0x01: "наклон влево", 0x02: "наклон вправо", 0x03: "DPI выше",
  0x04: "DPI ниже", 0x05: "цикл DPI", 0x06: "DPI по умолчанию", 0x07: "DPI Shift",
  0x08: "след. профиль", 0x09: "пред. профиль", 0x0a: "цикл профилей", 0x0b: "G-Shift",
};
const SPECIAL_NAMES_EN: Record<number, string> = {
  0x00: "No action", 0x01: "Tilt Left", 0x02: "Tilt Right", 0x03: "DPI Up",
  0x04: "DPI Down", 0x05: "Cycle DPI", 0x06: "Default DPI", 0x07: "DPI Shift",
  0x08: "Next Profile", 0x09: "Prev Profile", 0x0a: "Cycle Profiles", 0x0b: "G-Shift",
};

export function parseBinding(d: ArrayLike<number>, o: number): Binding {
  const t = d[o], sub = d[o + 1], p0 = d[o + 2], p1 = d[o + 3];
  if (t === 0x80) {
    if (sub === 0x01) {
      const mask = be16(d, o + 2);
      return { kind: "mouse", button: mask === 0 ? 0 : Math.clz32(1) - Math.clz32(mask & -mask) + 1 };
    }
    if (sub === 0x02) return { kind: "key", mod: p0, key: p1 };
    if (sub === 0x03) return { kind: "consumer", usage: be16(d, o + 2) };
    return { kind: "raw", bytes: [t, sub, p0, p1] };
  }
  if (t === 0x90) return { kind: "special", code: sub, profile: p1 };
  if (t === 0x00) return { kind: "macro", page: sub, offset: p1 };
  if (t === 0xff) return { kind: "disabled" };
  return { kind: "raw", bytes: [t, sub, p0, p1] };
}

export function bindingBytes(b: Binding): number[] {
  switch (b.kind) {
    case "mouse": {
      const mask = b.button >= 1 && b.button <= 16 ? 1 << (b.button - 1) : 0;
      return [0x80, 0x01, mask >> 8, mask & 0xff];
    }
    case "key": return [0x80, 0x02, b.mod, b.key];
    case "consumer": return [0x80, 0x03, b.usage >> 8, b.usage & 0xff];
    case "special": return [0x90, b.code, 0x00, b.profile];
    case "macro": return [0x00, b.page, 0x00, b.offset];
    case "disabled": return [0xff, 0xff, 0xff, 0xff];
    case "raw": return [...b.bytes, 0xff, 0xff, 0xff, 0xff].slice(0, 4);
  }
}

export const sameBinding = (a: Binding, b: Binding) => bindingBytes(a).join() === bindingBytes(b).join();

const MOUSE_NAMES = ["", "Левый клик", "Правый клик", "Средний клик", "Назад", "Вперёд"];
const MOUSE_NAMES_EN = ["", "Left Click", "Right Click", "Middle Click", "Back", "Forward"];
const mouseName = (b: number) => tr(MOUSE_NAMES[b] ?? `Кнопка мыши ${b}`, MOUSE_NAMES_EN[b] ?? `Mouse ${b}`);

export function bindingLabel(b: Binding): string {
  switch (b.kind) {
    case "mouse": return mouseName(b.button);
    case "key": return comboText(b.mod, b.key ? [b.key] : []);
    case "consumer": return `${tr("Медиа", "Media")} 0x${b.usage.toString(16).padStart(4, "0")}`;
    case "special": return tr(SPECIAL_NAMES[b.code] ?? `Спец 0x${b.code.toString(16)}`, SPECIAL_NAMES_EN[b.code] ?? `Special 0x${b.code.toString(16)}`);
    case "macro": return `${tr("Макрос", "Macro")} ${b.page}:${b.offset}`;
    case "disabled": return tr("Отключено", "Disabled");
    case "raw": return `Raw ${b.bytes.map((x) => x.toString(16).padStart(2, "0")).join(" ")}`;
  }
}

// ---------- Подсветка (11 байт, REPORT.md §6.12) ----------

export type LedMode = "off" | "static" | "cycle" | "breathing" | "other";

export interface Led {
  mode: number;          // байт режима как в мыши
  color: [number, number, number];
  period: number;        // мс
  intensity: number;     // 0..100, 0 = 100
  raw: number[];
}

export function parseLed(raw: ArrayLike<number>): Led {
  const r = Array.from({ length: 11 }, (_, i) => raw[i] ?? 0);
  const led: Led = { mode: r[0], color: [0, 0, 0], period: 0, intensity: 0, raw: r };
  if (r[0] === 0x01 || r[0] === 0x0a) led.color = [r[1], r[2], r[3]];
  if (r[0] === 0x03) { led.period = be16(r, 6); led.intensity = r[8]; }
  if (r[0] === 0x0a) { led.period = be16(r, 4); led.intensity = r[7]; }
  return led;
}

export function ledBytes(l: Led): number[] {
  const r = [...l.raw];
  r[0] = l.mode;
  switch (l.mode) {
    case 0x00: for (let i = 1; i < 11; i++) r[i] = 0; break;
    case 0x01:
      r[1] = l.color[0]; r[2] = l.color[1]; r[3] = l.color[2]; r[4] = 0;
      for (let i = 5; i < 11; i++) r[i] = 0;
      break;
    case 0x03:
      for (let i = 1; i < 6; i++) r[i] = 0;
      r[6] = l.period >> 8; r[7] = l.period & 0xff; r[8] = l.intensity; r[9] = 0; r[10] = 0;
      break;
    case 0x0a:
      r[1] = l.color[0]; r[2] = l.color[1]; r[3] = l.color[2];
      r[4] = l.period >> 8; r[5] = l.period & 0xff; r[6] = 0; r[7] = l.intensity;
      for (let i = 8; i < 11; i++) r[i] = 0;
      break;
  }
  return r;
}

/**
 * Вторая запись подсветки в профиле (alt_leds, байты 230–251). G HUB кладёт туда тот же эффект
 * на 50 % яркости (у вас было 01 185713 → 01 0c2b09). К G-Shift она не относится — делаем так же.
 */
export function dimLed(l: Led): Led {
  const d = structuredClone(l);
  if (l.mode === 0x01) d.color = l.color.map((v) => Math.floor(v / 2)) as [number, number, number];
  if (l.mode === 0x03 || l.mode === 0x0a) d.intensity = Math.max(1, Math.floor(l.intensity / 2));
  return d;
}

export function ledModeName(l: Led): LedMode {
  return ({ 0x00: "off", 0x01: "static", 0x03: "cycle", 0x0a: "breathing" } as Record<number, LedMode>)[l.mode] ?? "other";
}

export const speedToPeriod = (speed: number) => Math.round(8000 - (Math.max(1, Math.min(100, speed)) - 1) * 7000 / 99);
export const periodToSpeed = (p: number) => (p < 1000 || p > 8000) ? 50 : Math.max(1, Math.min(100, Math.round(1 + (8000 - p) * 99 / 7000)));
export const ledBrightness = (l: Led) => (l.mode === 0x03 || l.mode === 0x0a) ? (l.intensity === 0 ? 100 : l.intensity) : 100;

/** Статический цвет: яркость хранится как приглушённый цвет. */
export function splitColor(c: [number, number, number]): { base: [number, number, number]; level: number } {
  const m = Math.max(...c);
  if (m === 0) return { base: [255, 255, 255], level: 0 };
  return { base: c.map((v) => Math.min(255, Math.round(v * 255 / m))) as [number, number, number], level: Math.max(1, Math.round(m * 100 / 255)) };
}
export const dimColor = (c: [number, number, number], level: number) =>
  c.map((v) => Math.round(v * level / 100)) as [number, number, number];

export function makeLed(mode: LedMode, color: [number, number, number], brightness: number, speed: number): Led {
  const b = Math.max(1, Math.min(100, Math.round(brightness)));
  const r = new Array(11).fill(0);
  const code = { off: 0x00, static: 0x01, cycle: 0x03, breathing: 0x0a, other: 0x00 }[mode];
  r[0] = code;
  return {
    mode: code,
    color: mode === "static" ? dimColor(color, b) : color,
    period: mode === "cycle" || mode === "breathing" ? speedToPeriod(speed) : 0,
    intensity: mode === "cycle" || mode === "breathing" ? b : 0,
    raw: r,
  };
}

// ---------- Профиль (сектор 1, раскладка libratbag / формат G402) ----------

export interface Profile {
  reportRate: number;
  defaultDpi: number;
  shiftDpi: number;
  dpi: number[];          // 5 уровней, 0 = выключен
  name: string;
  buttons: Binding[];     // 16
  altButtons: Binding[];  // 16 (G-Shift)
  leds: Led[];            // 2
  altLeds: Led[];         // 2
  raw: number[];
}

const LED_OFFSETS = [208, 219, 230, 241];

function decodeName(b: number[]): string {
  if (b.every((x) => x === 0xff)) return "";
  let s = "";
  for (let i = 0; i + 1 < b.length; i += 2) {
    const u = b[i] | (b[i + 1] << 8);
    if (u === 0) break;
    s += String.fromCharCode(u);
  }
  return s;
}

export function parseProfile(raw: number[]): Profile {
  const rr = raw[0] || 1;
  return {
    reportRate: Math.round(1000 / rr),
    defaultDpi: raw[1],
    shiftDpi: raw[2],
    dpi: [0, 1, 2, 3, 4].map((i) => le16(raw, 3 + 2 * i)),
    name: decodeName(raw.slice(160, 208)),
    buttons: Array.from({ length: 16 }, (_, i) => parseBinding(raw, 32 + i * 4)),
    altButtons: Array.from({ length: 16 }, (_, i) => parseBinding(raw, 96 + i * 4)),
    leds: [parseLed(raw.slice(208, 219)), parseLed(raw.slice(219, 230))],
    altLeds: [parseLed(raw.slice(230, 241)), parseLed(raw.slice(241, 252))],
    raw: [...raw],
  };
}

export function serializeProfile(p: Profile, sectorSize: number): number[] {
  const out = [...p.raw];
  while (out.length < sectorSize) out.push(0xff);
  out.length = sectorSize;
  out[0] = Math.max(1, Math.min(255, Math.round(1000 / Math.max(1, p.reportRate))));
  out[1] = p.defaultDpi;
  out[2] = p.shiftDpi;
  for (let i = 0; i < 5; i++) { out[3 + 2 * i] = p.dpi[i] & 0xff; out[4 + 2 * i] = (p.dpi[i] >> 8) & 0xff; }
  for (let i = 0; i < 48; i++) out[160 + i] = 0;
  [...p.name.slice(0, 23)].forEach((ch, i) => {
    const u = ch.charCodeAt(0);
    out[160 + 2 * i] = u & 0xff; out[161 + 2 * i] = u >> 8;
  });
  p.buttons.forEach((b, i) => bindingBytes(b).forEach((v, k) => (out[32 + i * 4 + k] = v)));
  p.altButtons.forEach((b, i) => bindingBytes(b).forEach((v, k) => (out[96 + i * 4 + k] = v)));
  [...p.leds, ...p.altLeds].forEach((l, i) => ledBytes(l).forEach((v, k) => (out[LED_OFFSETS[i] + k] = v)));
  const crc = crcCCITT(out, sectorSize - 2);
  out[sectorSize - 2] = crc >> 8;
  out[sectorSize - 1] = crc & 0xff;
  return out;
}

export const cloneProfile = (p: Profile): Profile => structuredClone(p);

// ---------- Макросы (формат G402, 16-битные поля big-endian — REPORT.md §6.12a) ----------

export type Step =
  | { t: "keyDown" | "keyUp"; mod: number; key: number }
  | { t: "mouseDown" | "mouseUp"; button: number }
  | { t: "delay"; ms: number }
  | { t: "consDown" | "consUp"; usage: number }
  | { t: "waitRelease" | "repeatWhilePressed" | "repeatUntilCanceled" };

export interface Macro {
  id: string;
  name: string;
  page: number;
  offset: number;
  steps: Step[];
  /** Макрос в мыши, связанный с макросом из библиотеки сайта. */
  libId?: string;
}

export function stepBytes(s: Step): number[] {
  const w = (op: number, v: number) => [op, (v >> 8) & 0xff, v & 0xff];
  const mask = (b: number) => (b >= 1 && b <= 16 ? 1 << (b - 1) : 0);
  switch (s.t) {
    case "waitRelease": return [0x01];
    case "repeatWhilePressed": return [0x02];
    case "repeatUntilCanceled": return [0x03];
    case "delay": return w(0x40, s.ms);
    case "mouseDown": return w(0x41, mask(s.button));
    case "mouseUp": return w(0x42, mask(s.button));
    case "keyDown": return [0x43, s.mod, s.key];
    case "keyUp": return [0x44, s.mod, s.key];
    case "consDown": return w(0x45, s.usage);
    case "consUp": return w(0x46, s.usage);
  }
}

export const macroBytes = (m: Macro) => [...m.steps.flatMap(stepBytes), 0xff];

export function parseMacro(d: number[], page: number, offset: number, name: string): Macro | undefined {
  const limit = d.length - 2;
  if (offset >= limit || d[offset] === 0xff) return undefined;
  const steps: Step[] = [];
  const btn = (m: number) => (m === 0 ? 1 : 31 - Math.clz32(m & -m) + 1);
  for (let i = offset; i < limit;) {
    const op = d[i];
    if (op === 0xff) return { id: crypto.randomUUID(), name, page, offset, steps };
    if (op === 0x00) { i += 1; continue; }
    if (op === 0x01) { steps.push({ t: "waitRelease" }); i += 1; continue; }
    if (op === 0x02) { steps.push({ t: "repeatWhilePressed" }); i += 1; continue; }
    if (op === 0x03) { steps.push({ t: "repeatUntilCanceled" }); i += 1; continue; }
    if (i + 2 >= limit) return undefined;
    const v = be16(d, i + 1);
    switch (op) {
      case 0x40: steps.push({ t: "delay", ms: v }); break;
      case 0x41: steps.push({ t: "mouseDown", button: btn(v) }); break;
      case 0x42: steps.push({ t: "mouseUp", button: btn(v) }); break;
      case 0x43: steps.push({ t: "keyDown", mod: d[i + 1], key: d[i + 2] }); break;
      case 0x44: steps.push({ t: "keyUp", mod: d[i + 1], key: d[i + 2] }); break;
      case 0x45: steps.push({ t: "consDown", usage: v }); break;
      case 0x46: steps.push({ t: "consUp", usage: v }); break;
      default: return undefined;
    }
    i += 3;
  }
  return steps.length ? { id: crypto.randomUUID(), name, page, offset, steps } : undefined;
}

/** Макрос записан старой версией GayClub102 (16-битные поля little-endian). */
export function looksLegacy(m: Macro): boolean {
  const wide = m.steps.flatMap((s) => s.t === "delay" ? [s.ms] : s.t === "consDown" || s.t === "consUp" ? [s.usage] : []);
  return wide.length > 0 && wide.every((v) => v >= 0x100 && (v & 0xff) === 0);
}

export function fixLegacy(m: Macro): Macro {
  const sw = (v: number) => ((v >> 8) | (v << 8)) & 0xffff;
  return {
    ...m,
    steps: m.steps.map((s) =>
      s.t === "delay" ? { ...s, ms: sw(s.ms) }
      : s.t === "consDown" || s.t === "consUp" ? { ...s, usage: sw(s.usage) }
      : (s.t === "mouseDown" || s.t === "mouseUp") && s.button >= 9 ? { ...s, button: s.button - 8 }
      : s),
  };
}

export function stepLabel(s: Step): string {
  switch (s.t) {
    case "keyDown": return `${tr("Нажать", "Press")} ${modSymbols(s.mod)}${keySymbol(s.key)}`;
    case "keyUp": return `${tr("Отпустить", "Release")} ${modSymbols(s.mod)}${keySymbol(s.key)}`;
    case "mouseDown": return `${tr("Мышь", "Mouse")} ↓ ${mouseName(s.button)}`;
    case "mouseUp": return `${tr("Мышь", "Mouse")} ↑ ${mouseName(s.button)}`;
    case "delay": return `${tr("Пауза", "Delay")} ${s.ms} ${tr("мс", "ms")}`;
    case "consDown": return `${tr("Медиа", "Media")} ↓ 0x${s.usage.toString(16)}`;
    case "consUp": return `${tr("Медиа", "Media")} ↑ 0x${s.usage.toString(16)}`;
    case "waitRelease": return tr("Ждать отпускания", "Wait for release");
    case "repeatWhilePressed": return tr("Повторять, пока нажата", "Repeat while held");
    case "repeatUntilCanceled": return tr("Повторять до повторного нажатия", "Repeat until pressed again");
  }
}

/** Упаковка макросов в сектора 2..N-1 (последние 2 байта сектора — CRC). */
export function packMacros(macros: Macro[], sectorCount: number, sectorSize: number) {
  const usable = sectorSize - 2;
  const sectors = new Map<number, number[]>();
  for (let s = 2; s < sectorCount; s++) sectors.set(s, new Array(sectorSize).fill(0xff));
  const remap = new Map<string, { page: number; offset: number }>();
  const placed: Macro[] = [];
  let sec = 2, off = 0;
  for (const m of macros) {
    const b = macroBytes(m);
    if (b.length > usable) throw new Error(tr(`Макрос «${m.name}» больше сектора (${b.length} Б)`, `Macro “${m.name}” exceeds sector size (${b.length} B)`));
    if (off + b.length > usable) { sec++; off = 0; }
    if (sec >= sectorCount) throw new Error(tr("Макросы не помещаются в память мыши", "Macros do not fit in mouse memory"));
    const buf = sectors.get(sec)!;
    b.forEach((v, i) => (buf[off + i] = v));
    remap.set(`${m.page}:${m.offset}`, { page: sec, offset: off });
    placed.push({ ...m, page: sec, offset: off });
    off += b.length;
  }
  return { sectors, remap, placed };
}

export const be16Of = be16;
