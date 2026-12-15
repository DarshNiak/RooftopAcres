import { afterEach, describe, expect, it, vi } from 'vitest';
import { micTrouble, Voice } from '../src/net/voice';

const err = (name: string, message = '') => Object.assign(new Error(message), { name });
const track = () => ({ enabled: false, stop: vi.fn() });
function withMic(answers: (() => unknown)[]) {
  const calls: unknown[] = [];
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('navigator', { audioSession: { type: 'playback' }, mediaDevices: { getUserMedia: vi.fn(async (c: { audio: unknown }) => { calls.push(c.audio); const a = answers.shift()!; return a(); }) } });
  return calls;
}
const stream = () => { const t = track(); return { getAudioTracks: () => [t], getTracks: () => [t] }; };

afterEach(() => { vi.unstubAllGlobals(); });

describe('walkie-talkie mic', () => {
  it('a phone that refuses the fancy settings, then is busy: asks simply, then with the game’s sound paused for a moment', async () => {
    const calls = withMic([() => { throw err('OverconstrainedError'); }, () => { throw err('NotReadableError'); }, () => stream()]);
    const quiet = vi.fn(async () => resumed), resumed = vi.fn();
    const v = new Voice('yumpri', { stream: () => {}, talk: () => {}, quiet });
    expect(await v.press()).toBe(true);
    expect(calls).toHaveLength(3);
    expect(calls[1]).toBe(true);
    expect(quiet).toHaveBeenCalledOnce();
    expect(resumed).toHaveBeenCalledOnce();
    expect(v.talking).toBe(true);
    v.close();
  });
  it('iPhone: the audio session can record while the mic is open, and plays as media again after', async () => {
    let typeAtAsk = '';
    withMic([() => { typeAtAsk = (navigator as any).audioSession.type; return stream(); }]);
    const v = new Voice('yumpri', { stream: () => {}, talk: () => {} });
    expect(await v.press()).toBe(true);
    expect(typeAtAsk).toBe('play-and-record');
    v.release();
    expect((navigator as any).audioSession.type).toBe('play-and-record');   // still open for the next press
    v.sleep();
    expect((navigator as any).audioSession.type).toBe('playback');
  });
  it('a blocked mic is not asked again and again, and the farmer is told how to allow it', async () => {
    const calls = withMic([() => { throw err('NotAllowedError'); }]);
    const v = new Voice('yumpri', { stream: () => {}, talk: () => {} });
    expect(await v.press()).toBe(false);
    expect(calls).toHaveLength(1);
    expect(v.talking).toBe(false);
    expect(v.micError).toMatch(/blocked/);
    expect((navigator as any).audioSession.type).toBe('playback');
  });
  it('says what actually went wrong', () => {
    expect(micTrouble(err('NotFoundError'))).toBe('No microphone found');
    expect(micTrouble(err('NotReadableError'))).toMatch(/busy/);
    expect(micTrouble(err('InvalidStateError', 'Not active'))).toBe('The microphone didn’t start (InvalidStateError: Not active)');
  });
});
