// Saves (§19): one record per career in IndexedDB, behind a SaveProvider
// interface so a cloud provider can be added later without touching sim/UI.
import type { GameState } from '../sim/state';

export interface FarmMeta {
  farmId: string; name: string; owner: string; members: string[];
  day: number; money: number; level: number; savedAt: number; savedBy: string;
}
export interface SaveBlob { formatVersion: number; farmId: string; rev: number; revBy: string; wallClockSavedAt: number; meta: FarmMeta; state: GameState }

export interface SaveProvider {
  list(): Promise<FarmMeta[]>;
  load(farmId: string): Promise<SaveBlob | null>;
  save(farmId: string, blob: SaveBlob): Promise<void>;
  remove(farmId: string): Promise<void>;
}

export function metaOf(s: GameState, savedBy: string, now: number): FarmMeta {
  return { farmId: s.farmId, name: s.name, owner: s.owner, members: [...s.members], day: s.clock.day, money: s.money, level: s.progression.level, savedAt: now, savedBy };
}
export function makeBlob(s: GameState, prevRev: number, by: string, now: number): SaveBlob {
  // JSON round-trip = deep copy, so later ticks can't mutate a save in flight
  return { formatVersion: s.formatVersion, farmId: s.farmId, rev: prevRev + 1, revBy: by, wallClockSavedAt: now, meta: metaOf(s, by, now), state: JSON.parse(JSON.stringify(s)) };
}
/** Careers a user may open: their own, or ones they were added to. */
export function canAccess(meta: Pick<FarmMeta, 'owner' | 'members'>, user: string): boolean {
  return meta.owner === user || meta.members.includes(user);
}

const DB = 'rooftop-acres', STORE = 'farms';

export class IndexedDbProvider implements SaveProvider {
  private db: Promise<IDBDatabase>;
  constructor() {
    this.db = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'farmId' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  private async tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.db;
    return new Promise((res, rej) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
  }
  async list() {
    const all = await this.tx<SaveBlob[]>('readonly', s => s.getAll() as IDBRequest<SaveBlob[]>);
    return all.map(b => b.meta).sort((a, b) => b.savedAt - a.savedAt);
  }
  async load(farmId: string) { return (await this.tx<SaveBlob | undefined>('readonly', s => s.get(farmId))) ?? null; }
  async save(_farmId: string, blob: SaveBlob) { await this.tx('readwrite', s => s.put(blob)); }
  async remove(farmId: string) { await this.tx('readwrite', s => s.delete(farmId)); }
}
