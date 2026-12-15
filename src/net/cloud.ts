// The farm in the cloud (M8.5): a tiny Firebase client over plain REST (no SDK, so the page stays small).
//  · Auth: a farmer's username + PIN become an Email/Password account "<username>@rooftop-acres.farm".
//  · Firestore: one document per farm (farms/<id>) holds the whole save, gzipped; codes/<CODE> → farm id.
// Live play stays peer-to-peer; this only keeps the latest copy so anybody can open the farm any time.
import { FIREBASE_CONFIG } from './firebase-config';
import { hashPin } from '../account/profiles';
import { decodeFarm, encodeFarm } from '../save/session';
import type { SaveBlob } from '../save/store';
import { MACHINES } from '../data/machines';

export const EMAIL_DOMAIN = 'rooftop-acres.farm';
const KEY = 'ra.cloud';
/** Firestore documents max out at 1 MiB; leave room for the other fields. */
export const MAX_DATA = 900_000;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
export type SignIn = 'ok' | 'wrong' | 'offline';

/** A farmer as the admin page sees them (users/<name>, written at each online sign-in). */
export interface CloudUser { name: string; firstSeen: number; lastSeen: number; build: string; signIns: number }
/** A farm as the admin page lists it: the meta plus a few numbers saved beside the save. */
export interface AdminFarm extends CloudMeta { money?: number; fields?: number; machines?: number; build?: string; code?: string }

/** What the cloud knows about a farm without downloading the save. */
export interface CloudMeta { farmId: string; name: string; owner: string; members: string[]; day: number; rev: number; revBy: string; lineage: [number, string][]; savedAt: number }

export class CloudError extends Error { constructor(msg: string, readonly status = 0) { super(msg); } }

// ---- Firestore value helpers
type FsVal = { stringValue?: string; integerValue?: string; doubleValue?: number; arrayValue?: { values?: FsVal[] } };
const S = (v: string): FsVal => ({ stringValue: v });
const N = (v: number): FsVal => ({ integerValue: String(Math.round(v)) });
const A = (v: string[]): FsVal => ({ arrayValue: { values: v.map(S) } });
const str = (v?: FsVal) => v?.stringValue ?? '';
const num = (v?: FsVal) => Number(v?.integerValue ?? v?.doubleValue ?? 0);
const arr = (v?: FsVal) => (v?.arrayValue?.values ?? []).map(str);

export function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(t: string): Uint8Array {
  const s = atob(t), b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}

export class Cloud {
  user: string | null = null;
  private refresh = ''; private idToken = ''; private expires = 0;
  private base: string;
  constructor(private cfg = FIREBASE_CONFIG, private f: Fetch = (u, i) => fetch(u, i), private kv: KV | null = typeof localStorage !== 'undefined' ? localStorage : null, private now = () => Date.now()) {
    this.base = `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents`;
    try {
      const r = JSON.parse(this.kv?.getItem(KEY) ?? 'null');
      if (r?.user && r?.refresh) { this.user = r.user; this.refresh = r.refresh; }
    } catch { /* not signed in */ }
  }
  /** Signed in (a saved login that may need a token refresh). */
  get signedIn() { return !!this.user; }
  signOut() { this.user = null; this.refresh = ''; this.idToken = ''; this.expires = 0; this.kv?.removeItem(KEY); }

