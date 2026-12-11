// Save sessions (§19.3–19.4, M6): opening a farm with automatic fallback to a backup,
// autosaving with rolling backups, .farm export/import files and how two copies of a
// farm relate (newer / older / forked). Everything here works on any SaveProvider,
// so it is unit-tested with MemoryProvider.
import { migrate } from './migrate';
import { FORMAT_VERSION, type GameState } from '../sim/state';
import { canAccess, makeBlob, metaOf, type BackupRec, type BackupSlot, type LineageEntry, type SaveBlob, type SaveProvider } from './store';

export const HOUR_MS = 3_600_000;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

// ------------------------------------------------------------------ checking a save
/** A migrated state that is safe to play, or null if the save is damaged. */
export function readState(b: unknown): GameState | null {
  try {
    const blob = b as SaveBlob;
    if (!blob || typeof blob !== 'object' || typeof blob.farmId !== 'string' || !blob.state || typeof blob.state !== 'object') return null;
    const s = migrate(clone(blob.state));
    const ok = s.formatVersion === FORMAT_VERSION && s.farmId === blob.farmId && Array.isArray(s.fields) && s.fields.length > 0
      && Array.isArray(s.vehicles) && Array.isArray(s.jobs) && !!s.clock && Number.isFinite(s.clock.day) && Number.isFinite(s.money)
      && typeof s.owner === 'string' && Array.isArray(s.members);
    return ok ? s : null;
  } catch { return null; }
}

/** The lineage of a save (older saves had none: just their own rev). */
export function lineageOf(b: Pick<SaveBlob, 'rev' | 'revBy'> & { lineage?: LineageEntry[] }): LineageEntry[] {
  return b.lineage?.length ? b.lineage : [[b.rev, b.revBy]];
}

// ------------------------------------------------------------------ opening a farm
export interface Opened { blob: SaveBlob; state: GameState; restored?: BackupSlot }

/**
 * Load a farm. If the main save is damaged (or missing), fall back to the newest backup
 * that still reads — automatically (§19.4); `restored` says which one was used.
 */
export async function openFarm(p: SaveProvider, farmId: string): Promise<Opened | null> {
  let main: SaveBlob | null = null;
  try { main = await p.load(farmId); } catch { /* unreadable record */ }
  const st = main && readState(main);
  if (main && st) return { blob: main, state: st };
  let bks: BackupRec[] = [];
  try { bks = await p.backups(farmId); } catch { /* no backups */ }
  bks.sort((a, b) => (b.blob?.wallClockSavedAt ?? 0) - (a.blob?.wallClockSavedAt ?? 0));
  for (const bk of bks) {
    if (bk.slot === 'replaced') continue; // a copy the player chose against: only restored by hand
    const s = readState(bk.blob);
    if (s) return { blob: bk.blob, state: s, restored: bk.slot };
  }
  return null;
}

// ------------------------------------------------------------------ autosave with rolling backups
/**
 * Saves one farm during a session: each save gets the next rev and extends the lineage;
 * the `session` backup is the farm as it was opened, `hour` is refreshed at most once an
 * hour and `day` at the first save of every new game day (§19.4).
 */
export class Saver {
  rev: number; lineage: LineageEntry[];
  /** Called with each full save (not mirrors) — the cloud upload hangs off this. */
  onSaved?: (blob: SaveBlob) => void;
  private lastHour = 0; private lastDay = -1;
  private chain: Promise<void> = Promise.resolve();
  constructor(private p: SaveProvider, private farmId: string, private by: string, from: { rev: number; lineage?: LineageEntry[]; revBy?: string },
    backups: BackupRec[] = [], private onError: (e: unknown) => void = () => {}) {
    this.rev = from.rev;
    this.lineage = from.lineage?.length ? from.lineage : from.revBy ? [[from.rev, from.revBy]] : [];
    for (const b of backups) {
      if (b.slot === 'hour') this.lastHour = b.blob.wallClockSavedAt;
      if (b.slot === 'day') this.lastDay = b.blob.state?.clock?.day ?? -1;
    }
  }
  /** Keep the farm as it was opened (once per session). */
  sessionBackup(blob: SaveBlob) { return this.queue(() => this.p.saveBackup(this.farmId, 'session', blob)); }
  save(state: GameState, now: number): Promise<void> {
    const blob = makeBlob(state, this, this.by, now);
    this.rev = blob.rev; this.lineage = blob.lineage;
    return this.queue(async () => {
      await this.p.save(this.farmId, blob);
      this.onSaved?.(blob);
      if (now - this.lastHour >= HOUR_MS) { await this.p.saveBackup(this.farmId, 'hour', blob); this.lastHour = now; }
      if (blob.state.clock.day !== this.lastDay) { await this.p.saveBackup(this.farmId, 'day', blob); this.lastDay = blob.state.clock.day; }
    });
  }
  /**
   * A guest's mirror (§19.3): the same farm as the host's save `rev`, so both copies keep one
   * lineage and later compare as the same farm instead of a fork.
   */
  mirror(state: GameState, now: number, rev: number, lineage: LineageEntry[]): Promise<void> {
    const last = lineage[lineage.length - 1];
    const blob = makeBlob(state, { rev: rev - 1, lineage: lineage.slice(0, -1) }, last ? last[1] : this.by, now);
    this.rev = blob.rev; this.lineage = blob.lineage;
    return this.queue(() => this.p.save(this.farmId, blob));
  }
  /** Carry on from another copy's lineage (the host took a friend's newer farm). */
  adopt(rev: number, lineage: LineageEntry[]) { this.rev = rev; this.lineage = lineage; }
  /** Resolves once every queued write has finished. */
  flush() { return this.chain; }
  private queue(fn: () => Promise<void>) {
    this.chain = this.chain.then(fn).catch(e => this.onError(e));
    return this.chain;
  }
}

