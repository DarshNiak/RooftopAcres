// The farm in the cloud (M8.5): a tiny Firebase client over plain REST (no SDK, so the page stays small).
//  · Auth: a farmer's username + PIN become an Email/Password account "<username>@rooftop-acres.farm".
//  · Firestore: one document per farm (farms/<id>) holds the whole save, gzipped; codes/<CODE> → farm id.
// Live play stays peer-to-peer; this only keeps the latest copy so anybody can open the farm any time.
import { FIREBASE_CONFIG } from './firebase-config';
import { hashPin } from '../account/profiles';
import { decodeFarm, encodeFarm } from '../save/session';
import type { SaveBlob } from '../save/store';

export const EMAIL_DOMAIN = 'rooftop-acres.farm';
const KEY = 'ra.cloud';
/** Firestore documents max out at 1 MiB; leave room for the other fields. */
export const MAX_DATA = 900_000;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
export type SignIn = 'ok' | 'wrong' | 'offline';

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

  /** Sign in; the first time a username is seen online, this creates its account. */
  async signIn(id: string, pin: string): Promise<SignIn> {
    const email = `${id}@${EMAIL_DOMAIN}`, password = await Cloud.password(id, pin);
    const k = `?key=${this.cfg.apiKey}`, u = 'https://identitytoolkit.googleapis.com/v1/accounts:';
    try {
      let r = await this.post(`${u}signInWithPassword${k}`, { email, password, returnSecureToken: true });
      // Firebase answers an unknown name and a wrong PIN alike, so try to create the account: "exists" means a wrong PIN
      if (!r.ok && /EMAIL_NOT_FOUND|INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD/.test(r.json?.error?.message ?? '')) r = await this.post(`${u}signUp${k}`, { email, password, returnSecureToken: true });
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

  /** Save the farm online (creates it the first time). */
  async putFarm(blob: SaveBlob): Promise<void> {
    const data = toBase64(await encodeFarm(blob));
    if (data.length > MAX_DATA) throw new CloudError('This farm is too big to keep online yet');
    const m = blob.meta;
    const members = [...new Set([m.owner, ...m.members])];
    await this.api(`farms/${blob.farmId}`, { method: 'PATCH', body: { fields: {
      farmId: S(blob.farmId), name: S(m.name), owner: S(m.owner), members: A(members), day: N(m.day), rev: N(blob.rev), revBy: S(blob.revBy),
      lineage: S(JSON.stringify(blob.lineage)), savedAt: N(blob.wallClockSavedAt), data: S(data),
    } } });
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
  async getFarm(farmId: string): Promise<SaveBlob | null> {
    const d = await this.api(`farms/${farmId}`);
    const data = d && str(d.fields?.data);
    return data ? decodeFarm(fromBase64(data)) : null;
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