  private async post(url: string, body: unknown): Promise<{ ok: boolean; status: number; json: any }> {
    const r = await this.f(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { ok: r.ok, status: r.status, json: await r.json().catch(() => ({})) };
  }
  private take(j: any, user: string) {
    this.user = user; this.idToken = j.idToken; this.refresh = j.refreshToken;
    this.expires = this.now() + (Number(j.expiresIn) || 3600) * 1000 - 60_000;
    this.kv?.setItem(KEY, JSON.stringify({ user, refresh: this.refresh }));
  }

  /** The Firebase password for a farmer: derived from the PIN, so the PIN itself never leaves the phone. */
  static async password(id: string, pin: string): Promise<string> { return (await hashPin(id, pin)).slice(0, 40); }

  /** Sign in; the first time a username is seen online, this creates its account (unless `create` is false). */
  async signIn(id: string, pin: string, create = true): Promise<SignIn> {
    const email = `${id}@${EMAIL_DOMAIN}`, password = await Cloud.password(id, pin);
    const k = `?key=${this.cfg.apiKey}`, u = 'https://identitytoolkit.googleapis.com/v1/accounts:';
    try {
      let r = await this.post(`${u}signInWithPassword${k}`, { email, password, returnSecureToken: true });
      // Firebase answers an unknown name and a wrong PIN alike, so try to create the account: "exists" means a wrong PIN
      if (create && !r.ok && /EMAIL_NOT_FOUND|INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD/.test(r.json?.error?.message ?? '')) r = await this.post(`${u}signUp${k}`, { email, password, returnSecureToken: true });
      if (r.ok) { this.take(r.json, id); return 'ok'; }
      const m = r.json?.error?.message ?? '';
      return /INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS|EMAIL_EXISTS|TOO_MANY_ATTEMPTS/.test(m) ? 'wrong' : 'offline';
    } catch { return 'offline'; }
  }

  private async token(): Promise<string> {
    if (!this.user) throw new CloudError('Not signed in online');
    if (this.idToken && this.now() < this.expires) return this.idToken;
    const r = await this.f(`https://securetoken.googleapis.com/v1/token?key=${this.cfg.apiKey}`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(this.refresh)}`,
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) { if (r.status === 400) this.signOut(); throw new CloudError('Could not refresh the online login', r.status); }
    this.take({ idToken: j.id_token, refreshToken: j.refresh_token, expiresIn: j.expires_in }, this.user);
    return this.idToken;
  }
  private async api(path: string, init: { method?: string; body?: unknown } = {}): Promise<any | null> {
    const t = await this.token();
    const r = await this.f(path.startsWith('http') ? path : `${this.base}/${path}`, {
      method: init.method ?? 'GET', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    if (r.status === 404) return null;
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new CloudError(j?.error?.message ?? `Online save failed (${r.status})`, r.status);
    return j;
  }

  private metaFrom(d: any): CloudMeta {
    const f = d.fields ?? {};
    let lineage: [number, string][] = [];
    try { lineage = JSON.parse(str(f.lineage)); } catch { /* none */ }
    return { farmId: str(f.farmId), name: str(f.name), owner: str(f.owner), members: arr(f.members), day: num(f.day), rev: num(f.rev), revBy: str(f.revBy), lineage, savedAt: num(f.savedAt) };
  }

  /** Save the farm online (creates it the first time). The farmers list is only ever added to here
   *  (a friend who joined by code since this phone last looked stays on it); the owner takes a farmer
   *  off with dropMember. */
  async putFarm(blob: SaveBlob): Promise<void> {
    const data = toBase64(await encodeFarm(blob));
    if (data.length > MAX_DATA) throw new CloudError('This farm is too big to keep online yet');
    const m = blob.meta, st = blob.state;
    const members = [...new Set([m.owner, ...m.members])];
    const fields: Record<string, FsVal> = {
      farmId: S(blob.farmId), name: S(m.name), owner: S(m.owner), day: N(m.day), rev: N(blob.rev), revBy: S(blob.revBy),
      lineage: S(JSON.stringify(blob.lineage)), savedAt: N(blob.wallClockSavedAt), data: S(data),
      // a few numbers for the admin page, so it can list farms without downloading every save
      money: N(st.money ?? 0), fields: N((st.fields ?? []).filter(f => f.owned).length),
      machines: N((st.vehicles ?? []).filter(v => !MACHINES[v.model]?.npc).length), build: S(this.build), code: S(st.netCode ?? ''),
    };
    await this.commit({ update: { name: this.doc(`farms/${blob.farmId}`), fields }, updateMask: { fieldPaths: Object.keys(fields) },
      updateTransforms: [{ fieldPath: 'members', appendMissingElements: { values: members.map(S) } }] });
  }
  /** Join a farm by its code, with nobody else online: put this farmer on its list (the rules check the code). */
  async joinFarm(farmId: string, code: string): Promise<void> {
    if (!this.user) throw new CloudError('Not signed in online');
    await this.commit({ update: { name: this.doc(`farms/${farmId}`), fields: { joinCode: S(code) } }, updateMask: { fieldPaths: ['joinCode'] },
      updateTransforms: [{ fieldPath: 'members', appendMissingElements: { values: [S(this.user)] } }], currentDocument: { exists: true } });
  }
  /** The owner took a farmer off the farm: take them off the online list too. */
  async dropMember(farmId: string, user: string): Promise<void> {
    await this.commit({ transform: { document: this.doc(`farms/${farmId}`), fieldTransforms: [{ fieldPath: 'members', removeAllFromArray: { values: [S(user)] } }] } });
  }
  /** Just the farm's online farmers list (null if there is no such farm). */
  async members(farmId: string): Promise<string[] | null> {
    const d = await this.api(`farms/${farmId}?mask.fieldPaths=members`);
    return d ? arr(d.fields?.members) : null;
  }
  private doc(path: string) { return `${this.base.split('/v1/')[1]}/${path}`; }
  private commit(write: unknown) { return this.api(`${this.base}:commit`, { method: 'POST', body: { writes: [write] } }); }
  /** This game's version, saved beside the farm and on the farmer's sign-in record. */
  build = '';
  /** Note this farmer's sign-in (users/<name>: first / last seen, build, how many sign-ins). Never throws. */
  async seen(): Promise<void> {
    if (!this.user) return;
    const now = N(this.now()), path = `users/${this.user}`;
    try {
      const d = await this.api(path);
      const n = d ? num(d.fields?.signIns) + 1 : 1;
      const first = d ? d.fields?.firstSeen ?? now : now;
      await this.api(path, { method: 'PATCH', body: { fields: { name: S(this.user), firstSeen: first, lastSeen: now, build: S(this.build), signIns: N(n) } } });
    } catch { /* only for the admin page */ }
  }

  // ---- the admin page (admin.html): every farm and farmer; the rules let only names in admins/ read them
  /** Is the signed-in farmer an admin (has a document in admins/)? */
  async isAdmin(): Promise<boolean> {
    if (!this.user) return false;
    try { return !!(await this.api(`admins/${this.user}`)); } catch { return false; }
  }
  private async listAll(collection: string, fields?: string[]): Promise<any[]> {
    const out: any[] = [];
    let page = '';
    for (let k = 0; k < 50; k++) {
      const mask = fields ? fields.map(f => `&mask.fieldPaths=${f}`).join('') : '';
      const j = await this.api(`${collection}?pageSize=300${mask}${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`);
      out.push(...(j?.documents ?? []));
      page = j?.nextPageToken ?? '';
      if (!page) break;
    }
    return out;
  }
  async allUsers(): Promise<CloudUser[]> {
    return (await this.listAll('users')).map(d => {
      const f = d.fields ?? {};
      return { name: str(f.name) || String(d.name).split('/').pop()!, firstSeen: num(f.firstSeen), lastSeen: num(f.lastSeen), build: str(f.build), signIns: num(f.signIns) };
    });
  }
  /** Every farm, without its save. */
  async allFarms(): Promise<AdminFarm[]> {
    const meta = ['farmId', 'name', 'owner', 'members', 'day', 'rev', 'revBy', 'lineage', 'savedAt', 'money', 'fields', 'machines', 'build', 'code'];
    return (await this.listAll('farms', meta)).map(d => {
      const f = d.fields ?? {}, has = (k: string) => f[k] !== undefined;
      return { ...this.metaFrom(d), money: has('money') ? num(f.money) : undefined, fields: has('fields') ? num(f.fields) : undefined,
        machines: has('machines') ? num(f.machines) : undefined, build: str(f.build) || undefined, code: str(f.code) || undefined };
    });
  }

  /** Delete this farmer's online login (used by the live test to clean up after itself). */
  async deleteAccount(): Promise<void> {
    const t = await this.token();
    await this.post(`https://identitytoolkit.googleapis.com/v1/accounts:delete?key=${this.cfg.apiKey}`, { idToken: t });
    this.signOut();
  }
  /** The farms this farmer can open online (no save data yet). */
  async myFarms(): Promise<CloudMeta[]> {
    if (!this.user) return [];
    const j = await this.api(`${this.base}:runQuery`, { method: 'POST', body: { structuredQuery: {
      from: [{ collectionId: 'farms' }],
      where: { fieldFilter: { field: { fieldPath: 'members' }, op: 'ARRAY_CONTAINS', value: S(this.user) } },
      select: { fields: ['farmId', 'name', 'owner', 'members', 'day', 'rev', 'revBy', 'lineage', 'savedAt'].map(fieldPath => ({ fieldPath })) },
    } } });
    return (Array.isArray(j) ? j : []).filter(x => x.document).map(x => this.metaFrom(x.document));
  }
  /** The whole farm document's save size in bytes (base64) and the save itself (admin detail view). */
  async farmData(farmId: string): Promise<{ blob: SaveBlob; bytes: number } | null> {
    const d = await this.api(`farms/${farmId}`);
    const data = d && str(d.fields?.data);
    return data ? { blob: await decodeFarm(fromBase64(data)), bytes: data.length } : null;
  }
  /** The farm's save, with everyone on the online list as its farmers (friends who joined by code
   *  while this copy was saved elsewhere). */
  async getFarm(farmId: string): Promise<SaveBlob | null> {
    const d = await this.api(`farms/${farmId}`);
    const data = d && str(d.fields?.data);
    return data ? withMembers(await decodeFarm(fromBase64(data)), arr(d.fields?.members)) : null;
  }
  /** Delete a farm online (owner only, by the rules), and its code so the code cannot lead nowhere. */
  async deleteFarm(farmId: string, code?: string): Promise<void> {
    await this.api(`farms/${farmId}`, { method: 'DELETE' });
    if (code) { try { await this.api(`codes/${code}`, { method: 'DELETE' }); } catch { /* the farm is gone; a stale code just finds nothing */ } }
  }
  /** Which farm has this code (null if none). */
  async farmOfCode(code: string): Promise<string | null> {
    const d = await this.api(`codes/${code}`);
    return d ? str(d.fields?.farmId) || null : null;
  }
  /** Register a farm's code (a no-op if it is already registered). */
  async claimCode(code: string, farmId: string, owner: string): Promise<void> {
    try {
      await this.api(`codes/${code}?currentDocument.exists=false`, { method: 'PATCH', body: { fields: { farmId: S(farmId), owner: S(owner) } } });
    } catch (e) { if (!(e instanceof CloudError) || (e.status !== 409 && e.status !== 400 && e.status !== 403)) throw e; }
  }
}

/** Add the online farmers list to a save (up to 16 farmers, the owner included). */
export function withMembers(b: SaveBlob, online: string[]): SaveBlob {
  const st = b.state;
  if (!st || !Array.isArray(st.members)) return b;
  for (const u of online) {
    if (!u || u === st.owner || st.members.includes(u) || st.members.length >= 15) continue;
    st.members.push(u);
    if (b.meta && !b.meta.members.includes(u)) b.meta.members.push(u);
  }
  return b;
}
