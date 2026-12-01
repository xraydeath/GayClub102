import { useEffect, useState } from "preact/hooks";
import {
  autoConnect, busy, changes, connect, device, disconnect, hidSupported, profile, revert, scrubbing,
  write, legacyFixed, endLive, closeGuarded, say,
} from "./store";
import { Icon, Segmented } from "./ui/m3";
import { lang, tr } from "./core/i18n";
import { MouseArt } from "./ui/MouseArt";
import { Tooltips } from "./ui/Tooltip";
import { Snackbar } from "./ui/Snackbar";
import { Home, Lighting, Dpi, Tab } from "./ui/screens1";
import { Buttons, Macros, DeviceScreen } from "./ui/screens2";

// Floating toolbar, как в wgdash: у открытого раздела — значок с подписью, у остальных — значок.
const TABS: { id: Tab; ru: string; en: string; icon: string }[] = [
  { id: "home", ru: "Обзор", en: "Overview", icon: "home" },
  { id: "lighting", ru: "Подсветка", en: "Lighting", icon: "lightbulb" },
  { id: "buttons", ru: "Кнопки", en: "Buttons", icon: "touch_app" },
  { id: "dpi", ru: "DPI", en: "DPI", icon: "speed" },
  { id: "macros", ru: "Макросы", en: "Macros", icon: "keyboard" },
  { id: "device", ru: "Мышь", en: "Mouse", icon: "settings" },
];

const TITLES: Record<Tab, [string, string]> = {
  home: ["Обзор", "Overview"],
  lighting: ["Подсветка", "Lighting"],
  buttons: ["Назначения кнопок", "Button bindings"],
  dpi: ["Чувствительность", "Sensitivity"],
  macros: ["Макросы", "Macros"],
  device: ["Мышь", "Mouse"],
};

