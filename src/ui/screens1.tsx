import { useEffect, useRef, useState } from "preact/hooks";
import {
  device, profile, saved, live, edit, liveLighting, liveDpi, endLive, macros, scrubbing, library, usedMacros,
  browserProfiles, activeBrowserProfileId, saveBrowserProfile, updateBrowserProfile, loadBrowserProfile, deleteBrowserProfile,
} from "../store";
import {
  Led, LedMode, ledModeName, makeLed, ledBytes, dimLed, splitColor, ledBrightness, periodToSpeed, Profile,
} from "../core/model";
import { Card, Chip, Icon, Segmented, Slider, fromHex, rgb, toHex } from "./m3";
import { MouseArt, BodyPicker } from "./MouseArt";
import { lang, tr } from "../core/i18n";

export type Tab = "home" | "lighting" | "buttons" | "dpi" | "macros" | "device";

const modeTitle = (m: string) => ({
  off: tr("Выкл", "Off"),
  static: tr("Статический", "Static"),
  cycle: tr("Смена цветов", "Color Cycle"),
  breathing: tr("Дыхание", "Breathing"),
  other: tr("Не поддерживается", "Unsupported"),
}[m] ?? m);

// ---------- Обзор ----------

export function Home({ go }: { go: (t: Tab) => void }) {
  const p = profile.value!;
  const g = device.value!;
  const st = live.value;
  const lvl = p.dpi.filter((d) => d >= 200);
  const row = (t: Tab, icon: string, title: string, value: string) => (
    <button class="list-item state" onClick={() => go(t)}>
      <span class="lead"><Icon name={icon} /></span>
      <span class="grow"><span class="headline">{title}</span><span class="supporting">{value}</span></span>
      <Icon name="chevron_right" class="muted" />
    </button>
  );
  return (
    <div class="column">
      <section class="stage" style={{ position: "relative", top: 0, height: "auto", minHeight: 0, padding: "28px 0 80px", alignItems: "center" }}>
        <MouseArt leds={p.leds} width={250} />
        <div class="stage-foot"><BodyPicker /></div>
      </section>
      <dl class="stats" style={{ margin: 0 }}>
        <div class="stat"><dt>{tr("Сейчас", "Current")}</dt><dd>{st?.dpi ?? "—"} <span class="body-s muted">DPI</span></dd></div>
        <div class="stat"><dt>{tr("Частота", "Rate")}</dt><dd>{p.reportRate} <span class="body-s muted">{tr("Гц", "Hz")}</span></dd></div>
      </dl>
      <section class="list">
        {row("lighting", "lightbulb", tr("Подсветка", "Lighting"), modeTitle(ledModeName(p.leds[0])))}
        {row("buttons", "touch_app", tr("Кнопки", "Buttons"), tr("Назначения, команды, G-Shift", "Bindings, commands, G-Shift"))}
        {row("dpi", "speed", "DPI", tr(`${lvl.length} ур. · ${p.dpi[p.defaultDpi] ?? "—"} по умолчанию`, `${lvl.length} levels · ${p.dpi[p.defaultDpi] ?? "—"} default`))}
        {row("macros", "keyboard", tr("Макросы", "Macros"), tr(`${library.value.length} на сайте · ${usedMacros(macros.value, p).length} в мыши`, `${library.value.length} in browser · ${usedMacros(macros.value, p).length} on mouse`))}
        {row("device", "settings", tr("Мышь", "Mouse"), tr(`${g.name} · PID 0x${g.pid.toString(16)} · бэкап`, `${g.name} · PID 0x${g.pid.toString(16)} · backup`))}
      </section>
      <Card title={tr("Имя профиля", "Profile name")} icon="badge">
        <input class="text-field" maxLength={23} value={p.name} placeholder={tr("Без имени", "Unnamed")}
          onInput={(e) => edit((x) => { x.name = (e.target as HTMLInputElement).value.slice(0, 23); })} />
      </Card>
      <BrowserProfilesCard />
    </div>
  );
}

