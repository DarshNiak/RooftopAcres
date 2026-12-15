import { describe, expect, it } from 'vitest';
import { createFarm } from '../src/sim/state';
import { makeBlob, metaOf, MemoryProvider, type SaveBlob } from '../src/save/store';
import { CloudPusher, dropFarmer, fetchByCode, newFarmers, PendingDrops, reconcile, removeFarm, type CloudStore } from '../src/save/cloudsync';
import { Cloud, CloudError, fromBase64, toBase64, type CloudMeta } from '../src/net/cloud';
import { FIREBASE_CONFIG } from '../src/net/firebase-config';

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));
function blobOf(farmId: string, owner: string, day: number, prev?: SaveBlob, by = owner, at = 1000 + day): SaveBlob {
  const s = createFarm({ farmId, name: 'F', owner });
  s.clock.day = day;
  return makeBlob(s, prev ?? { rev: 0 }, by, at);
}
const metaFor = (b: SaveBlob): CloudMeta => ({ farmId: b.farmId, name: b.meta.name, owner: b.meta.owner, members: [b.meta.owner, ...b.meta.members], day: b.meta.day, rev: b.rev, revBy: b.revBy, lineage: b.lineage, savedAt: b.wallClockSavedAt });

/** A cloud in a Map. */
class FakeCloud implements CloudStore {
  farms = new Map<string, SaveBlob>(); codes = new Map<string, string>(); puts = 0;
  constructor(public me: string) {}
  async myFarms() { return [...this.farms.values()].filter(b => b.meta.owner === this.me || b.meta.members.includes(this.me)).map(metaFor); }
  async getFarm(id: string) { const b = this.farms.get(id); return b ? copy(b) : null; }
  async putFarm(b: SaveBlob) { this.puts++; this.farms.set(b.farmId, copy(b)); }
  async farmOfCode(c: string) { return this.codes.get(c) ?? null; }
  async claimCode(c: string, id: string) { if (!this.codes.has(c)) this.codes.set(c, id); }
  fail = false;
  async deleteFarm(id: string, code?: string) { if (this.fail) throw new Error('offline'); this.farms.delete(id); if (code) this.codes.delete(code); }
  async joinFarm(id: string, code: string) {
    const b = this.farms.get(id);
    if (!b || b.state.netCode !== code) throw Object.assign(new Error('denied'), { status: 403 });
    if (!b.state.members.includes(this.me)) { b.state.members.push(this.me); b.meta.members.push(this.me); }
  }
}

