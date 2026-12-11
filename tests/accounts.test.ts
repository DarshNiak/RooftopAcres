import { describe, expect, it } from 'vitest';
import { Accounts, colourFor, userId, type KV } from '../src/account/profiles';
import { apply } from '../src/sim/commands';
import { createFarm } from '../src/sim/state';
import { step } from '../src/sim/tick';
import { canAccess, makeBlob } from '../src/save/store';

const memKV = (): KV => { const m = new Map<string, string>(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: k => void m.delete(k) }; };

describe('local accounts', () => {
  it('signs up, logs out, and logs back in only with the right PIN', async () => {
    const a = new Accounts(memKV());
    expect(a.session()).toBeNull();
    expect(await a.login('Yumpri', '1234', true)).toEqual({ ok: true, created: true });
    expect(a.session()).toEqual({ profileId: 'yumpri', lastFarmId: null });
    a.logout();
    expect(a.session()).toBeNull();
    expect(await a.login('YUMPRI', '9999', true)).toEqual({ ok: false, error: 'Wrong PIN for this username' });
    expect(await a.login('yumpri', '1234', true)).toEqual({ ok: true, created: false });
    expect(a.get('yumpri')!.name).toBe('Yumpri');
    expect(a.get('yumpri')!.pinHash).not.toContain('1234');
  });
  it('rejects bad usernames and PINs', async () => {
    const a = new Accounts(memKV());
    expect((await a.login('ab', '1234', true)).ok).toBe(false);
    expect((await a.login('has space', '1234', true)).ok).toBe(false);
    expect((await a.login('Vortex', '12a4', true)).ok).toBe(false);
    expect((await a.login('Vortex', '12345', true)).ok).toBe(false);
  });
  it('remembers the last career per session', async () => {
    const a = new Accounts(memKV());
    await a.login('Hsay', '0000', true);
    a.setLastFarm('farm1');
    expect(a.session()!.lastFarmId).toBe('farm1');
  });
  it('usernames are case-insensitive and get a stable colour', () => {
    expect(userId('  EliteRush ')).toBe('eliterush');
    expect(colourFor('eliterush')).toBe(colourFor('eliterush'));
  });
});

describe('careers & members', () => {
  it('only the owner can add / remove farmers, by exact username', () => {
    const s = createFarm({ farmId: 'f', name: 'Farm', owner: 'yumpri' });
    expect(apply(s, { type: 'addMember', by: 'vortex', user: 'vortex' })).toBe('Only the owner can add farmers');
    expect(apply(s, { type: 'addMember', by: 'yumpri', user: 'Vortex' })).toBeNull();
    expect(s.members).toEqual(['vortex']);
    expect(apply(s, { type: 'addMember', by: 'yumpri', user: 'vortex' })).toMatch(/already/);
    expect(apply(s, { type: 'addMember', by: 'yumpri', user: 'yumpri' })).toMatch(/already/);
    expect(apply(s, { type: 'addMember', by: 'yumpri', user: 'no way' })).toMatch(/Username/);
    expect(apply(s, { type: 'removeMember', by: 'vortex', user: 'vortex' })).toMatch(/Only the owner/);
    expect(apply(s, { type: 'removeMember', by: 'yumpri', user: 'vortex' })).toBeNull();
    expect(s.members).toEqual([]);
  });
  it('commands run inside step and access follows membership', () => {
    const s = createFarm({ farmId: 'f', name: 'Farm', owner: 'yumpri' });
    expect(step(s, [{ type: 'addMember', by: 'yumpri', user: 'hsay' }])).toEqual([null]);
    expect(canAccess(s, 'yumpri')).toBe(true);
    expect(canAccess(s, 'hsay')).toBe(true);
    expect(canAccess(s, 'stranger')).toBe(false);
  });
  it('a save blob is a deep copy with meta for the careers list', () => {
    const s = createFarm({ farmId: 'f', name: 'Farm', owner: 'yumpri' });
    const b = makeBlob(s, { rev: 4 }, 'yumpri', 1000);
    s.money = 1;
    expect(b.rev).toBe(5);
    expect(b.lineage).toEqual([[5, 'yumpri']]);
    expect(b.state.money).toBe(6000);
    expect(b.meta).toMatchObject({ farmId: 'f', name: 'Farm', owner: 'yumpri', members: [], day: 1, money: 6000, level: 1, savedBy: 'yumpri' });
    expect(JSON.parse(JSON.stringify(b.state))).toEqual(b.state);
  });
});
