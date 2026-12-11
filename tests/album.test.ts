import { describe, expect, it } from 'vitest';
import { MAX_PHOTOS, MemoryAlbum, addPhoto, dayKey, manualToday, overflow, type Photo } from '../src/album/store';

const photo = (i: number, o: Partial<Photo> = {}): Photo => ({ id: `p${i}`, farmId: 'f', at: 1_000_000 + i, day: 1, caption: 'c', why: 'auto', by: 'me', starred: false, img: 'x', ...o });

describe('album (M13)', () => {
  it('drops the oldest unstarred photos past the limit and keeps starred ones', async () => {
    const store = new MemoryAlbum();
    await store.put(photo(0, { starred: true }));
    let all: Photo[] = [];
    for (let i = 1; i <= MAX_PHOTOS + 5; i++) all = await addPhoto(store, photo(i));
    expect(all.length).toBe(MAX_PHOTOS);
    expect(all.some(p => p.id === 'p0')).toBe(true);
    expect(all.some(p => p.id === 'p1')).toBe(false);
    expect(all.some(p => p.id === `p${MAX_PHOTOS + 5}`)).toBe(true);
  });
  it('overflow picks nothing when under the limit', () => {
    expect(overflow([photo(1), photo(2)])).toEqual([]);
  });
  it('counts manual photos per farmer per local day', () => {
    const now = Date.now();
    const ps = [photo(1, { why: 'manual', at: now }), photo(2, { why: 'manual', at: now }), photo(3, { why: 'manual', at: now, by: 'other' }), photo(4, { why: 'auto', at: now }), photo(5, { why: 'manual', at: now - 3 * 86_400_000 })];
    expect(manualToday(ps, 'me', now)).toBe(2);
    expect(dayKey(now)).toBe(dayKey(now + 1000));
  });
  it('keeps each farm’s photos apart', async () => {
    const s = new MemoryAlbum();
    await s.put(photo(1)); await s.put(photo(2, { farmId: 'g' }));
    expect((await s.list('f')).length).toBe(1);
  });
});