describe('reconcile (device ↔ cloud)', () => {
  it('downloads a farm this phone has never seen', async () => {
    const cloud = new FakeCloud('vortex'), local = new MemoryProvider();
    const b = blobOf('a', 'yumpri', 3); b.state.members.push('vortex'); b.meta.members.push('vortex');
    cloud.farms.set('a', b);
    const r = await reconcile(local, cloud, 'vortex');
    expect(r.pulled).toEqual(['a']);
    expect((await local.load('a'))?.rev).toBe(b.rev);
  });
  it('takes a newer cloud copy and uploads a newer local one', async () => {
    const cloud = new FakeCloud('yumpri'), local = new MemoryProvider();
    const v1 = blobOf('a', 'yumpri', 1), v2 = blobOf('a', 'yumpri', 2, v1), v3 = blobOf('a', 'yumpri', 3, v2);
    await local.save('a', v1); cloud.farms.set('a', v2);
    expect((await reconcile(local, cloud, 'yumpri')).pulled).toEqual(['a']);
    expect((await local.load('a'))?.rev).toBe(v2.rev);
    await local.save('a', v3);
    expect((await reconcile(local, cloud, 'yumpri')).pushed).toEqual(['a']);
    expect(cloud.farms.get('a')?.rev).toBe(v3.rev);
  });
  it('keeps the further-along copy of a fork and backs up the other', async () => {
    const cloud = new FakeCloud('yumpri'), local = new MemoryProvider();
    const base = blobOf('a', 'yumpri', 1);
    const mine = blobOf('a', 'yumpri', 5, base, 'yumpri'), theirs = blobOf('a', 'yumpri', 9, base, 'vortex');
    await local.save('a', mine); cloud.farms.set('a', theirs);
    const r = await reconcile(local, cloud, 'yumpri');
    expect(r.kept).toEqual(['a']);
    expect((await local.load('a'))?.state.clock.day).toBe(9);
    expect((await local.backups('a')).find(b => b.slot === 'replaced')?.blob.state.clock.day).toBe(5);
    // and the other way round: ours is further along → the cloud copy is backed up locally, ours goes up
    const local2 = new MemoryProvider(); const cloud2 = new FakeCloud('yumpri');
    await local2.save('a', theirs); cloud2.farms.set('a', mine);
    await reconcile(local2, cloud2, 'yumpri');
    expect(cloud2.farms.get('a')?.state.clock.day).toBe(9);
    expect((await local2.backups('a')).find(b => b.slot === 'replaced')?.blob.state.clock.day).toBe(5);
  });
  it('uploads farms made before the cloud, but only the ones this farmer owns', async () => {
    const cloud = new FakeCloud('yumpri'), local = new MemoryProvider();
    await local.save('mine', blobOf('mine', 'yumpri', 2)); await local.save('theirs', blobOf('theirs', 'vortex', 2));
    const r = await reconcile(local, cloud, 'yumpri');
    expect(r.pushed).toEqual(['mine']);
  });
  it('opens a farm by its code on a phone without a copy — the code is the invitation', async () => {
    const cloud = new FakeCloud('vortex'), local = new MemoryProvider();
    const b = blobOf('a', 'yumpri', 4); b.state.netCode = 'ABCDE'; b.state.members.push('vortex');
    cloud.farms.set('a', b); cloud.codes.set('ABCDE', 'a');
    expect(await fetchByCode(local, cloud, 'ABCDE', 'vortex')).toBe('a');
    expect(await local.load('a')).not.toBeNull();
    expect(await fetchByCode(local, cloud, 'ZZZZZ', 'vortex')).toBeNull();
    // someone the owner never added joins with the code, with nobody else online
    const stranger = Object.assign(new FakeCloud('newbie'), { farms: cloud.farms, codes: cloud.codes }), l2 = new MemoryProvider();
    expect(await fetchByCode(l2, stranger, 'ABCDE', 'newbie')).toBe('a');
    expect((await l2.load('a'))!.state.members).toContain('newbie');
    // a cloud without joining (older clients): still only its farmers
    const old = Object.assign(new FakeCloud('other'), { farms: cloud.farms, codes: cloud.codes, joinFarm: undefined });
    expect(await fetchByCode(new MemoryProvider(), old, 'ABCDE', 'other')).toBeNull();
  });
});

describe('farmers who joined by code while nobody was online', () => {
  const kv = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
  it('the phone that runs the farm finds them; a removal that did not reach the cloud is retried, never re-added', async () => {
    let list = ['yumpri', 'vortex', 'newbie', 'kicked'], offline = true;
    const cloud = { members: async () => [...list], dropMember: async (_: string, u: string) => { if (offline) throw new Error('offline'); list = list.filter(x => x !== u); } };
    const drops = new PendingDrops(kv());
    const st = { farmId: 'a', owner: 'yumpri', members: ['vortex'] };
    expect(await dropFarmer(cloud, drops, 'a', 'kicked')).toBe(false);          // offline: kept for later
    expect(await newFarmers(cloud, drops, st, 'yumpri')).toEqual(['newbie']);   // not 'kicked'
    offline = false;
    expect(await newFarmers(cloud, drops, st, 'yumpri')).toEqual(['newbie']);
    expect(list).toEqual(['yumpri', 'vortex', 'newbie']);                       // the retry went through
    expect(drops.list('a')).toEqual([]);
    expect(await newFarmers({ ...cloud, members: async () => { throw new Error('x'); } }, drops, st, 'vortex')).toEqual([]);
  });
});

