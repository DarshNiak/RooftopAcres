import { afterEach, describe, expect, it, vi } from 'vitest';
import { micTrouble, radioSdp, Voice, VOICE_BPS, VOICE_PTIME } from '../src/net/voice';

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

describe('walkie-talkie quality', () => {
  const chrome = [
    'v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'm=audio 9 UDP/TLS/RTP/SAVPF 111 63 9', 'c=IN IP4 0.0.0.0',
    'a=rtpmap:111 opus/48000/2', 'a=rtcp-fb:111 transport-cc', 'a=fmtp:111 minptime=10;useinbandfec=1', 'a=rtpmap:63 red/48000/2', 'a=rtpmap:9 G722/8000', '',
  ].join('\r\n');
  it('asks for narrowband Opus at a low rate, in long packets, with pauses left out', () => {
    const out = radioSdp(chrome);
    const fmtp = /a=fmtp:111 (.*)\r\n/.exec(out)![1];
    const p = Object.fromEntries(fmtp.split(';').map(kv => kv.split('=')));
    expect(p).toMatchObject({ minptime: '10', useinbandfec: '1', maxaveragebitrate: String(VOICE_BPS), maxplaybackrate: '8000', stereo: '0', usedtx: '1' });
    expect(out).toContain(`a=ptime:${VOICE_PTIME}\r\na=maxptime:${VOICE_PTIME}\r\n`);
    // the rest is untouched, and doing it twice changes nothing more
    expect(out).toContain('a=rtpmap:9 G722/8000');
    expect(radioSdp(out)).toBe(out);
  });
  it('adds the settings line when the description had none, and leaves non-Opus descriptions alone', () => {
    const bare = chrome.replace('a=fmtp:111 minptime=10;useinbandfec=1\r\n', '');
    expect(radioSdp(bare)).toMatch(/a=rtpmap:111 opus\/48000\/2\r\na=fmtp:111 .*maxaveragebitrate=12000.*\r\na=ptime:60/);
    const g722 = 'v=0\r\nm=audio 9 RTP/AVP 9\r\na=rtpmap:9 G722/8000\r\n';
    expect(radioSdp(g722)).toBe(g722);
  });
});
