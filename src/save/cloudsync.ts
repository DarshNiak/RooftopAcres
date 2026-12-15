// Keeping this device's farms and the cloud copies in step (M8.5). Pure logic over two small
// interfaces, so it is unit-tested with MemoryProvider and a fake cloud.
import { readState, relation } from './session';
import { canAccess, type SaveBlob, type SaveProvider } from './store';
import type { CloudMeta } from '../net/cloud';

export interface CloudStore {
  myFarms(): Promise<CloudMeta[]>;
  getFarm(farmId: string): Promise<SaveBlob | null>;
  putFarm(blob: SaveBlob): Promise<void>;
  farmOfCode(code: string): Promise<string | null>;
  claimCode(code: string, farmId: string, owner: string): Promise<void>;
  deleteFarm?(farmId: string, code?: string): Promise<void>;
  /** Put this farmer on a farm's online list by its code (no other farmer needs to be online). */
  joinFarm?(farmId: string, code: string): Promise<void>;
}
export interface SyncResult { pulled: string[]; pushed: string[]; kept: string[] }

const asBlob = (m: CloudMeta) => ({ rev: m.rev, revBy: m.revBy, lineage: m.lineage } as SaveBlob);

/**
 * One copy per farm, whichever is further along: newer wins when it continues the other;
 * two copies that went their own ways keep the one with more days played, and the other is
 * backed up locally as `replaced` (never thrown away, §19.3).
 */
export async function reconcile(local: SaveProvider, cloud: CloudStore, me: string): Promise<SyncResult> {
  const out: SyncResult = { pulled: [], pushed: [], kept: [] };
  const theirs = await cloud.myFarms();
  const seen = new Set<string>();
  for (const m of theirs) {
    seen.add(m.farmId);
    const mine = await local.load(m.farmId).catch(() => null);
    const mineOk = mine && readState(mine) ? mine : null;
    const pull = async () => {
      const b = await cloud.getFarm(m.farmId);
      if (b && readState(b)) { if (mine) await local.saveBackup(m.farmId, 'replaced', mine).catch(() => {}); await local.save(m.farmId, b); out.pulled.push(m.farmId); }
    };
    if (!mineOk) { await pull(); continue; }
    const rel = relation(mineOk, asBlob(m));
    if (rel === 'same') continue;
    if (rel === 'newer') { // the cloud continues our copy: nothing of ours is lost, so no backup is needed
      const b = await cloud.getFarm(m.farmId);
      if (b && readState(b)) { await local.save(m.farmId, b); out.pulled.push(m.farmId); }
    } else if (rel === 'older') { await cloud.putFarm(mineOk); out.pushed.push(m.farmId); }
    else if (m.day > mineOk.meta.day || (m.day === mineOk.meta.day && m.savedAt > mineOk.wallClockSavedAt)) { await pull(); out.kept.push(m.farmId); }
    else {
      const b = await cloud.getFarm(m.farmId).catch(() => null);
      if (b) await local.saveBackup(m.farmId, 'replaced', b).catch(() => {});
      await cloud.putFarm(mineOk); out.pushed.push(m.farmId); out.kept.push(m.farmId);
    }
  }
  // farms this farmer made before the cloud existed
  for (const meta of await local.list().catch(() => [])) {
    if (seen.has(meta.farmId) || meta.owner !== me) continue;
    const b = await local.load(meta.farmId).catch(() => null);
    const st = b && readState(b);
    if (b && st && canAccess(st, me)) { await cloud.putFarm(b); out.pushed.push(meta.farmId); }
  }
  return out;
}

/**
 * Delete a farm. Online first, because a farm that is only gone from this phone is simply
 * downloaded again at the next sign-in. Only the owner may delete it online (the rules say so);
 * a friend just removes their copy from this phone. Nothing is deleted here if the cloud can't be reached.
 */
export async function removeFarm(local: SaveProvider, cloud: CloudStore | null, farmId: string, me: string): Promise<{ ok: boolean; online: boolean; error?: string }> {
  const b = await local.load(farmId).catch(() => null);
  const st = b && readState(b);
  const mine = !!st && st.owner === me;
  let online = false;
  if (cloud?.deleteFarm && (mine || !st)) {
    try { await cloud.deleteFarm(farmId, st?.netCode); online = true; }
    catch (e) {
      // a copy we cannot even read, and may not delete: just clear it from this phone
      if (!st) { await local.remove(farmId); return { ok: true, online: false }; }
      const status = (e as { status?: number }).status;
      return { ok: false, online: false, error: status === 403 ? 'the online rules do not allow deleting yet (publish the latest firestore.rules)' : e instanceof Error ? e.message : 'Could not reach the online farm' };
    }
  }
  await local.remove(farmId);
  return { ok: true, online };
}