describe('CloudPusher', () => {
  it('uploads at most once per gap, always the newest, registers the code once', async () => {
    const cloud = new FakeCloud('yumpri'); let t = 100_000;
    const p = new CloudPusher(cloud, () => {}, 8000, () => t);
    const b1 = blobOf('a', 'yumpri', 1); b1.state.netCode = 'ABCDE';
    const b2 = blobOf('a', 'yumpri', 2, b1), b3 = blobOf('a', 'yumpri', 3, b2);
    p.push(b1); await p.flush();
    expect(cloud.puts).toBe(1); expect(cloud.codes.get('ABCDE')).toBe('a');
    t += 1000; p.push(b2); p.push(b3);          // too soon: held
    expect(cloud.puts).toBe(1);
    await p.flush();                             // leaving: sends the newest right away
    expect(cloud.puts).toBe(2); expect(cloud.farms.get('a')?.rev).toBe(b3.rev);
    await p.flush(); expect(cloud.puts).toBe(2); // nothing new
  });
  it('reports a failed upload once, and recovers', async () => {
    let fail = true; const seen: boolean[] = [];
    const cloud = { ...new FakeCloud('y'), putFarm: async () => { if (fail) throw new Error('offline'); }, claimCode: async () => {} } as unknown as CloudStore;
    const p = new CloudPusher(cloud, ok => seen.push(ok), 0);
    p.push(blobOf('a', 'y', 1)); await p.flush();
    p.push(blobOf('a', 'y', 2)); await p.flush();
    fail = false; p.push(blobOf('a', 'y', 3)); await p.flush();
    expect(seen).toEqual([false, true]);
  });
});

