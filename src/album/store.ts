// The farm album (§17.7, M13): polaroids kept on this device, per farm. Not part of the save,
// so photos never slow saving or syncing. IndexedDB when there is one, memory otherwise (tests).
export interface Photo {
  id: string; farmId: string; at: number; day: number;
  caption: string;
  /** what caused it: 'manual' or a short reason */
  why: string;
  by: string;
  starred: boolean;
  /** JPEG data URL, 480×360 with the polaroid frame drawn in */
  img: string;
}
export const MAX_PHOTOS = 80;
export const MAX_MANUAL_PER_DAY = 5;
export const CAPTION_LEN = 60;

/** Oldest unstarred photos go first once there are more than MAX_PHOTOS; returns the ids to drop. */
export function overflow(photos: Photo[], max = MAX_PHOTOS): string[] {
  const extra = photos.length - max;
  if (extra <= 0) return [];
  return photos.filter(p => !p.starred).sort((a, b) => a.at - b.at).slice(0, extra).map(p => p.id);
}
export const dayKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
/** How many manual photos this farmer took on this local day. */
export const manualToday = (photos: Photo[], by: string, now = Date.now()) =>
  photos.filter(p => p.why === 'manual' && p.by === by && dayKey(p.at) === dayKey(now)).length;

export interface AlbumStore {
  list(farmId: string): Promise<Photo[]>;
  put(p: Photo): Promise<void>;
  remove(id: string): Promise<void>;
}
export class MemoryAlbum implements AlbumStore {
  private m = new Map<string, Photo>();
  async list(farmId: string) { return [...this.m.values()].filter(p => p.farmId === farmId).sort((a, b) => b.at - a.at); }
  async put(p: Photo) { this.m.set(p.id, p); }
  async remove(id: string) { this.m.delete(id); }
}
export class IdbAlbum implements AlbumStore {
  private db: Promise<IDBDatabase>;
  constructor() {
    this.db = new Promise((res, rej) => {
      const r = indexedDB.open('rooftop-acres-album', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' }).createIndex('farm', 'farmId');
      // a fresh start (Settings) deletes the database: let go of it when asked
      r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); res(r.result); };
      r.onerror = () => rej(r.error);
    });
  }
  private async run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.db;
    return new Promise((res, rej) => { const q = fn(db.transaction('photos', mode).objectStore('photos')); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  }
  async list(farmId: string) { return (await this.run<Photo[]>('readonly', s => s.index('farm').getAll(farmId) as IDBRequest<Photo[]>)).sort((a, b) => b.at - a.at); }
  async put(p: Photo) { await this.run('readwrite', s => s.put(p)); }
  async remove(id: string) { await this.run('readwrite', s => s.delete(id)); }
}
export const makeAlbum = (): AlbumStore => (typeof indexedDB !== 'undefined' ? new IdbAlbum() : new MemoryAlbum());

/** Add a photo and drop the oldest unstarred ones beyond the limit. */
export async function addPhoto(store: AlbumStore, p: Photo): Promise<Photo[]> {
  await store.put(p);
  const all = await store.list(p.farmId);
  for (const id of overflow(all)) await store.remove(id);
  return store.list(p.farmId);
}
