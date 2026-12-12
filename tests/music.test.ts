import { beforeAll, describe, expect, it } from 'vitest';
import type { Weather } from '../src/sim/weather';

// the audio core listens on the page for the first tap; a bare stand-in is enough here
const g = globalThis as unknown as { document?: unknown; localStorage?: unknown };
g.document ??= { addEventListener() {}, body: { classList: { toggle() {} } }, hidden: false };
g.localStorage ??= { getItem: () => null, setItem() {} };
let musicMix: typeof import('../src/audio/music').musicMix, setMusicContext: typeof import('../src/audio/music').setMusicContext;
beforeAll(async () => ({ musicMix, setMusicContext } = await import('../src/audio/music')));

const ctx = (o: Partial<{ season: number; minute: number; weather: Weather; working: boolean; driving: boolean; friends: number }> = {}) =>
  setMusicContext({ season: 0, minute: 720, weather: 'sunny', working: false, driving: false, friends: 1, ...o });

describe('music mixer (M14 step 2)', () => {
  it('a quiet sunny day: pad, bass and plucks; no beat, no rain piano, no bells', () => {
    ctx();
    const m = musicMix();
    expect(m.pad).toBe(1); expect(m.pluck).toBeGreaterThan(0.5); expect(m.bass).toBe(1);
    expect(m.perc).toBe(0); expect(m.keys).toBe(0); expect(m.bell).toBe(0); expect(m.counter).toBe(0);
  });
  it('working and driving bring in the beat and the melody', () => {
    ctx({ working: true }); expect(musicMix().perc).toBeGreaterThan(0.4); expect(musicMix().lead).toBe(1);
    ctx({ driving: true }); expect(musicMix().perc).toBeGreaterThan(musicMix().lead * 0.5);
  });
  it('rain swaps the plucks for the electric piano', () => {
    ctx({ weather: 'rain' });
    expect(musicMix().keys).toBe(1); expect(musicMix().pluck).toBeLessThan(0.3);
  });
  it('night is sparse: no beat or plucks, a hint of bass', () => {
    ctx({ minute: 60, working: true });
    const m = musicMix();
    expect(m.perc).toBe(0); expect(m.pluck).toBe(0); expect(m.bass).toBeLessThan(0.3);
  });
  it('winter rings the bells; friends online add the counter-melody', () => {
    ctx({ season: 3 }); expect(musicMix().bell).toBeGreaterThan(0.5);
    ctx({ friends: 3 }); expect(musicMix().counter).toBeGreaterThan(0.5);
  });
});
