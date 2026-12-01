import type { G102, LiveState } from "./device";
import { DEMO_PROFILE_HEX } from "./demo-profile";

/** Демо-мышь: память G102 из дампа, все операции в памяти браузера. Открывается по ?demo. */
export function demoDevice(): G102 {
  const size = 255;
  const sectors: number[][] = Array.from({ length: 16 }, () => new Array(size).fill(0xff));
  sectors[0] = [0x00, 0x01, 0x01, ...new Array(size - 3).fill(0xff)];
  sectors[1] = DEMO_PROFILE_HEX.match(/../g)!.map((h) => parseInt(h, 16));
  let liveDpi = 2450;
  const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
  const demo = {
    name: "G102 LIGHTSYNC (демо)",
    pid: 0xc092,
    info: { memoryModel: 1, profileFormat: 2, macroFormat: 1, profileCount: 1, buttonCount: 6, sectorCount: 16, sectorSize: size },
    features: new Map<number, number>(),
    hid: { dev: {} as HIDDevice },
    async onboardMode() { return 1; },
    async setOnboardMode() {},
    async reloadProfile() { await wait(); },
    async ensureOnboard() { return false; },
    async liveState(): Promise<LiveState> { return { onboard: true, dpi: liveDpi, dpiIndex: 2, rateHz: 1000 }; },
    async readSector(s: number) { await wait(10); return [...sectors[s]]; },
    async writeSector(s: number, d: number[]) { await wait(); sectors[s] = [...d]; },
    async readProfile() { const { parseProfile } = await import("./model"); return parseProfile([...sectors[1]]); },
    async writeProfile(p: Parameters<G102["writeProfile"]>[0]) {
      const { serializeProfile } = await import("./model");
      await wait(150);
      sectors[1] = serializeProfile(p, size);
    },
    async readMacroSectors() { const m = new Map<number, number[]>(); for (let s = 2; s < 16; s++) m.set(s, [...sectors[s]]); return m; },
    async writeMacroSectors(next: Map<number, number[]>) { for (const [s, d] of next) sectors[s] = [...d]; },
    async readAllSectors() { return sectors.map((s) => [...s]); },
    async liveDpi(v: number) { liveDpi = v; },
    async liveLighting() {},
    async close() {},
  };
  return demo as unknown as G102;
}
