import { signal } from "@preact/signals";
import { useMemo } from "preact/hooks";
import { Led } from "../core/model";
import { useNow } from "./m3";
import { tr } from "../core/i18n";

/** Цвет корпуса на картинке (как у вашей мыши). */
export type Body = "black" | "white" | "blue" | "lilac";
const VALID_BODIES = new Set<Body>(["black", "white", "blue", "lilac"]);
const savedBody = localStorage.getItem("gc102.body") as Body | null;
export const bodyColor = signal<Body>(savedBody && VALID_BODIES.has(savedBody) ? savedBody : "black");
bodyColor.subscribe((v) => localStorage.setItem("gc102.body", v));

const BODIES: Record<Body, { name: string; en: string; swatch: [string, string]; unlitLogo: string; light: boolean }> = {
  black: { name: "Чёрный", en: "Black", swatch: ["#4a4c52", "#141518"], unlitLogo: "#292929", light: false },
  white: { name: "Белый", en: "White", swatch: ["#ffffff", "#d5d6da"], unlitLogo: "#cccccc", light: true },
  blue: { name: "Синий", en: "Blue", swatch: ["#5d8ad0", "#183c76"], unlitLogo: "#1e3b6e", light: false },
  lilac: { name: "Сиреневый", en: "Lilac", swatch: ["#efe8fb", "#a594c8"], unlitLogo: "#b9a6d6", light: true },
};

// ---------- Фото мыши (из G HUB, public/g102/*.webp) ----------
// Координаты — в пикселях исходного фото 1440×2791 (как в метаданных G HUB); webp вдвое меньше,
// но рисуется в тех же размерах.
const PHOTO_W = 1440, PHOTO_H = 2791;
const PK = 520 / PHOTO_H;          // фото вписано в viewBox по высоте 520
const PX = 16;                      // и сдвинуто так, чтобы центр был на x = 150
const photoUrl = (b: Body) => `${import.meta.env.BASE_URL}g102/${b}.webp`;

/** Точки кнопок на фото (из метаданных G HUB). */
const PHOTO_MARKERS: Record<number, { x: number; y: number }> = {
  0: { x: 374, y: 816.5 },     // G1 левая
  1: { x: 1099.9, y: 816.5 },  // G2 правая
  2: { x: 723.6, y: 809.5 },   // G3 колесо
  3: { x: 58.3, y: 1696.5 },   // G4 назад
  4: { x: 63.3, y: 1307.5 },   // G5 вперёд
  5: { x: 720, y: 1251.2 },    // G6 DPI
};
/** Контур полосы LIGHTSYNC (clip из метаданных G HUB); внешняя кромка — до «s-99,247.5». */
const STRIP_DATA = "M104.1,2020.5l19.3,98l22.1,93.1c0-0.1,27.6,84.1,27.8,84.6l18.3,45.8c0,0,55,121,70.5,140.5s11.5,23,77,110s186.5,144,198,150s94.5,31,131,32.5s98,9.5,166.5-3s120.5-39,141-47.5s87.5-54,115-82s65-69.5,92-116s63-105,73.5-130.5s74.7-167.9,98.7-338.9s-99,247.5-99,247.5l-186,264l-178.5,112.5l-247.5-3l-154.5-42l-147-162l-157.5-295.5l-54-162.5L104.1,2020.5z";
const STRIP_EDGE = STRIP_DATA.slice(0, STRIP_DATA.indexOf("s-99,247.5"));
const LOGO = { x: 530, y: 2200, w: 380, h: 350 };

/** Точка кнопки i в координатах viewBox (−40 −10 380 560). */
export function markerAt(i: number): { x: number; y: number } {
  const m = PHOTO_MARKERS[i];
  return { x: PX + m.x * PK, y: m.y * PK };
}

type Light = { mode: number; color: [number, number, number]; period: number; intensity: number };