export function App() {
  const [tab, setTab] = useState<Tab>("home");
  const [showFab, setShowFab] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const g = device.value;
  const p = profile.value;
  const ch = changes.value;

  useEffect(() => { void autoConnect(); }, []);
  useEffect(() => {
    const f = () => setScrolled(window.scrollY > 0);
    window.addEventListener("scroll", f, { passive: true });
    return () => window.removeEventListener("scroll", f);
  }, []);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [tab]);
  // FAB появляется, только когда ползунок отпущен; уже показанная не прячется при новом перетаскивании
  useEffect(() => {
    const pending = !!g && ch.length > 0;
    setShowFab((was) => pending && (was || !scrubbing.value));
  }, [ch.join(), scrubbing.value, !!g]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); if (changes.value.length) void write(); }
    };
    window.addEventListener("keydown", h);
    // Сразу после записи (и во время обмена) закрытие вкладки спрашивает подтверждение:
    // так видно, если вкладку закрывает что-то кроме вас.
    const unload = (e: BeforeUnloadEvent) => {
      if (closeGuarded()) { e.preventDefault(); e.returnValue = ""; return; }
      void endLive();
    };
    window.addEventListener("beforeunload", unload);
    return () => { window.removeEventListener("keydown", h); window.removeEventListener("beforeunload", unload); };
  }, []);
  useEffect(() => {
    const t = TITLES[tab];
    document.title = g ? `${tr(t[0], t[1])} · GayClub102` : "GayClub102";
  }, [tab, !!g, lang.value]);

  const legacyOnly = ch.length === 1 && ch[0] === tr("исправление макроса", "macro fix");
  const ready = !!g && !!p;
  const tabTitle = TITLES[tab];

  return (
    <div class="app">
      <header class={`app-bar ${scrolled ? "scrolled" : ""}`}>
        <span class="brand"><Icon name="mouse" fill /></span>
        <div class="titles">
          <div class="title-row">
            <h1>GayClub<span class="brand-accent">102</span></h1>
            {ready && <span class="section-pill">{tr(tabTitle[0], tabTitle[1])}</span>}
          </div>
          <span class="subtitle">{g ? `${g.name}${p?.name ? ` · ${p.name}` : ""}` : tr("Logitech G102 / G203 в браузере", "Logitech G102 / G203 in browser")}</span>
        </div>
        {busy.value && <span class="busy"><Icon name="progress_activity" sm />{tr("Обмен с мышью…", "Syncing…")}</span>}
        <div class="lang-switch" role="group" aria-label={tr("Язык", "Language")}>
          {(["ru", "en"] as const).map((l) => (
            <button key={l} class={`state ${lang.value === l ? "on" : ""}`} aria-pressed={lang.value === l}
              onClick={() => (lang.value = l)}>{l.toUpperCase()}</button>
          ))}
        </div>
        {g ? (
          <button class="icon-btn state" onClick={disconnect} title={tr("Отключить мышь от сайта", "Disconnect mouse")} aria-label={tr("Отключить мышь", "Disconnect mouse")}><Icon name="link_off" /></button>
        ) : hidSupported && (
          <button class="btn filled" onClick={() => connect()} disabled={busy.value}><Icon name="usb" />{tr("Подключить", "Connect")}</button>
        )}
      </header>

      <main class="content">
        {!ready ? <Welcome /> : (
          <div key={`${tab}-${lang.value}`} style={{ display: "contents" }}>
            {tab === "home" ? <Home go={setTab} /> :
              tab === "lighting" ? <Lighting /> :
              tab === "buttons" ? <Buttons /> :
              tab === "dpi" ? <Dpi /> :
              tab === "macros" ? <Macros /> : <DeviceScreen />}
          </div>
        )}
      </main>

      {ready && showFab && (
        <div class="dock-note" role="status">
          <span class="note-icon"><Icon name={legacyOnly ? "build" : "edit_note"} /></span>
          {legacyOnly
            ? <span class="note-text">{tr(`Найден макрос со сломанными паузами (${legacyFixed.value})`, `Found macro with broken delays (${legacyFixed.value})`)}</span>
            : <>
                <span class="note-title">{tr("Не записано", "Unsaved")}</span>
                <span class="note-chips">{ch.map((c) => <span key={c} class="note-chip">{c}</span>)}</span>
              </>}
        </div>
      )}
      {ready && (
        <div class="dock">
          <nav class="nav" aria-label={tr("Разделы", "Sections")}>
            {TABS.map((t) => (
              <button key={t.id} class="state" aria-current={tab === t.id ? "page" : undefined} aria-label={tr(t.ru, t.en)} onClick={() => setTab(t.id)}>
                <Icon name={t.icon} /><span class="label">{tr(t.ru, t.en)}</span>
              </button>
            ))}
          </nav>
          <div class={`dock-fab ${showFab ? "shown" : ""}`} aria-hidden={!showFab}>
            <button class="fab small state" onClick={revert} title={tr("Отменить все незаписанные изменения — вернуть как в мыши", "Revert all unsaved changes")} tabIndex={showFab ? 0 : -1}><Icon name="undo" /></button>
            <button class="fab state" onClick={() => void write()} disabled={busy.value} title={tr("Записать изменения во встроенную память мыши (⌘S)", "Write changes to mouse onboard memory (⌘S)")} tabIndex={showFab ? 0 : -1}>
              <Icon name={legacyOnly ? "build" : "save"} /><span class="fab-text">{legacyOnly ? tr("Исправить", "Fix") : tr("Записать", "Write")}</span>
            </button>
          </div>
        </div>
      )}

      <Tooltips />
      <Snackbar />
    </div>
  );
}

type Os = "mac" | "win" | "linux";
function detectOs(): Os {
  const s = `${navigator.platform} ${navigator.userAgent}`;
  if (/Win/i.test(s)) return "win";
  if (/Linux|X11/i.test(s) && !/Android/i.test(s)) return "linux";
  return "mac";
}

const LINUX_UDEV_CMD =
  `echo 'KERNEL=="hidraw*", SUBSYSTEM=="hidraw", ATTRS{idVendor}=="046d", GROUP="users", MODE="0660", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/99-logitech-hidraw.rules && sudo udevadm control --reload-rules && sudo udevadm trigger`;

