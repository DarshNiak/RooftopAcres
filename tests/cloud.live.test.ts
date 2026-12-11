// A real round trip against the Firebase project. Skipped unless LIVE_FIREBASE=1:
//   LIVE_FIREBASE=1 npx vitest run tests/cloud.live.test.ts
// The Firestore part needs `firestore.rules` published; test farms are named zz-test-* (rules forbid deleting them).
import { describe, expect, it } from 'vitest';
import { Cloud } from '../src/net/cloud';
import { FIREBASE_CONFIG } from '../src/net/firebase-config';
import { createFarm } from '../src/sim/state';
import { makeBlob } from '../src/save/store';

const kv = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
describe.skipIf(!process.env.LIVE_FIREBASE)('live Firebase', () => {
  const tag = Math.random().toString(36).slice(2, 8);
  const owner = `zz_a${tag}`, friend = `zz_b${tag}`, stranger = `zz_c${tag}`;
  it('accounts, farm save/load, code lookup, and who may read what', async () => {
    const a = new Cloud(FIREBASE_CONFIG, undefined, kv()), b = new Cloud(FIREBASE_CONFIG, undefined, kv()), c = new Cloud(FIREBASE_CONFIG, undefined, kv());
    try {
      expect(await a.signIn(owner, '1234')).toBe('ok');
      expect(await new Cloud(FIREBASE_CONFIG, undefined, kv()).signIn(owner, '4321')).toBe('wrong');
      expect(await b.signIn(friend, '1234')).toBe('ok');
      expect(await c.signIn(stranger, '1234')).toBe('ok');
      const s = createFarm({ farmId: `zz-test-${tag}`, name: 'Live test', owner });
      s.members.push(friend); s.netCode = 'ZZ' + tag.slice(0, 3).toUpperCase().replace(/[01OI]/g, 'X');
      const blob = makeBlob(s, { rev: 0 }, owner, Date.now());
      await a.putFarm(blob);
      expect((await a.getFarm(s.farmId))?.rev).toBe(blob.rev);
      expect((await b.getFarm(s.farmId))?.farmId).toBe(s.farmId);          // a farmer reads it
      expect((await b.myFarms()).map(m => m.farmId)).toContain(s.farmId);
      await expect(c.getFarm(s.farmId)).rejects.toThrow();                  // a stranger can't
      expect((await c.myFarms()).map(m => m.farmId)).not.toContain(s.farmId);
      await a.claimCode(s.netCode, s.farmId, owner);
      expect(await b.farmOfCode(s.netCode)).toBe(s.farmId);
      await expect(c.putFarm({ ...blob, rev: 99 })).rejects.toThrow();      // a stranger can't overwrite
    } finally { for (const x of [a, b, c]) await x.deleteAccount().catch(() => {}); }
  }, 60_000);
});