function BrowserProfilesCard() {
  const list = browserProfiles.value;
  const activeId = activeBrowserProfileId.value;
  const active = list.find((x) => x.id === activeId);
  return (
    <Card title={tr("Профили в браузере", "Browser profiles")} icon="bookmarks" extra={
      <div class="row">
        {active && (
          <button class="btn outlined small" onClick={() => updateBrowserProfile(active.id)} title={tr("Перезаписать выбранный профиль текущими настройками", "Overwrite selected profile with current settings")}>
            <Icon name="sync" />{tr("Обновить", "Update")}
          </button>
        )}
        <button class="btn tonal small" onClick={() => saveBrowserProfile()} title={tr("Сохранить текущие настройки как новый профиль в браузере", "Save current settings as a new browser profile")}>
          <Icon name="add" />{tr("Сохранить новый", "Save new")}
        </button>
      </div>
    }>
      {!list.length ? (
        <div class="body-s muted">{tr("Сохранённых профилей пока нет. Нажмите «Сохранить новый», чтобы запомнить текущие настройки в браузере и быстро переключаться между ними.", "No saved profiles yet. Click “Save new” to store your current settings in the browser and switch between them.")}</div>
      ) : (
        <>
          <div class="list">
            {list.map((bp) => {
              const on = bp.id === activeId;
              const dpis = bp.profile.dpi.filter((d) => d >= 200);
              const defDpi = bp.profile.dpi[bp.profile.defaultDpi] ?? dpis[0];
              const sub = `${modeTitle(ledModeName(bp.profile.leds[0]))} · ${defDpi ? `${defDpi} DPI` : "—"} · ${bp.profile.reportRate} ${tr("Гц", "Hz")}`;
              return (
                <div key={bp.id} class={`list-item state ${on ? "on" : ""}`} onClick={() => loadBrowserProfile(bp.id)}>
                  <span class="lead"><Icon name={on ? "bookmark_added" : "bookmark"} fill={on} /></span>
                  <span class="grow">
                    <span class="headline">{bp.name}</span>
                    <span class="supporting">{sub}</span>
                  </span>
                  <button class="icon-btn state" title={tr("Удалить профиль из браузера", "Delete profile from browser")} onClick={(e) => {
                    e.stopPropagation();
                    deleteBrowserProfile(bp.id);
                  }}><Icon name="delete" /></button>
                </div>
              );
            })}
          </div>
          <div class="body-s muted">{tr("Нажмите на профиль, чтобы загрузить его в редактор. Для записи в мышь нажмите «Записать» (⌘S).", "Click a profile to load it into the editor. Click “Write” (⌘S) to flash it to the mouse.")}</div>
        </>
      )}
    </Card>
  );
}

// ---------- Подсветка ----------

const SWATCHES = ["#00b8fc", "#0047ff", "#7a00ff", "#ff00c8", "#ff003e", "#ff5e01", "#ffc400", "#9bff00", "#00ff5a", "#00ffd5", "#ffffff", "#2ba30c"];
const getEffects = (): { id: LedMode; title: string; sub: string; tip: string }[] => [
  { id: "off", title: tr("Выкл", "Off"), sub: tr("Не светится", "No light"), tip: tr("Подсветка выключена — немного экономит питание", "Lighting is off — saves a little power") },
  { id: "static", title: tr("Статический", "Static"), sub: tr("Один цвет", "Single color"), tip: tr("Постоянный цвет; яркость записывается как приглушённый цвет", "Constant color; brightness is stored by dimming RGB") },
  { id: "cycle", title: tr("Смена цветов", "Color Cycle"), sub: tr("Радуга по кругу", "Rainbow loop"), tip: tr("Плавно перебирает все оттенки; скорость — один круг за период", "Smoothly cycles through hues; speed sets cycle duration") },
  { id: "breathing", title: tr("Дыхание", "Breathing"), sub: tr("Плавно гаснет", "Smooth pulse"), tip: tr("Выбранный цвет плавно загорается и гаснет", "Selected color smoothly fades in and out") },
];