// ------------------------------------------------------------------ two copies of one farm (§19.3)
export type Relation = 'same' | 'newer' | 'older' | 'forked';
const has = (l: LineageEntry[], e: LineageEntry) => l.some(x => x[0] === e[0] && x[1] === e[1]);
/** How `other` relates to `mine`: newer (it continues mine), older (mine continues it), the same save, or forked. */
export function relation(mine: SaveBlob, other: SaveBlob): Relation {
  const lm = lineageOf(mine), lo = lineageOf(other);
  const hm = lm[lm.length - 1], ho = lo[lo.length - 1];
  if (hm[0] === ho[0] && hm[1] === ho[1]) return 'same';
  if (has(lo, hm)) return 'newer';
  if (has(lm, ho)) return 'older';
  return 'forked';
}

// ------------------------------------------------------------------ .farm files (§19.3 export / import)
const MAGIC = 'rooftop-acres-farm';
interface FarmFile { kind: typeof MAGIC; v: 1; blob: SaveBlob }

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
/** A .farm file: gzip-compressed JSON (plain JSON where the browser has no CompressionStream). */
export async function encodeFarm(blob: SaveBlob): Promise<Uint8Array> {
  const file: FarmFile = { kind: MAGIC, v: 1, blob };
  const raw = new TextEncoder().encode(JSON.stringify(file));
  return typeof CompressionStream === 'function' ? pipe(raw, new CompressionStream('gzip')) : raw;
}
/** Read a .farm file (gzip or plain). Throws a friendly message if it isn't one. */
export async function decodeFarm(bytes: Uint8Array): Promise<SaveBlob> {
  let raw = bytes;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream !== 'function') throw new Error('This browser can’t open compressed farm files');
    raw = await pipe(bytes, new DecompressionStream('gzip'));
  }
  let f: FarmFile;
  try { f = JSON.parse(new TextDecoder().decode(raw)); } catch { throw new Error('That isn’t a Rooftop Acres farm file'); }
  if (!f || f.kind !== MAGIC || !f.blob) throw new Error('That isn’t a Rooftop Acres farm file');
  return f.blob;
}
export function farmFileName(blob: SaveBlob): string {
  const slug = (blob.meta?.name ?? 'farm').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'farm';
  return `${slug}-day${blob.state?.clock?.day ?? 0}.farm`;
}

export interface ImportPlan { blob: SaveBlob; state: GameState; local: SaveBlob | null; relation: Relation | 'new' }
/** Check an imported save: readable, this user may open it, and how it relates to our copy. */
export async function planImport(p: SaveProvider, blob: SaveBlob, user: string): Promise<ImportPlan | string> {
  const state = readState(blob);
  if (!state) return 'That farm file is damaged or from a newer version of the game';
  if (!canAccess(state, user)) return `This farm belongs to ${state.owner} — ask them to add ${user} under ☰ → Farmers first`;
  blob = { ...blob, lineage: lineageOf(blob), meta: blob.meta ?? metaOf(state, blob.revBy, blob.wallClockSavedAt) };
  let local: SaveBlob | null = null;
  try { local = await p.load(blob.farmId); } catch { /* treat as new */ }
  return { blob, state, local, relation: local && readState(local) ? relation(local, blob) : 'new' };
}
/** Carry out an import: the copy that loses is kept as the `replaced` backup, never deleted (§19.3). */
export async function applyImport(p: SaveProvider, plan: ImportPlan, useImported: boolean): Promise<void> {
  if (useImported) {
    if (plan.local) await p.saveBackup(plan.blob.farmId, 'replaced', plan.local);
    await p.save(plan.blob.farmId, plan.blob);
  } else {
    await p.saveBackup(plan.blob.farmId, 'replaced', plan.blob);
  }
}
/**
 * Put a backup back as the farm's main save; the current save becomes the `replaced`
 * backup (so a restore can be undone). It counts as saved `now`: going back to an older
 * copy doesn't earn offline catch-up time.
 */
export async function restoreBackup(p: SaveProvider, farmId: string, slot: BackupSlot, now: number): Promise<string | null> {
  const bk = (await p.backups(farmId)).find(b => b.slot === slot);
  if (!bk || !readState(bk.blob)) return 'That backup can’t be read';
  const cur = await p.load(farmId).catch(() => null);
  if (cur) await p.saveBackup(farmId, 'replaced', cur);
  await p.save(farmId, { ...bk.blob, wallClockSavedAt: now });
  return null;
}
