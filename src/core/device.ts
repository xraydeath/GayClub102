import { Hidpp, HidppError, crcCCITT, be16 } from "./hidpp";
import { Profile, parseProfile, serializeProfile, Led } from "./model";
import { tr } from "./i18n";

export interface ProfilesInfo {
  memoryModel: number;
  profileFormat: number;
  macroFormat: number;
  profileCount: number;
  buttonCount: number;
  sectorCount: number;
  sectorSize: number;
}

export interface LiveState {
  onboard: boolean;
  dpi: number;
  dpiIndex: number;
  rateHz: number;
}

const FEATURES = [0x0001, 0x0003, 0x0005, 0x2201, 0x8060, 0x8071, 0x8100] as const;

/** Logitech G102/G203 LIGHTSYNC: только встроенная память + live-превью DPI и подсветки. */
export class G102 {
  features = new Map<number, number>();
  info!: ProfilesInfo;
  name = "";
  private effectIndex?: Map<number, number>;

  private constructor(public readonly hid: Hidpp) {}

  static async open(dev: HIDDevice): Promise<G102> {
    if (!dev.opened) await dev.open();
    const g = new G102(new Hidpp(dev));
    for (const f of FEATURES) {
      const idx = await g.hid.featureIndex(f);
      if (idx !== undefined) g.features.set(f, idx);
    }
    const onboard = g.features.get(0x8100);
    if (onboard === undefined) throw new Error(tr("Мышь не поддерживает встроенные профили (0x8100)", "Mouse does not support onboard profiles (0x8100)"));
    const d = await g.hid.request(onboard, 0x00);
    g.info = {
      memoryModel: d[0], profileFormat: d[1], macroFormat: d[2], profileCount: d[3],
      buttonCount: d[5], sectorCount: d[6], sectorSize: be16(d, 7),
    };
    g.name = dev.productName || "Logitech G102";
    return g;
  }

  get pid() { return this.hid.dev.productId; }

  private feat(id: number): number {
    const f = this.features.get(id);
    if (f === undefined) throw new HidppError(0x07);
    return f;
  }

  // ---------- режим памяти ----------

  async onboardMode(): Promise<number> {
    return (await this.hid.request(this.feat(0x8100), 0x20, [0x00]))[0];
  }

  async setOnboardMode(mode: 1 | 2) {
    await this.hid.request(this.feat(0x8100), 0x10, [mode]);
  }

  /** Перечитать профиль из памяти (короткое переключение host → память).
   *  Проверено на G102: сбрасывает live-DPI и live-подсветку к значениям профиля. */
  async reloadProfile() {
    await this.setOnboardMode(2);
    await this.setOnboardMode(1);
  }

  /** Если мышь осталась в host-режиме после другой программы — вернуть встроенную память. */
  async ensureOnboard(): Promise<boolean> {
    if ((await this.onboardMode()) === 2) { await this.setOnboardMode(1); return true; }
    return false;
  }

  async liveState(): Promise<LiveState> {
    const mode = await this.onboardMode();
    const di = await this.hid.request(this.feat(0x8100), 0xb0);
    let dpi = 0, rateHz = 0;
    const d = this.features.get(0x2201);
    if (d !== undefined) dpi = be16(await this.hid.request(d, 0x20, [0x00]), 1);
    const r = this.features.get(0x8060);
    if (r !== undefined) { const ms = (await this.hid.request(r, 0x10))[0]; rateHz = ms ? Math.round(1000 / ms) : 0; }
    return { onboard: mode === 1, dpi, dpiIndex: di[0] ?? 0, rateHz };
  }

  // ---------- сектора ----------

  async readSector(sector: number): Promise<number[]> {
    const size = this.info.sectorSize;
    const out = new Array(size).fill(0xff);
    for (let off = 0; off < size; off += 16) {
      const use = size - off < 16 ? size - 16 : off;
      const r = await this.hid.request(this.feat(0x8100), 0x50, [sector >> 8, sector & 0xff, use >> 8, use & 0xff]);
      for (let i = 0; i < 16; i++) out[use + i] = r[i];
    }
    return out;
  }