/** Тот же эффект; цвет ±3 по каналу, скорость и яркость ±1 % — считаем «как было». */
function nearlySame(a: Led, b: Led): boolean {
  if (a.mode !== b.mode) return false;
  const color = a.color.every((v, i) => Math.abs(v - b.color[i]) <= 3);
  const speed = Math.abs(periodToSpeed(a.period) - periodToSpeed(b.period)) <= 1;
  const level = Math.abs(ledBrightness(a) - ledBrightness(b)) <= 1;
  switch (a.mode) {
    case 0x00: return true;
    case 0x01: return color;
    case 0x03: return speed && level;
    case 0x0a: return color && speed && level;
    default: return false;
  }
}

/** Текущие параметры LED в «человеческом» виде. */
function ledParams(l: Led) {
  const mode = ledModeName(l);
  if (mode === "static") { const s = splitColor(l.color); return { mode, base: s.base, level: s.level || 100, speed: 50 }; }
  return { mode, base: (l.mode === 0x0a ? l.color : [0, 184, 252]) as [number, number, number], level: ledBrightness(l), speed: periodToSpeed(l.period) };
}

export function Lighting() {
  const p = profile.value!;
  const [hexText, setHexText] = useState<string | null>(null);
  const leds = p.leds;
  const led = leds[0];
  const cur = ledParams(led);

  const firstLive = useRef(true);
  useEffect(() => () => { void endLive(); }, []);
  useEffect(() => {
    if (firstLive.current) { firstLive.current = false; return; }
    liveLighting(led);
  }, [JSON.stringify(led.raw), led.mode, led.color.join(), led.period, led.intensity]);

  const savedLeds = saved.value?.leds;
  const apply = (mode: LedMode, base: [number, number, number], level: number, speed: number, tileSwitch = false) => {
    const made = makeLed(mode, base, level, speed);
    // вернулись к эффекту из памяти — берём сохранённую запись байт-в-байт (иначе ложное «не записано»)
    const pick = (i: number): Led => {
      const s = savedLeds?.[i];
      if (!s) return made;
      if (tileSwitch && s.mode === made.mode) return structuredClone(s);
      return nearlySame(s, made) ? structuredClone(s) : made;
    };
    edit((x: Profile) => {
      const list = x.leds;
      list.forEach((_, i) => (list[i] = pick(i)));
      // вторая запись — как у G HUB: тот же эффект на 50 %; вернули как было — берём её из памяти
      const s = saved.value;
      list.forEach((l, i) => {
        const same = s && ledBytes(s.leds[i]).join() === ledBytes(l).join();
        x.altLeds[i] = same && s ? structuredClone(s.altLeds[i]) : dimLed(l);
      });
    });
  };

  const unsupported = cur.mode === "other";
  const hasColor = cur.mode === "static" || cur.mode === "breathing";
  const hasSpeed = cur.mode === "cycle" || cur.mode === "breathing";

  return (
    <div class="split">
      <div class="panel">
        <Card title={tr("Эффект", "Effect")} icon="auto_awesome">
          {unsupported && (
            <div class="banner"><Icon name="warning" />
              <div class="body-s">{tr("В памяти мыши записан эффект, который G102 не показывает (например, «Волна»). Выберите другой и запишите в мышь.", "Mouse memory has an effect not supported by G102 (e.g. Wave). Pick another and write to mouse.")}</div>
            </div>
          )}
          <div class="effects">
            {getEffects().map((e) => {
              const c = rgb(cur.mode === "static" || cur.mode === "breathing" ? cur.base : [0, 184, 252]);
              return (
                <button key={e.id} class={`effect state ${cur.mode === e.id ? "on" : ""}`} aria-pressed={cur.mode === e.id} data-tip={e.tip}
                  onClick={() => apply(e.id, cur.base, cur.level, cur.speed, e.id !== cur.mode)}>
                  <span class={`fx fx-${e.id}`} style={{ "--c": c }}>{e.id === "off" && <Icon name="power_settings_new" sm />}</span>
                  <span class="grow"><span class="fx-title">{e.title}</span><span class="fx-sub">{e.sub}</span></span>
                </button>
              );
            })}
          </div>
        </Card>

        {cur.mode !== "off" && !unsupported && (
          <Card title={tr("Яркость и скорость", "Brightness & speed")} icon="tune">
            <Slider label={tr("Яркость", "Brightness")} suffix="%" min={1} max={100} value={cur.level}
              onScrub={(a) => (scrubbing.value = a)}
              onInput={(v) => apply(cur.mode, cur.base, v, cur.speed)} />
            <div class="chips">
              {[10, 25, 50, 75, 100].map((v) => (
                <Chip key={v} selected={cur.level === v} onClick={() => apply(cur.mode, cur.base, v, cur.speed)}>{v}%</Chip>
              ))}
            </div>
            {hasSpeed && (
              <Slider label={tr("Скорость", "Speed")} suffix="%" min={1} max={100} value={cur.speed}
                onScrub={(a) => (scrubbing.value = a)}
                onInput={(v) => apply(cur.mode, cur.base, cur.level, v)} />
            )}
            {cur.mode === "static" && <div class="body-s muted">{tr("Для статического цвета яркость записывается в мышь как приглушённый цвет.", "For static color, brightness is saved by dimming the RGB values.")}</div>}
          </Card>
        )}

        {hasColor && (
          <Card title={tr("Цвет", "Color")} icon="palette">
            <div class="row" style={{ gap: 12 }}>
              <input type="color" value={toHex(cur.base)} 
                onInput={(e) => { const c = fromHex((e.target as HTMLInputElement).value); if (c) apply(cur.mode, splitColor(c).base, cur.level, cur.speed); }} />
              <input class="text-field mono grow" value={hexText ?? toHex(cur.base).slice(1).toUpperCase()}
                onInput={(e) => setHexText((e.target as HTMLInputElement).value)}
                onBlur={() => { const c = hexText && fromHex(hexText); if (c) apply(cur.mode, splitColor(c).base, cur.level, cur.speed); setHexText(null); }}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
            </div>
            <div class="palette">
              {SWATCHES.map((h) => {
                const c = fromHex(h)!;
                const on = toHex(splitColor(c).base) === toHex(cur.base);
                return (
                  <button key={h} title={h} aria-pressed={on} onClick={() => apply(cur.mode, splitColor(c).base, cur.level, cur.speed)}
                    style={{ background: rgb(c) }} />
                );
              })}
            </div>
          </Card>
        )}

        <div class="hint-row"><Icon name="visibility" />{tr("Изменения сразу видны на мыши (live-превью во встроенной памяти). Чтобы сохранить — «Записать».", "Changes are shown on the mouse immediately (live preview in onboard memory). Click “Write” to save.")}</div>
      </div>

      <div class="stage" style={{ alignItems: "center", justifyContent: "center", paddingBottom: 56 }}>
        <MouseArt leds={leds} width={280} />
        <div class="stage-foot"><BodyPicker /></div>
      </div>
    </div>
  );
}