/**
 * Opening by a farm code on a phone that has no copy: fetch it from the cloud. The code is the
 * invitation: a farmer who is not on the farm yet puts themselves on its online list first
 * (the rules allow that only with the farm's current code), so nobody else has to be online.
 * Null when there is no such farm; throws when joining was refused (e.g. the farm is full).
 */
export async function fetchByCode(local: SaveProvider, cloud: CloudStore, code: string, me: string): Promise<string | null> {
  const id = await cloud.farmOfCode(code);
  if (!id) return null;
  let b = await cloud.getFarm(id).catch(() => null);
  let st = b && readState(b);
  if ((!b || !st || !canAccess(st, me)) && cloud.joinFarm) {
    await cloud.joinFarm(id, code);
    b = await cloud.getFarm(id);
    st = b && readState(b);
  }
  if (!b || !st || !canAccess(st, me)) return null;
  const mine = await local.load(id).catch(() => null);
  const ours = mine && readState(mine);
  if (!mine || !ours || !canAccess(ours, me) || relation(mine, b) === 'newer') {
    if (mine && ours && relation(mine, b) === 'forked') await local.saveBackup(id, 'replaced', mine).catch(() => {});
    await local.save(id, b);
  }
  return id;
}

/** The farm's online farmers list, and taking a farmer off it (owner only). */
export interface MemberCloud {
  members(farmId: string): Promise<string[] | null>;
  dropMember(farmId: string, user: string): Promise<void>;
}
interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }
/** Farmers the owner removed while the online list could not be reached: retried, and never re-added meanwhile. */
export class PendingDrops {
  constructor(private kv: KV | null = typeof localStorage !== 'undefined' ? localStorage : null, private key = 'ra.drops') {}
  private all(): [string, string][] { try { const a = JSON.parse(this.kv?.getItem(this.key) ?? '[]'); return Array.isArray(a) ? a : []; } catch { return []; } }
  private put(a: [string, string][]) { try { this.kv?.setItem(this.key, JSON.stringify(a)); } catch { /* storage full */ } }
  list(farmId: string) { return this.all().filter(([f]) => f === farmId).map(([, u]) => u); }
  add(farmId: string, user: string) { if (!this.list(farmId).includes(user)) this.put([...this.all(), [farmId, user]]); }
  done(farmId: string, user: string) { this.put(this.all().filter(([f, u]) => f !== farmId || u !== user)); }
}
/** Take a farmer off the online list; if that fails it is kept and tried again later. */
export async function dropFarmer(cloud: MemberCloud, drops: PendingDrops, farmId: string, user: string): Promise<boolean> {
  drops.add(farmId, user);
  try { await cloud.dropMember(farmId, user); drops.done(farmId, user); return true; } catch { return false; }
}
/**
 * Farmers on the online list that this phone's farm has not heard of: friends who joined by code
 * while nobody was online. The phone that runs the farm adds them (`codeJoin`). The owner's phone
 * first retries removals that did not reach the cloud, and those names are never re-added.
 */
export async function newFarmers(cloud: MemberCloud, drops: PendingDrops, st: { farmId: string; owner: string; members: string[] }, me: string): Promise<string[]> {
  if (me === st.owner) for (const u of drops.list(st.farmId)) await dropFarmer(cloud, drops, st.farmId, u);
  const online = await cloud.members(st.farmId).catch(() => null);
  if (!online) return [];
  const skip = new Set(drops.list(st.farmId));
  return online.filter(u => u && u !== st.owner && !st.members.includes(u) && !skip.has(u));
}

/** Uploads the farm every few seconds while this phone runs it (never more often than `gap`). */
export class CloudPusher {
  private latest: SaveBlob | null = null; private sentRev = -1; private last = 0; private timer = 0;
  private chain: Promise<void> = Promise.resolve(); private claimed = '';
  ok = true;
  constructor(private cloud: CloudStore, private onStatus: (ok: boolean) => void = () => {}, private gap = 8000, private now = () => Date.now()) {}
  push(blob: SaveBlob) {
    this.latest = blob;
    const wait = this.last + this.gap - this.now();
    if (wait <= 0) void this.flush();
    else if (!this.timer) this.timer = setTimeout(() => { this.timer = 0; void this.flush(); }, wait) as unknown as number;
  }
  /** Send the newest copy now (if it changed). */
  flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = 0; }
    this.chain = this.chain.then(async () => {
      const b = this.latest;
      if (!b || b.rev === this.sentRev) return;
      this.last = this.now();
      try {
        await this.cloud.putFarm(b);
        this.sentRev = b.rev;
        const code = b.state.netCode;
        if (code && this.claimed !== code) { await this.cloud.claimCode(code, b.farmId, b.state.owner); this.claimed = code; }
        if (!this.ok) { this.ok = true; this.onStatus(true); }
      } catch { if (this.ok) { this.ok = false; this.onStatus(false); } }
    });
    return this.chain;
  }
}