  async writeSector(sector: number, data: number[]) {
    const size = this.info.sectorSize;
    const d = [...data];
    while (d.length < size) d.push(0xff);
    d.length = size;
    const crc = crcCCITT(d, size - 2);
    d[size - 2] = crc >> 8;
    d[size - 1] = crc & 0xff;
    const f = this.feat(0x8100);
    await this.hid.request(f, 0x60, [sector >> 8, sector & 0xff, 0, 0, size >> 8, size & 0xff]);
    for (let off = 0; off < size; off += 16) {
      const chunk = Array.from({ length: 16 }, (_, i) => (off + i < size ? d[off + i] : 0xff));
      await this.hid.request(f, 0x70, chunk);
    }
    await this.hid.request(f, 0x80);
  }

  async readProfile(): Promise<Profile> {
    return parseProfile(await this.readSector(1));
  }

  async writeProfile(p: Profile) {
    await this.writeSector(1, serializeProfile(p, this.info.sectorSize));
  }

  async readMacroSectors(): Promise<Map<number, number[]>> {
    const m = new Map<number, number[]>();
    for (let s = 2; s < this.info.sectorCount; s++) m.set(s, await this.readSector(s));
    return m;
  }

  async writeMacroSectors(next: Map<number, number[]>, prev: Map<number, number[]>) {
    for (const [s, data] of next) {
      const old = prev.get(s);
      if (old && old.slice(0, -2).join() === data.slice(0, -2).join()) continue;
      if (data.every((x) => x === 0xff) && old?.every((x) => x === 0xff)) continue;
      await this.writeSector(s, data);
    }
  }

  async readAllSectors(): Promise<number[][]> {
    const all: number[][] = [];
    for (let s = 0; s < this.info.sectorCount; s++) all.push(await this.readSector(s));
    return all;
  }

  // ---------- live-превью (проверено на G102: работает во встроенной памяти) ----------

  async liveDpi(dpi: number) {
    const v = Math.max(200, Math.min(8000, Math.round(dpi)));
    await this.hid.request(this.feat(0x2201), 0x30, [0x00, v >> 8, v & 0xff, 0x00]);
  }

  private async effects(): Promise<Map<number, number>> {
    if (this.effectIndex) return this.effectIndex;
    const f = this.feat(0x8071);
    const m = new Map<number, number>();
    const ci = await this.hid.request(f, 0x00, [0x00, 0xff, 0x00]);
    const n = ci[4] ?? 0;
    for (let e = 0; e < Math.min(n, 16); e++) {
      const ei = await this.hid.request(f, 0x00, [0x00, e, 0x00]);
      m.set(be16(ei, 2), e);
    }
    this.effectIndex = m;
    return m;
  }

  /** Показать подсветку на мыши без записи (параметры live-эффекта 0x8071 = байты профиля без байта режима). */
  async liveLighting(led: Led) {
    const f = this.feat(0x8071);
    const eff = await this.effects();
    const id = led.mode === 0x00 ? 0x01 : led.mode;
    const idx = eff.get(id);
    if (idx === undefined) throw new Error(tr("Мышь не поддерживает этот эффект", "Mouse does not support this effect"));
    const p = new Array(10).fill(0);
    if (led.mode === 0x01) { p[0] = led.color[0]; p[1] = led.color[1]; p[2] = led.color[2]; }
    if (led.mode === 0x03) { p[5] = led.period >> 8; p[6] = led.period & 0xff; p[7] = led.intensity; }
    if (led.mode === 0x0a) {
      p[0] = led.color[0]; p[1] = led.color[1]; p[2] = led.color[2];
      p[3] = led.period >> 8; p[4] = led.period & 0xff; p[6] = led.intensity;
    }
    await this.hid.request(f, 0x50, [0x01, 0x03, 0x05]);
    await this.hid.request(f, 0x10, [0x00, idx, ...p, 0x01]);
  }

  async close() {
    this.hid.dispose();
    try { await this.hid.dev.close(); } catch { /* уже закрыто */ }
  }
}
