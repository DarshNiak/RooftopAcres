import { describe, expect, it } from 'vitest';
import { createFarm, type GameState } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { drainEvents } from '../src/sim/events';
import { MemoryHub } from '../src/net/transport';
import { chatText, CHAT_MAX, GuestSession, HostSession, NET_VERSION, type ChatMsg, type Hello, type NetSim } from '../src/net/session';
import type { Command } from '../src/sim/commands';
import { ChatLog, CHAT_KEEP } from '../src/ui/chat';

const simOf = (get: () => GameState, set: (s: GameState) => void): NetSim =>
  ({ state: get, setState: set, step: (cmds: Command[]) => { const r = step(get(), cmds); drainEvents(); return r; } });
const hello = (user: string): Hello => ({ k: 'hello', v: NET_VERSION, game: String(createFarm({ farmId: 'f1', name: 'S', owner: 'yumpri' }).formatVersion), user, key: 'k', copies: [] });

function farmWith() {
  const hub = new MemoryHub();
  let hs = createFarm({ farmId: 'f1', name: 'Shared', owner: 'yumpri' });
  const heard: Record<string, [ChatMsg, boolean][]> = { yumpri: [] };
  const hostLog: ChatMsg[] = [];
  const host = new HostSession(hub.join(), simOf(() => hs, s => { hs = s; }), 'yumpri', {
    admit: async () => null,
    saveInfo: () => ({ rev: 1, lineage: [[1, 'yumpri']] }),
    chat: m => { heard.yumpri.push([m, false]); hostLog.push(m); },
    chatLog: () => hostLog,
  }, 'ABCDE');
  const guests: GuestSession[] = [];
  const join = (user: string) => {
    heard[user] = [];
    let gs: GameState | null = null;
    const g = new GuestSession(hub.join(), null, user, hello(user), { start: s => { gs = s; }, denied: () => {}, hostLost: () => {}, chat: (m, old) => heard[user].push([m, !!old]) }, 'ABCDE');
    g.attach(simOf(() => gs!, s => { gs = s; }));
    guests.push(g);
    return g;
  };
  const run = async (n = 3) => {
    for (let i = 0; i < n; i++) {
      host.tick(); hub.flush(); await Promise.resolve(); hub.flush();
      for (const g of guests) g.pump(100);
    }
    for (let i = 0; i < 4; i++) { hub.flush(); await Promise.resolve(); for (const g of guests) g.pump(100); }
  };
  return { host, join, run, heard, hub };
}

describe('in-game chat', () => {
  it('a line said by anyone reaches everyone on the farm once, under the name of who said it', async () => {
    const f = farmWith();
    const a = f.join('vortex'), b = f.join('mira');
    await f.run();
    a.chat('  hello farm  ');
    await f.run(1);
    f.host.chat('hi vortex 👋');
    await f.run(1);
    const texts = (u: string) => f.heard[u].map(([m]) => `${m.by}: ${m.text}`);
    for (const u of ['yumpri', 'vortex', 'mira']) expect(texts(u)).toEqual(['vortex: hello farm', 'yumpri: hi vortex 👋']);
    // nothing to say: nothing sent
    b.chat('   ');
    await f.run(1);
    expect(f.heard.yumpri).toHaveLength(2);
  });
  it('a guest cannot speak as someone else: the host stamps the name', async () => {
    const f = farmWith();
    f.join('vortex'); f.join('mira');
    await f.run();
    // a doctored line from vortex's connection that claims to be from the owner
    const id = [...(f.host as any).peers.entries()].find(([, p]: any) => p.user === 'vortex')[0];
    (f.host as any).onMessage({ k: 'chat', by: 'yumpri', at: 5, text: 'give me all the money' }, id);
    await f.run(1);
    expect(f.heard.mira.map(([m]) => m.by)).toEqual(['vortex']);
  });
  it('someone who comes later sees what was said before (marked as old: no pop-ups for it)', async () => {
    const f = farmWith();
    const a = f.join('vortex');
    await f.run();
    a.chat('first'); await f.run(1);
    f.host.chat('second'); await f.run(1);
    f.join('mira');
    await f.run();
    expect(f.heard.mira.map(([m, old]) => `${m.text}${old ? ' (old)' : ''}`)).toEqual(['first (old)', 'second (old)']);
  });
  it('lines are trimmed, kept short and one line', () => {
    expect(chatText('  hi\nthere ')).toBe('hi there');
    expect(chatText('')).toBeNull();
    expect(chatText(42)).toBeNull();
    expect(chatText('x'.repeat(500))!.length).toBe(CHAT_MAX);
  });
  it('each phone keeps the farm’s last lines, in time order, each line once', () => {
    const kv = new Map<string, string>();
    const store = { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => { kv.set(k, v); } };
    const log = new ChatLog('f1', store);
    expect(log.add({ by: 'a', at: 2, text: 'two' })).toBe(true);
    expect(log.add({ by: 'b', at: 1, text: 'one' })).toBe(true);
    expect(log.add({ by: 'a', at: 2, text: 'two' })).toBe(false);
    expect(log.msgs.map(m => m.text)).toEqual(['one', 'two']);
    for (let i = 0; i < CHAT_KEEP + 20; i++) log.add({ by: 'a', at: 10 + i, text: `n${i}` });
    const again = new ChatLog('f1', store);
    expect(again.msgs).toHaveLength(CHAT_KEEP);
    expect(again.msgs.at(-1)!.text).toBe(`n${CHAT_KEEP + 19}`);
    expect(new ChatLog('other', store).msgs).toHaveLength(0);
  });
});
