import { beforeAll, describe, expect, it } from 'vitest';

// the audio core listens on the page for the first tap; a bare stand-in is enough here
const g = globalThis as unknown as { document?: unknown; localStorage?: unknown };
g.document ??= { addEventListener() {}, body: { classList: { toggle() {} } }, hidden: false };
g.localStorage ??= { getItem: () => null, setItem() {} };
let bakeCycle: typeof import('../src/audio/engines').bakeCycle, characterOf: typeof import('../src/audio/engines').characterOf;
beforeAll(async () => ({ bakeCycle, characterOf } = await import('../src/audio/engines')));

// seeded 0..1 source so the bake is repeatable
const lcg = (s: number) => () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
const SR = 44100;

describe('engine cycles', () => {
  it('bakes a loop of whole engine cycles, normalised', () => {
    const ch = characterOf('t_mid', 4.6), rpm = 900;
    const d = bakeCycle(SR, ch, rpm, true, lcg(1));
    expect(d.length).toBe(Math.round((120 / rpm) * 6 * SR));
    const peak = d.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    expect(peak).toBeCloseTo(0.9, 3);
    // the seam is smooth: the jump from the last sample to the first is no bigger than an ordinary step
    let step = 0; for (let i = 1; i < d.length; i++) step = Math.max(step, Math.abs(d[i] - d[i - 1]));
    expect(Math.abs(d[0] - d[d.length - 1])).toBeLessThanOrEqual(step);
  });

  it('pulses at the firing rate: cylinders × rpm / 120', () => {
    const ch = characterOf('t_mid', 4.6), rpm = 900;
    const d = bakeCycle(SR, ch, rpm, true, lcg(2));
    const fire = Math.round(SR * 120 / rpm / ch.cyl);                    // samples between firings
    const ac = (lag: number) => { let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * d[(i + lag) % d.length]; return s; };
    expect(ac(fire)).toBeGreaterThan(ac(Math.round(fire / 2)));
    expect(ac(fire)).toBeGreaterThan(0.4 * ac(0));
  });

  it('is warm, not buzzy: little energy above 3 kHz', () => {
    const d = bakeCycle(SR, characterOf('t_big', 5.2), 1500, true, lcg(3));
    // energy of the first difference (a rough high-pass) against the signal's own energy
    let e = 0, hi = 0; for (let i = 1; i < d.length; i++) { e += d[i] * d[i]; hi += (d[i] - d[i - 1]) ** 2; }
    // a pure 3 kHz tone scores (2·sin(π·3000/SR))² ≈ 0.18; a warm engine sits far below
    expect(hi / e).toBeLessThan(0.02);
  });

  it('gives each machine its own engine', () => {
    expect(characterOf('t_rusty', 3.8).cyl).toBe(2);
    expect(characterOf('t_small', 4.0).cyl).toBe(4);
    expect(characterOf('t_huge', 6.6).cyl).toBe(6);
    expect(characterOf('t_huge', 6.6).idle).toBeLessThan(characterOf('t_small', 4.0).idle);
  });
});