/** Цвет зоны в момент t (как мышь: смена цветов — по кругу оттенков, дыхание — косинус). */
function ledColor(led: Light | undefined, t: number): { c: string; a: number } | null {
  if (!led) return null;
  const period = (led.period || 4000) / 1000;
  const phase = t / 1000 / period;
  const level = Math.max(8, led.intensity || 100) / 100;
  switch (led.mode) {
    case 0x01: {
      const [r, g, b] = led.color;
      const m = Math.max(r, g, b);
      if (m === 0) return null;
      // статическая яркость записана как приглушённый цвет: показываем оттенок, яркость — прозрачностью
      return { c: `rgb(${Math.round((r * 255) / m)} ${Math.round((g * 255) / m)} ${Math.round((b * 255) / m)})`, a: Math.max(0.12, m / 255) };
    }
    case 0x03: return { c: `hsl(${((phase % 1) * 360).toFixed(1)} 100% 55%)`, a: level };
    case 0x0a: {
      const k = 0.5 - 0.5 * Math.cos(2 * Math.PI * phase);
      const [r, g, b] = led.color;
      return { c: `rgb(${r} ${g} ${b})`, a: (0.04 + 0.96 * k) * level };
    }
    default: return null;
  }
}

let seq = 0;
const DEMO: Light[] = [{ mode: 0x03, color: [0, 0, 0], period: 9000, intensity: 100 }];

