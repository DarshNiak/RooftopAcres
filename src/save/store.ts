// Saves (§19): one record per career in IndexedDB, plus a few rolling backups, behind a
// SaveProvider interface so a cloud provider can be added later without touching sim/UI.
import type { GameState } from '../sim/state';

export interface FarmMeta {
  farmId: string; name: string; owner: string; members: string[];
  day: number; money: number; level: number; savedAt: number; savedBy: string;
  /** owned fields and how many are ready to harvest (for the My Farms card) */
  fields?: number; ready?: number;
}
/** One step of a save's history: (rev, who saved it). The last 20 are kept to tell copies apart (§19.2). */
export type LineageEntry = [rev: number, by: string];
export interface SaveBlob {
  formatVersion: number; farmId: string; rev: number; revBy: string; wallClockSavedAt: number;
  lineage: LineageEntry[]; meta: FarmMeta; state: GameState;
}

/** Rolling backups per farm (§19.4): session start, the last hour, the last game-day boundary;
 *  `replaced` keeps the copy an import replaced (or the import you chose not to use). */
export type BackupSlot = 'session' | 'hour' | 'day' | 'replaced';
export const BACKUP_SLOTS: BackupSlot[] = ['session', 'hour', 'day', 'replaced'];
export interface BackupRec { farmId: string; slot: BackupSlot; blob: SaveBlob }

export interface SaveProvider {
  list(): Promise<FarmMeta[]>;
  load(farmId: string): Promise<SaveBlob | null>;
  save(farmId: string, blob: SaveBlob): Promise<void>;
  /** Removes the farm and its backups. */
  remove(farmId: string): Promise<void>;
  backups(farmId: string): Promise<BackupRec[]>;
  saveBackup(farmId: string, slot: BackupSlot, blob: SaveBlob): Promise<void>;
}

export const LINEAGE_MAX = 20;

export function metaOf(s: GameState, savedBy: string, now: number): FarmMeta {
  const owned = s.fields.filter(f => f.owned);
  return {
    farmId: s.farmId, name: s.name, owner: s.owner, members: [...s.members], day: s.clock.day, money: s.money,
    level: s.progression.level, savedAt: now, savedBy,
    fields: owned.length, ready: owned.filter(f => f.state === 'READY' || f.state === 'GRASS_READY').length,
  };
}
/** The next save after `prev` (rev + 1, lineage extended). */
export function makeBlob(s: GameState, prev: { rev: number; lineage?: LineageEntry[] }, by: string, now: number): SaveBlob {
  const rev = prev.rev + 1;
  const lineage: LineageEntry[] = [...(prev.lineage ?? []), [rev, by] as LineageEntry].slice(-LINEAGE_MAX);
  // JSON round-trip = deep copy, so later ticks can't mutate a save in flight
  return { formatVersion: s.formatVersion, farmId: s.farmId, rev, revBy: by, wallClockSavedAt: now, lineage, meta: metaOf(s, by, now), state: JSON.parse(JSON.stringify(s)) };
}
/** Careers a user may open: their own, or ones they were added to. */
export function canAccess(meta: Pick<FarmMeta, 'owner' | 'members'>, user: string): boolean {
  return meta.owner === user || meta.members.includes(user);
}

// ------------------------------------------------------------------ IndexedDB (v1 provider)
const DB = 'rooftop-acres', STORE = 'farms', BACKUPS = 'backups';
const bkey = (farmId: string, slot: BackupSlot) => `${farmId}|${slot}`;

export class IndexedDbProvider implements SaveProvider {
  private db: Promise<IDBDatabase>;
  constructor() {
    this.db = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 2);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'farmId' });
        if (!db.objectStoreNames.contains(BACKUPS)) db.createObjectStore(BACKUPS, { keyPath: 'key' });
      };
      // a fresh start (Settings) deletes the database: let go of it when asked
      r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); res(r.result); };
      r.onerror = () => rej(r.error);
    });
  }
  private async tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.db;
    return new Promise((res, rej) => {
      const req = fn(db.transaction(store, mode).objectStore(store));
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
  }
  async list() {
    const all = await this.tx<SaveBlob[]>(STORE, 'readonly', s => s.getAll() as IDBRequest<SaveBlob[]>);
    return all.filter(b => b?.meta).map(b => b.meta).sort((a, b) => b.savedAt - a.savedAt);
  }
  async load(farmId: string) { return (await this.tx<SaveBlob | undefined>(STORE, 'readonly', s => s.get(farmId))) ?? null; }
  async save(_farmId: string, blob: SaveBlob) { await this.tx(STORE, 'readwrite', s => s.put(blob)); }
  async remove(farmId: string) {
    await this.tx(STORE, 'readwrite', s => s.delete(farmId));
    for (const slot of BACKUP_SLOTS) await this.tx(BACKUPS, 'readwrite', s => s.delete(bkey(farmId, slot)));
  }
  async backups(farmId: string) {
    const out: BackupRec[] = [];
    for (const slot of BACKUP_SLOTS) {
      const r = await this.tx<(BackupRec & { key: string }) | undefined>(BACKUPS, 'readonly', s => s.get(bkey(farmId, slot)));
      if (r) out.push({ farmId: r.farmId, slot: r.slot, blob: r.blob });
    }
    return out;
  }
  async saveBackup(farmId: string, slot: BackupSlot, blob: SaveBlob) {
    await this.tx(BACKUPS, 'readwrite', s => s.put({ key: bkey(farmId, slot), farmId, slot, blob }));
  }
}

// ------------------------------------------------------------------ in memory (tests, or when storage is blocked)
export class MemoryProvider implements SaveProvider {
  readonly farms = new Map<string, SaveBlob>();
  readonly bks = new Map<string, BackupRec>();
  private copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));
  async list() { return [...this.farms.values()].filter(b => b?.meta).map(b => b.meta).sort((a, b) => b.savedAt - a.savedAt); }
  async load(farmId: string) { const b = this.farms.get(farmId); return b ? this.copy(b) : null; }
  async save(farmId: string, blob: SaveBlob) { this.farms.set(farmId, this.copy(blob)); }
  async remove(farmId: string) { this.farms.delete(farmId); for (const s of BACKUP_SLOTS) this.bks.delete(bkey(farmId, s)); }
  async backups(farmId: string) { return BACKUP_SLOTS.map(s => this.bks.get(bkey(farmId, s))).filter((r): r is BackupRec => !!r).map(r => this.copy(r)); }
  async saveBackup(farmId: string, slot: BackupSlot, blob: SaveBlob) { this.bks.set(bkey(farmId, slot), { farmId, slot, blob: this.copy(blob) }); }
}