const OS_STEP2: Record<Os, { icon: string; title: [string, string]; desc: [string, string] }> = {
  mac: {
    icon: "shield_person",
    title: ["Разрешите «Мониторинг ввода»", "Allow “Input Monitoring”"],
    desc: [
      "Системные настройки → Конфиденциальность и безопасность → Мониторинг ввода → включите браузер и перезапустите его.",
      "System Settings → Privacy & Security → Input Monitoring → enable your browser and restart it.",
    ],
  },
  win: {
    icon: "verified_user",
    title: ["Права системы не нужны", "No extra permissions needed"],
    desc: [
      "Дополнительных разрешений в Windows не требуется. Главное — полностью закройте G HUB в трее (возле часов).",
      "Windows needs no extra permissions. Just make sure G HUB is completely closed in the system tray.",
    ],
  },
  linux: {
    icon: "terminal",
    title: ["Разрешите доступ к hidraw (udev)", "Allow hidraw access (udev)"],
    desc: [
      "Выполните в терминале, затем переподключите мышь (для Flatpak-браузера также нужен доступ к устройствам):",
      "Run in terminal, then replug the mouse (Flatpak browsers also need device access):",
    ],
  },
};

function Welcome() {
  const [os, setOs] = useState<Os>(detectOs);
  const step2 = OS_STEP2[os];
  return (
    <div class="welcome">
      <div class="hero"><MouseArt width={230} demo /></div>
      {!hidSupported ? (
        <>
          <div class="headline-s">{tr("Браузер не поддерживает WebHID", "Browser does not support WebHID")}</div>
          <div class="muted body-l">{tr("Откройте эту страницу в Chrome, Edge, Arc или Opera. Safari и Firefox не умеют работать с USB-устройствами напрямую.", "Open this page in Chrome, Edge, Arc, or Opera. Safari and Firefox cannot access USB HID devices directly.")}</div>
        </>
      ) : (
        <>
          <div>
            <div class="headline-s">{tr("Подключите Logitech G102 / G203", "Connect Logitech G102 / G203")}</div>
            <div class="muted" style={{ marginTop: 8 }}>{tr("Настройки записываются во встроенную память мыши и работают без браузера.", "Settings are written to onboard memory and work without the browser.")}</div>
          </div>
          <Segmented value={os} onChange={setOs} options={[
            { value: "mac", label: "macOS" },
            { value: "win", label: "Windows" },
            { value: "linux", label: "Linux" },
          ]} />
          <div class="list steps">
            <div class="list-item" style={{ cursor: "default" }}><span class="lead"><Icon name="block" /></span>
              <span class="grow"><span class="headline">{os === "linux" ? tr("Закройте Piper / ratbagd и G HUB", "Close Piper / ratbagd and G HUB") : tr("Закройте G HUB и Logi Options+", "Close G HUB and Logi Options+")}</span>
                <span class="supporting">{tr("Они держат мышь и не дают браузеру к ней подключиться.", "They hold the mouse and block the browser from connecting.")}</span></span></div>
            <div class="list-item" style={{ cursor: "default" }}><span class="lead"><Icon name={step2.icon} /></span>
              <span class="grow">
                <span class="headline">{tr(step2.title[0], step2.title[1])}</span>
                <span class="supporting">{tr(step2.desc[0], step2.desc[1])}</span>
                {os === "linux" && (
                  <div class="cmd-box">
                    <code class="mono">{LINUX_UDEV_CMD}</code>
                    <button class="icon-btn state" title={tr("Скопировать команду", "Copy command")} onClick={() => {
                      void navigator.clipboard.writeText(LINUX_UDEV_CMD);
                      say(tr("Команда скопирована", "Command copied"), "ok");
                    }}><Icon name="content_copy" sm /></button>
                  </div>
                )}
              </span></div>
            <div class="list-item" style={{ cursor: "default" }}><span class="lead"><Icon name="usb" /></span>
              <span class="grow"><span class="headline">{tr("Нажмите «Подключить мышь»", "Click “Connect mouse”")}</span><span class="supporting">{tr("И выберите G102 в списке устройств.", "And select G102 in the device picker.")}</span></span></div>
          </div>
          <button class="btn filled" style={{ height: 56, padding: "0 28px", borderRadius: 28 }} onClick={() => connect()} disabled={busy.value}><Icon name="usb" />{tr("Подключить мышь", "Connect mouse")}</button>
        </>
      )}
    </div>
  );
}