// A just-enough Firebase over fetch: checks the requests the Cloud client makes.
function fakeFirebase() {
  const docs = new Map<string, any>(); const log: string[] = [];
  const users = new Map<string, string>(), who = new Map<string, string>(); let tokenN = 0;
  const S2 = (v: string) => ({ stringValue: v });
  const f = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const u = new URL(url); const body = init.body && typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : null;
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
    log.push(`${init.method ?? 'GET'} ${u.pathname}`);
    if (u.pathname.endsWith('accounts:signInWithPassword') || u.pathname.endsWith('accounts:signUp')) {
      const { email, password } = body; const signUp = u.pathname.endsWith('signUp');
      if (!signUp && users.get(email) !== password) return json({ error: { message: 'INVALID_LOGIN_CREDENTIALS' } }, 400); // same answer for unknown name and wrong PIN
      if (signUp && users.has(email)) return json({ error: { message: 'EMAIL_EXISTS' } }, 400);
      if (signUp) users.set(email, password);
      const t = `id${++tokenN}`; who.set(t, email.split('@')[0]); who.set(`r:${email}`, email.split('@')[0]);
      return json({ idToken: t, refreshToken: `r:${email}`, expiresIn: '3600' });
    }
    if (u.pathname.endsWith('/token')) {
      const t = `id${++tokenN}`; who.set(t, who.get(decodeURIComponent(String(init.body).split('refresh_token=')[1])) ?? '?');
      return json({ id_token: t, refresh_token: decodeURIComponent(String(init.body).split('refresh_token=')[1]), expires_in: '3600' });
    }
    const auth = (init.headers as Record<string, string>)?.authorization;
    if (!auth) return json({ error: { message: 'no auth' } }, 403);
    const me = who.get(auth.slice(7)) ?? '?';
    const path = decodeURIComponent(u.pathname.split('/documents/')[1] ?? '');
    const membersOf = (d: any): string[] => (d?.fields?.members?.arrayValue?.values ?? []).map((v: any) => v.stringValue);
    if (u.pathname.endsWith(':commit')) {
      for (const w of body.writes) {
        const docPath = String(w.update?.name ?? w.transform?.document).split('/documents/')[1];
        const old = docs.get(docPath), next = { fields: { ...(old?.fields ?? {}) } } as any;
        if (w.currentDocument?.exists && !old) return json({ error: { message: 'not found' } }, 404);
        if (w.update) for (const k of w.updateMask.fieldPaths) next.fields[k] = w.update.fields[k];
        for (const t of [...(w.updateTransforms ?? []), ...(w.transform?.fieldTransforms ?? [])]) {
          const cur = membersOf(next).map(S2);
          if (t.appendMissingElements) next.fields[t.fieldPath] = { arrayValue: { values: [...cur, ...t.appendMissingElements.values.filter((v: any) => !cur.some(c => c.stringValue === v.stringValue))] } };
          if (t.removeAllFromArray) next.fields[t.fieldPath] = { arrayValue: { values: cur.filter(c => !t.removeAllFromArray.values.some((v: any) => v.stringValue === c.stringValue)) } };
        }
        // firestore.rules, farms/{id} update and create
        const was = membersOf(old), now = membersOf(next), owner = old?.fields.owner.stringValue;
        const ok = !old ? next.fields.owner.stringValue === me && now.includes(me)
          : was.includes(me) ? next.fields.owner.stringValue === owner && (me === owner || was.every(m => now.includes(m)))
          : !!old.fields.code?.stringValue && next.fields.joinCode?.stringValue === old.fields.code.stringValue
            && Object.keys({ ...old.fields, ...next.fields }).every(k => ['members', 'joinCode'].includes(k) || JSON.stringify(old.fields[k]) === JSON.stringify(next.fields[k]))
            && JSON.stringify(now) === JSON.stringify([...was, me]) && was.length < 16;
        if (!ok) return json({ error: { message: 'PERMISSION_DENIED' } }, 403);
        docs.set(docPath, next);
      }
      return json({ writeResults: [] });
    }
    if (path.startsWith('farms/') && (init.method ?? 'GET') === 'GET' && docs.has(path) && !membersOf(docs.get(path)).includes(me)) return json({ error: { message: 'PERMISSION_DENIED' } }, 403);
    if (u.pathname.endsWith(':runQuery')) {
      const who = body.structuredQuery.where.fieldFilter.value.stringValue;
      return json([...docs].filter(([k, d]) => k.startsWith('farms/') && d.fields.members.arrayValue.values.some((v: any) => v.stringValue === who)).map(([k, d]) => ({ document: { name: k, fields: d.fields } })));
    }
    if (init.method === 'PATCH') {
      if (u.searchParams.get('currentDocument.exists') === 'false' && docs.has(path)) return json({ error: { message: 'exists' } }, 409);
      docs.set(path, { fields: body.fields }); return json({ name: path, fields: body.fields });
    }
    // a collection list (admin page): pageSize, a mask of fields, two pages to test paging
    if (!path.includes('/')) {
      const mask = u.searchParams.getAll('mask.fieldPaths'), all = [...docs].filter(([k]) => k.startsWith(path + '/'));
      const start = Number(u.searchParams.get('pageToken') ?? 0), page = all.slice(start, start + 1);
      const pick = (fl: any) => mask.length ? Object.fromEntries(Object.entries(fl).filter(([k]) => mask.includes(k))) : fl;
      return json({ documents: page.map(([k, d]) => ({ name: 'projects/p/databases/(default)/documents/' + k, fields: pick(d.fields) })), nextPageToken: start + 1 < all.length ? String(start + 1) : undefined });
    }
    return docs.has(path) ? json({ name: path, ...docs.get(path) }) : json({ error: { message: 'not found' } }, 404);
  };
  return { f, docs, log, users };
}