export function MouseArt({ leds, width = 260, markers, active, onMarker, demo }: {
  leds?: Led[]; width?: number; markers?: boolean; active?: number | null; onMarker?: (i: number) => void; demo?: boolean;
}) {
  const body = bodyColor.value;
  const { light, unlitLogo } = BODIES[body];
  const src: Light[] | undefined = demo ? DEMO : leds;
  const animated = !!src?.some((l) => l.mode === 0x03 || l.mode === 0x0a);
  const t = useNow(animated);
  const strip = ledColor(src?.[0], t);
  const logo = ledColor(src?.[1] ?? src?.[0], t);
  const u = useMemo(() => `ma${++seq}`, []);
  const id = (s: string) => `${u}-${s}`;
  const url = (s: string) => `url(#${id(s)})`;
  const photo = photoUrl(body);
  const plus = { mixBlendMode: light ? "normal" : "plus-lighter" } as const;

  return (
    <svg viewBox="-40 -10 380 560" width={width} height={(width * 560) / 380} style={{ overflow: "visible", display: "block" }}
      role="img" aria-label={tr("Мышь Logitech G102", "Logitech G102 Mouse")}>
      <defs>
        <filter id={id("b70")} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="70" /></filter>
        <filter id={id("b40")} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="40" /></filter>
        <filter id={id("b3")} x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="3" /></filter>
        <filter id={id("sh")} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="60" /></filter>
        {/* буква G в фото — прозрачная прорезь: инвертированная альфа даёт её форму */}
        <filter id={id("inv")}><feColorMatrix type="matrix" values="0 0 0 -1 1  0 0 0 -1 1  0 0 0 -1 1  0 0 0 0 1" /></filter>
        <clipPath id={id("logoClip")}><rect x={LOGO.x} y={LOGO.y} width={LOGO.w} height={LOGO.h} /></clipPath>
        <mask id={id("gmask")} maskUnits="userSpaceOnUse" x="0" y="0" width={PHOTO_W} height={PHOTO_H}>
          <g clip-path={url("logoClip")}><image href={photo} width={PHOTO_W} height={PHOTO_H} filter={url("inv")} /></g>
        </mask>
        {/* концы полосы на боках гаснут плавно */}
        <linearGradient id={id("fadeG")} gradientUnits="userSpaceOnUse" x1="0" y1="1980" x2="0" y2="2250">
          <stop offset="0" stop-color="#000" /><stop offset="1" stop-color="#fff" />
        </linearGradient>
        <mask id={id("fade")} maskUnits="userSpaceOnUse" x="-600" y="-600" width={PHOTO_W + 1200} height={PHOTO_H + 1200}>
          <rect x="-600" y="-600" width={PHOTO_W + 1200} height={PHOTO_H + 1200} fill={url("fadeG")} />
        </mask>
      </defs>
      <g transform={`translate(${PX} 0) scale(${PK})`}>
        {/* тень на столе */}
        <ellipse cx="720" cy="1520" rx="640" ry="1280" fill="#000" opacity={light ? 0.22 : 0.45} filter={url("sh")} />
        {/* свет логотипа — под фото, виден сквозь прорезь буквы */}
        <rect x={LOGO.x} y={LOGO.y} width={LOGO.w} height={LOGO.h} fill={logo ? logo.c : unlitLogo} />
        {logo && <rect x={LOGO.x} y={LOGO.y} width={LOGO.w} height={LOGO.h} fill="#fff" opacity={(light ? 0.1 : 0.25) * logo.a} />}
        {logo && <rect x={LOGO.x} y={LOGO.y} width={LOGO.w} height={LOGO.h} fill="#000" opacity={1 - logo.a} />}
        <image href={photo} width={PHOTO_W} height={PHOTO_H} />
        {strip && (
          <g mask={url("fade")} opacity={strip.a}>
            {/* свет на столе вокруг мыши */}
            <path d={STRIP_EDGE} fill="none" stroke={strip.c} stroke-width="160" stroke-linecap="round" filter={url("b70")}
              opacity={light ? 0.45 : 0.85} style={plus} />
            {/* светящаяся линия по нижней кромке */}
            <path d={STRIP_EDGE} fill="none" stroke={strip.c} stroke-width="30" stroke-linecap="round" filter={url("b3")} style={plus} />
            {/* яркая сердцевина */}
            <path d={STRIP_EDGE} fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" filter={url("b3")}
              opacity={light ? 0.35 : 0.55} style={{ mixBlendMode: "plus-lighter" }} />
          </g>
        )}
        {logo && (
          <g filter={url("b40")} opacity={(light ? 0.5 : 0.85) * logo.a} style={plus}>
            <rect x={LOGO.x} y={LOGO.y} width={LOGO.w} height={LOGO.h} fill={logo.c} mask={url("gmask")} />
          </g>
        )}
      </g>

      {markers && [0, 1, 2, 3, 4, 5].map((i) => {
        const p = markerAt(i);
        const on = active === i;
        return (
          <g key={i} transform={`translate(${p.x} ${p.y})`} style={{ cursor: "pointer" }} onClick={() => onMarker?.(i)}>
            <circle r="18" fill="transparent" />
            {on && <circle r="17" fill="var(--md-sys-color-primary)" opacity="0.25" />}
            <circle r="10" fill={on ? "var(--md-sys-color-primary)" : "var(--md-sys-color-surface)"} stroke={on ? "var(--md-sys-color-on-primary)" : "var(--md-sys-color-on-surface)"} stroke-width="2.5" />
            <circle r="3.5" fill={on ? "var(--md-sys-color-on-primary)" : "var(--md-sys-color-on-surface)"} />
          </g>
        );
      })}
    </svg>
  );
}

export function BodyPicker() {
  return (
    <div class="swatches" role="radiogroup" aria-label={tr("Цвет корпуса на картинке", "Mouse body color")}>
      {(Object.keys(BODIES) as Body[]).map((b) => (
        <button key={b} aria-pressed={bodyColor.value === b} title={tr(`Корпус: ${BODIES[b].name.toLowerCase()}`, `Body: ${BODIES[b].en.toLowerCase()}`)}
          style={{ background: `linear-gradient(135deg, ${BODIES[b].swatch[0]}, ${BODIES[b].swatch[1]})` }} onClick={() => (bodyColor.value = b)} />
      ))}
    </div>
  );
}