// ---------- DPI ----------

const LEVEL_COLORS = ["#4f8cff", "#3ecf6e", "#ffa23e", "#ff5c8a", "#b07cff"];
const PRESETS = [400, 800, 1600, 3200, 6400];

export function Dpi() {
  const p = profile.value!;
  const st = live.value;
  const active = p.dpi.map((d, i) => ({ d, i })).filter((x) => x.d >= 200).map((x) => x.i);
  const [sel, setSel] = useState(active.includes(p.defaultDpi) ? p.defaultDpi : active[0] ?? 0);
  const selDpi = p.dpi[sel] ?? 0;

  const firstLive = useRef(true);
  useEffect(() => () => { void endLive(); }, []);
  useEffect(() => {
    if (firstLive.current) { firstLive.current = false; return; }
    if (selDpi >= 200) liveDpi(selDpi);
  }, [sel, selDpi]);

  const setDpi = (i: number, v: number) => edit((x) => { x.dpi[i] = Math.max(200, Math.min(8000, Math.round(v / 50) * 50)); });
  const rebuild = (order: number[], x: Profile) => {
    const map = new Map<number, number>();
    const dpi = [0, 0, 0, 0, 0];
    order.forEach((old, n) => { dpi[n] = x.dpi[old]; map.set(old, n); });
    x.dpi = dpi;
    x.defaultDpi = map.get(x.defaultDpi) ?? 0;
    x.shiftDpi = map.get(x.shiftDpi) ?? 0;
    setSel(map.get(sel) ?? 0);
  };
  const add = () => edit((x) => {
    const order = x.dpi.map((d, i) => ({ d, i })).filter((q) => q.d >= 200).map((q) => q.i);
    const free = [0, 1, 2, 3, 4].find((i) => x.dpi[i] < 200);
    if (free === undefined || order.length >= 5) return;
    x.dpi[free] = Math.min(8000, (x.dpi[order[order.length - 1]] ?? 800) + 400);
    rebuild([...order, free], x);
    setSel(order.length);
  });
  const remove = (i: number) => edit((x) => {
    const order = x.dpi.map((d, k) => ({ d, k })).filter((q) => q.d >= 200 && q.k !== i).map((q) => q.k);
    if (order.length) rebuild(order, x);
  });
  const sortAsc = () => edit((x) => {
    const order = x.dpi.map((d, i) => ({ d, i })).filter((q) => q.d >= 200).sort((a, b) => a.d - b.d).map((q) => q.i);
    rebuild(order, x);
  });
  const sorted = active.map((i) => p.dpi[i]).every((v, k, a) => k === 0 || a[k - 1] <= v);

  return (
    <div class="split">
      <div class="panel">
        <Card title={tr("Уровни DPI", "DPI levels")} icon="speed"
          extra={<><span class="badge" data-tip={tr("Мышь хранит до пяти уровней DPI", "Mouse stores up to 5 DPI levels")}>{tr(`${active.length} из 5`, `${active.length} of 5`)}</span><button class="icon-btn" title={tr("Расставить уровни по возрастанию — G6 будет переключать от меньшего к большему", "Sort ascending — G6 will cycle from lowest to highest")} disabled={sorted || active.length < 2} onClick={sortAsc}><Icon name="sort" /></button></>}>
          <div class="list dpi-list">
            {active.map((i, n) => {
              const on = sel === i;
              const isDef = p.defaultDpi === i, isShift = p.shiftDpi === i;
              return (
                <div key={i} class={`list-item dpi-level ${on ? "on" : "state"}`} onClick={() => setSel(i)}>
                  <div class="row" style={{ gap: 16 }}>
                    <span class="dpi-dot" data-tip={tr(`Уровень ${n + 1}: G6 включает уровни по порядку`, `Level ${n + 1}: G6 cycles levels in order`)} style={{ background: LEVEL_COLORS[i] }}>{n + 1}</span>
                    <span class="grow">
                      <span class="dpi-value">{p.dpi[i].toLocaleString(lang.value)}<small> DPI</small></span>
                      <span class="supporting">{isDef && isShift ? tr("По умолчанию · DPI Shift", "Default · DPI Shift") : isDef ? tr("По умолчанию", "Default") : isShift ? "DPI Shift" : tr(`Уровень ${n + 1}`, `Level ${n + 1}`)}</span>
                    </span>
                    {isDef && <Icon name="star" fill class="dpi-tag" />}
                    {isShift && <Icon name="bolt" fill class="dpi-tag" />}
                    <Icon name={on ? "expand_less" : "expand_more"} class="muted" />
                  </div>
                  {on && (
                    <div class="dpi-editor" onClick={(e) => e.stopPropagation()}>
                      <div class="dpi-stepper">
                        <button class="icon-btn state" title={tr("Уменьшить на 50", "Decrease by 50")} disabled={p.dpi[i] <= 200} onClick={() => setDpi(i, p.dpi[i] - 50)}><Icon name="remove" /></button>
                        <input class="mono" type="number" min={200} max={8000} step={50} value={p.dpi[i]}
                          onChange={(e) => setDpi(i, Number((e.target as HTMLInputElement).value))}
                          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
                        <button class="icon-btn state" title={tr("Увеличить на 50", "Increase by 50")} disabled={p.dpi[i] >= 8000} onClick={() => setDpi(i, p.dpi[i] + 50)}><Icon name="add" /></button>
                      </div>
                      <Slider min={200} max={8000} step={50} value={p.dpi[i]} color={LEVEL_COLORS[i]}
                        onScrub={(a) => (scrubbing.value = a)} onInput={(v) => setDpi(i, v)} />
                      <div class="button-group small presets">
                        {PRESETS.map((v) => (
                          <button key={v} class="state" aria-pressed={p.dpi[i] === v} onClick={() => setDpi(i, v)}>{v}</button>
                        ))}
                      </div>
                      <div class="row" style={{ flexWrap: "wrap" }}>
                        <Chip icon="star" title={tr("С этого уровня мышь начинает работу после подключения", "Default DPI after power-on")} selected={isDef} onClick={() => edit((x) => { x.defaultDpi = i; })}>{tr("По умолчанию", "Default")}</Chip>
                        <Chip icon="bolt" title={tr("Временный DPI, пока зажата кнопка с действием «DPI Shift» (например, для снайпера)", "Temporary DPI while holding a DPI Shift button")} selected={isShift} onClick={() => edit((x) => { x.shiftDpi = i; })}>DPI Shift</Chip>
                        <span class="grow" style={{ flex: 1 }} />
                        <button class="icon-btn state error-text" title={tr("Убрать уровень", "Remove level")} disabled={active.length < 2} onClick={() => remove(i)}><Icon name="delete" /></button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <button class="btn tonal" disabled={active.length >= 5} onClick={add}><Icon name="add" />{tr("Добавить уровень", "Add level")}</button>
          <div class="hint-row" style={{ padding: 0 }}><Icon name="info" />{tr("Кнопка G6 перебирает уровни сверху вниз. DPI Shift — временный DPI, пока зажата кнопка с этим действием.", "G6 cycles levels from top to bottom. DPI Shift is temporary DPI while a DPI Shift button is held.")}</div>
        </Card>

        <Card title={tr("Частота опроса", "Polling rate")} icon="monitoring">
          <Segmented value={p.reportRate} onChange={(v) => edit((x) => { x.reportRate = v; })}
            options={[125, 250, 500, 1000].map((v) => ({ value: v, label: String(v), tip: tr(`Мышь сообщает о движении ${v} раз в секунду (каждые ${(1000 / v).toFixed(v === 1000 ? 0 : 1)} мс)`, `Reports movement ${v} times/sec (every ${(1000 / v).toFixed(v === 1000 ? 0 : 1)} ms)`) }))} />
          <div class="body-s muted">{tr("В герцах. Применяется после записи в мышь — на лету без host-режима G102 её не меняет.", "In Hz. Applied after writing to the mouse — G102 does not change it live without host mode.")}</div>
        </Card>
      </div>

      <div class="stage" style={{ padding: 24 }}>
        <div style={{ textAlign: "center" }}>
          <div class="display-l">{selDpi.toLocaleString(lang.value)}</div>
          <div class="label-l muted">{tr(`DPI · уровень ${active.indexOf(sel) + 1} из ${active.length}`, `DPI · level ${active.indexOf(sel) + 1} of ${active.length}`)}
            {p.defaultDpi === sel && <> · <Icon name="star" sm fill /></>}{p.shiftDpi === sel && <> · <Icon name="bolt" sm fill /></>}
          </div>
        </div>
        <DpiScale p={p} active={active} sel={sel} setSel={setSel} setDpi={setDpi} liveDpi={st?.dpi} />
        <div style={{ flex: 1, display: "grid", placeItems: "center", minHeight: 0 }}>
          <MouseArt leds={p.leds} width={190} />
        </div>
        <div class="hint-row" style={{ justifyContent: "center" }}><Icon name="visibility" />{tr("Выбранный уровень сразу включается на мыши — попробуйте, как ощущается.", "The selected level is applied to the mouse immediately so you can feel it.")}</div>
      </div>
    </div>
  );
}

/**
 * Шкала уровней DPI — слайдер M3 Expressive: трек 16dp со скруглёнными концами, активная часть
 * до выбранного уровня, ручки-штрихи 4×44 с зазором вокруг, пузырь значения над выбранной,
 * точки-остановки на тысячах. Ручки можно тянуть и двигать стрелками (±50, с Shift ±500).
 */
function DpiScale({ p, active, sel, setSel, setDpi, liveDpi }: {
  p: Profile; active: number[]; sel: number; setSel: (i: number) => void; setDpi: (i: number, v: number) => void; liveDpi?: number;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const f = (v: number) => Math.max(0, Math.min(1, (v - 200) / 7800));
  const x = (v: number) => `${f(v) * 100}%`;
  const start = (i: number) => (e: PointerEvent) => {
    const track = (e.currentTarget as HTMLElement).closest(".dpi-scale")!.querySelector(".ds-track") as HTMLElement;
    e.preventDefault();
    (e.currentTarget as HTMLElement).focus({ preventScroll: true, focusVisible: false } as FocusOptions);
    setSel(i); setDrag(i);
    scrubbing.value = true;
    const move = (ev: PointerEvent) => {
      const r = track.getBoundingClientRect();
      setDpi(i, 200 + Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * 7800);
    };
    const up = () => {
      scrubbing.value = false; setDrag(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const key = (i: number) => (e: KeyboardEvent) => {
    const step = e.shiftKey ? 500 : 50;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); setDpi(i, p.dpi[i] + step); }
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); setDpi(i, p.dpi[i] - step); }
  };
  const selV = p.dpi[sel] ?? 200;
  return (
    <div class="dpi-scale">
      <div class="ds-track">
        <div class="ds-active" style={{ width: x(selV), background: LEVEL_COLORS[sel] }} />
        {[1000, 2000, 3000, 4000, 5000, 6000, 7000].map((t) => (
          <span key={t} class={`ds-stop ${t <= selV ? "on" : ""}`} style={{ left: x(t) }} />
        ))}
        {liveDpi && liveDpi >= 200 && <span class="ds-live" style={{ left: x(liveDpi) }} data-tip={`Сейчас в мыши: ${liveDpi} DPI`} />}
      </div>
      {active.map((i, n) => {
        const on = sel === i;
        return (
          <button key={i} class={`ds-handle ${on ? "on" : ""} ${drag === i ? "drag" : ""}`} style={{ left: x(p.dpi[i]), "--c": LEVEL_COLORS[i], zIndex: on ? 3 : 2 }}
            role="slider" aria-valuemin={200} aria-valuemax={8000} aria-valuenow={p.dpi[i]} aria-label={`Уровень ${n + 1}`}
            onPointerDown={start(i) as never} onKeyDown={key(i) as never} onFocus={() => setSel(i)}
            data-tip={on ? undefined : `Уровень ${n + 1}: ${p.dpi[i]} DPI`}>
            <span class="ds-bar" />
            {on && <span class="ds-label bubble">{p.defaultDpi === i ? "★ " : ""}{p.dpi[i]}</span>}
          </button>
        );
      })}
      <div class="ds-ticks">
        {[200, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000].map((t) => (
          <span key={t} style={{ left: x(t) }}>{t >= 1000 ? `${t / 1000}K` : t}</span>
        ))}
      </div>
    </div>
  );
}