describe('Cloud client (Firebase over REST)', () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
  it('creates the account the first time, signs in after, and rejects a wrong PIN', async () => {
    const fb = fakeFirebase();
    const a = new Cloud(FIREBASE_CONFIG, fb.f, mem());
    expect(await a.signIn('yumpri', '1234')).toBe('ok');
    expect([...fb.users.keys()]).toEqual(['yumpri@rooftop-acres.farm']);
    expect([...fb.users.values()][0]).not.toContain('1234');          // the PIN itself never goes out
    expect(await new Cloud(FIREBASE_CONFIG, fb.f, mem()).signIn('yumpri', '1234')).toBe('ok');
    expect(await new Cloud(FIREBASE_CONFIG, fb.f, mem()).signIn('yumpri', '9999')).toBe('wrong');
    expect(await new Cloud(FIREBASE_CONFIG, async () => { throw new Error('net'); }, mem()).signIn('x', '1234')).toBe('offline');
  });
  it('saves and loads a farm, lists the farmer\'s farms, and resolves a code', async () => {
    const fb = fakeFirebase(); const kv = mem();
    const c = new Cloud(FIREBASE_CONFIG, fb.f, kv);
    await c.signIn('yumpri', '1234');
    const b = blobOf('a', 'yumpri', 7); b.state.members.push('vortex'); b.meta.members.push('vortex');
    await c.putFarm(b);
    expect((await c.getFarm('a'))?.state.clock.day).toBe(7);
    expect((await c.myFarms()).map(m => [m.farmId, m.day, m.members])).toEqual([['a', 7, ['yumpri', 'vortex']]]);
    expect(await c.getFarm('nope')).toBeNull();
    await c.claimCode('ABCDE', 'a', 'yumpri');
    await c.claimCode('ABCDE', 'other', 'yumpri');                    // already taken: kept as it was
    expect(await c.farmOfCode('ABCDE')).toBe('a');
    // a new page load resumes the login from storage and refreshes the token
    const again = new Cloud(FIREBASE_CONFIG, fb.f, kv);
    expect(again.signedIn).toBe(true);
    expect((await again.getFarm('a'))?.rev).toBe(b.rev);
    expect(fb.log.some(l => l.endsWith('/token'))).toBe(true);
  });
  it('joins a farm by its code with nobody else online, and later saves keep the new farmer', async () => {
    const fb = fakeFirebase();
    const owner = new Cloud(FIREBASE_CONFIG, fb.f, mem()); await owner.signIn('yumpri', '1234');
    const b = blobOf('a', 'yumpri', 3); b.state.netCode = 'ABCDE'; b.state.members.push('vortex'); b.meta.members.push('vortex');
    await owner.putFarm(b); await owner.claimCode('ABCDE', 'a', 'yumpri');
    const newbie = new Cloud(FIREBASE_CONFIG, fb.f, mem()); await newbie.signIn('newbie', '1234');
    await expect(newbie.getFarm('a')).rejects.toMatchObject({ status: 403 });          // the farm itself stays private
    await expect(newbie.joinFarm('a', 'WRONG')).rejects.toMatchObject({ status: 403 }); // only with its code
    const local = new MemoryProvider();
    expect(await fetchByCode(local, newbie, 'ABCDE', 'newbie')).toBe('a');
    expect((await local.load('a'))!.state.members).toEqual(['vortex', 'newbie']);
    // the owner's phone never heard of newbie: its next save keeps them, and its next download adds them
    const b2 = blobOf('a', 'yumpri', 4, b); b2.state.netCode = 'ABCDE'; b2.state.members.push('vortex'); b2.meta.members.push('vortex');
    await owner.putFarm(b2);
    expect((await newbie.myFarms()).map(m => m.farmId)).toEqual(['a']);
    expect((await owner.getFarm('a'))!.state.members).toEqual(['vortex', 'newbie']);
    // a friend who is not the owner can save too (and may not take anyone off)
    const vortex = new Cloud(FIREBASE_CONFIG, fb.f, mem()); await vortex.signIn('vortex', '1234');
    await vortex.putFarm(blobOf('a', 'yumpri', 5, b2, 'vortex'));
    await expect(vortex.dropMember('a', 'newbie')).rejects.toMatchObject({ status: 403 });
    // the owner takes newbie off
    await owner.dropMember('a', 'newbie');
    expect(await newbie.myFarms()).toEqual([]);
    expect((await owner.getFarm('a'))!.meta.members).toEqual(['vortex']);
  });
  it('refuses a farm over the size limit and base64 round-trips', async () => {
    const fb = fakeFirebase(); const c = new Cloud(FIREBASE_CONFIG, fb.f, mem()); await c.signIn('yumpri', '1234');
    const b = blobOf('a', 'yumpri', 1);
    const rnd = new Uint8Array(700_000); for (let i = 0; i < rnd.length; i += 65536) crypto.getRandomValues(rnd.subarray(i, i + 65536));
    (b.state as any).junk = toBase64(rnd); // incompressible
    await expect(c.putFarm(b)).rejects.toBeInstanceOf(CloudError);
    const bytes = new Uint8Array(70_000).map((_, i) => (i * 31) & 255);
    expect([...fromBase64(toBase64(bytes))]).toEqual([...bytes]);
    expect(metaOf(blobOf('a', 'y', 1).state, 'y', 0).farmId).toBe('a');
  });
});

