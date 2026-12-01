import { logRx, logTx } from "./diag";
import { tr } from "./i18n";
// HID++ 2.0 поверх WebHID (длинный отчёт 0x11, 20 байт, устройство 0xFF — USB напрямую).

export const ERROR_NAMES: Record<number, string> = {
  0x01: "invalid subid", 0x02: "invalid address", 0x03: "invalid value",
  0x04: "connect fail", 0x05: "too many", 0x06: "busy", 0x07: "unsupported",
  0x08: "invalid argument", 0x09: "out of range", 0x0a: "hardware error",
  0x0b: "logitech internal", 0x0c: "invalid feature index", 0x0d: "invalid function",
};

export class HidppError extends Error {
  constructor(public code: number | "timeout") {
    super(code === "timeout"
      ? tr("мышь не ответила (таймаут)", "mouse did not respond (timeout)")
      : `${tr("ошибка HID++", "HID++ error")} 0x${code.toString(16).padStart(2, "0")} (${ERROR_NAMES[code] ?? "?"})`);
  }
}

const LOGITECH = 0x046d;
export const SUPPORTED_PIDS = new Set([0xc09d, 0xc092, 0xc093, 0xc084]);

/** Интерфейс мыши, в котором есть vendor-коллекция HID++ с выходным отчётом 0x11. */
export function isHidppInterface(d: HIDDevice): boolean {
  if (d.vendorId !== LOGITECH) return false;
  return d.collections.some((c) =>
    c.usagePage === 0xff00 && (c.outputReports ?? []).some((r) => r.reportId === 0x11));
}

export async function requestMouse(): Promise<HIDDevice | undefined> {
  const list = await navigator.hid.requestDevice({
    filters: [{ vendorId: LOGITECH, usagePage: 0xff00 }],
  });
  return list.find(isHidppInterface) ?? list[0];
}

export async function knownMice(): Promise<HIDDevice[]> {
  const list = await navigator.hid.getDevices();
  return list.filter(isHidppInterface);
}

type Pending = {
  swid: number;
  resolve: (b: number[]) => void;
  reject: (e: Error) => void;
  timer: number;
};

export class Hidpp {
  private swid = 0;
  private pending: Pending | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly onInputReport = (e: HIDInputReportEvent) => this.onReport(e);

  constructor(public readonly dev: HIDDevice) {
    dev.addEventListener("inputreport", this.onInputReport);
  }

  dispose() {
    this.dev.removeEventListener("inputreport", this.onInputReport);
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.reject(new Error("устройство отключено"));
      this.pending = null;
    }
  }

  private onReport(e: HIDInputReportEvent) {
    logRx(e.reportId, new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength));
    const p = this.pending;
    if (!p) return;
    const b = [e.reportId, ...new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength)];
    if (b.length < 4 || (b[0] !== 0x10 && b[0] !== 0x11)) return;
    if (b[2] === 0xff) {
      // ошибка HID++ 2.0: [rid, dev, 0xFF, featIdx, func|swid, code]
      if ((b[4] & 0x0f) !== p.swid) return;
      this.finish(p, () => p.reject(new HidppError(b[5] ?? 0xff)));
      return;
    }
    if ((b[3] & 0x0f) !== p.swid) return;
    this.finish(p, () => p.resolve(b.slice(4)));
  }

  private finish(p: Pending, fn: () => void) {
    clearTimeout(p.timer);
    this.pending = null;
    fn();
  }

  /** Запрос к фиче. Все запросы идут строго по одному. */
  request(feature: number, fn: number, params: number[] = [], timeoutMs = 1000): Promise<number[]> {
    const run = () => new Promise<number[]>((resolve, reject) => {
      this.swid = (this.swid % 15) + 1;
      const swid = this.swid;
      const pkt = new Uint8Array(19);
      pkt[0] = 0xff;
      pkt[1] = feature;
      pkt[2] = (fn & 0xf0) | swid;
      params.slice(0, 16).forEach((v, i) => (pkt[3 + i] = v & 0xff));
      const timer = window.setTimeout(() => {
        if (this.pending?.swid === swid) this.pending = null;
        reject(new HidppError("timeout"));
      }, timeoutMs);
      this.pending = { swid, resolve, reject, timer };
      logTx(pkt);
      this.dev.sendReport(0x11, pkt).catch((err) => {
        clearTimeout(timer);
        this.pending = null;
        reject(err);
      });
    });
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  async featureIndex(featureId: number): Promise<number | undefined> {
    try {
      const r = await this.request(0x00, 0x00, [featureId >> 8, featureId & 0xff]);
      return r[0] ? r[0] : undefined;
    } catch {
      return undefined;
    }
  }
}

export const be16 = (b: ArrayLike<number>, i: number) => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
export const le16 = (b: ArrayLike<number>, i: number) => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);

export function crcCCITT(data: ArrayLike<number>, len = data.length): number {
  let crc = 0xffff;
  for (let i = 0; i < len; i++) {
    crc ^= (data[i] & 0xff) << 8;
    for (let k = 0; k < 8; k++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

export const hex = (b: ArrayLike<number>) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(" ");