describe('admin page reads (v0.46)', () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
  it('records sign-ins, lists every farm (without its save) and farmer, and checks admins', async () => {
    const fb = fakeFirebase();
    const y = new Cloud(FIREBASE_CONFIG, fb.f, mem()); y.build = '9.9.9';
    await y.signIn('yumpri', '1234'); await y.seen(); await y.seen();
    const v = new Cloud(FIREBASE_CONFIG, fb.f, mem()); await v.signIn('vortex', '1111'); await v.seen();
    const b = blobOf('a', 'yumpri', 7); b.state.money = 4321; await y.putFarm(b);
    await v.putFarm(blobOf('b', 'vortex', 2));
    // an admin page login never creates an account
    expect(await new Cloud(FIREBASE_CONFIG, fb.f, mem()).signIn('nobody', '1234', false)).toBe('wrong');
    expect(fb.users.has('nobody@rooftop-acres.farm')).toBe(false);
    expect(await y.isAdmin()).toBe(false);
    fb.docs.set('admins/yumpri', { fields: {} });
    expect(await y.isAdmin()).toBe(true);
    const users = await y.allUsers();
    expect(users.map(u => [u.name, u.signIns, u.build]).sort()).toEqual([['vortex', 1, ''], ['yumpri', 2, '9.9.9']]);
    expect(users.find(u => u.name === 'yumpri')!.firstSeen).toBeGreaterThan(0);
    const farms = await y.allFarms();
    expect(farms.map(f => [f.farmId, f.owner, f.day, f.money]).sort()).toEqual([['a', 'yumpri', 7, 4321], ['b', 'vortex', 2, blobOf('b', 'vortex', 2).state.money]]);
    expect(farms[0].fields).toBeGreaterThan(0);
    expect(farms[0].machines).toBeGreaterThan(0);
    expect(fb.log.filter(l => l.endsWith('/documents/farms')).length).toBe(2);   // two pages
    const d = await y.farmData('a');
    expect(d!.blob.state.money).toBe(4321);
    expect(d!.bytes).toBeGreaterThan(1000);
  });
});

describe('deleting a farm', () => {
  it('the owner deletes it online and here, so it does not come back', async () => {
    const cloud = new FakeCloud('yumpri'), local = new MemoryProvider();
    const b = blobOf('a', 'yumpri', 3); b.state.netCode = 'ABCDE';
    await local.save('a', b); cloud.farms.set('a', b); cloud.codes.set('ABCDE', 'a');
    const r = await removeFarm(local, cloud, 'a', 'yumpri');
    expect(r).toEqual({ ok: true, online: true });
    expect(cloud.farms.has('a')).toBe(false); expect(cloud.codes.has('ABCDE')).toBe(false);
    expect(await local.load('a')).toBeNull();
    await reconcile(local, cloud, 'yumpri');
    expect(await local.load('a')).toBeNull();
  });
  it('nothing is deleted when the cloud cannot be reached', async () => {
    const cloud = new FakeCloud('yumpri'), local = new MemoryProvider();
    const b = blobOf('a', 'yumpri', 3); await local.save('a', b); cloud.farms.set('a', b); cloud.fail = true;
    const r = await removeFarm(local, cloud, 'a', 'yumpri');
    expect(r.ok).toBe(false);
    expect(await local.load('a')).not.toBeNull(); expect(cloud.farms.has('a')).toBe(true);
  });
  it('a friend only removes their own copy; the owner keeps the farm online', async () => {
    const cloud = new FakeCloud('vortex'), local = new MemoryProvider();
    const b = blobOf('a', 'yumpri', 3); b.state.members.push('vortex'); b.meta.members.push('vortex');
    await local.save('a', b); cloud.farms.set('a', b);
    const r = await removeFarm(local, cloud, 'a', 'vortex');
    expect(r).toEqual({ ok: true, online: false });
    expect(cloud.farms.has('a')).toBe(true); expect(await local.load('a')).toBeNull();
  });
  it('works without any cloud', async () => {
    const local = new MemoryProvider(); await local.save('a', blobOf('a', 'yumpri', 1));
    expect((await removeFarm(local, null, 'a', 'yumpri')).ok).toBe(true);
  });
});
