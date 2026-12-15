import { describe, expect, it } from 'vitest';
import { latestVersion } from '../src/ui/update';
import { newerBuild } from '../src/net/session';

describe('a new version is ready (v0.49.7)', () => {
  it('reads version.json, fresh every time, and copes with no answer', async () => {
    const asked: string[] = [];
    const f = async (u: string) => { asked.push(u); return { ok: true, json: async () => ({ version: '0.50.0' }) }; };
    expect(await latestVersion(f)).toBe('0.50.0');
    expect(asked[0]).toMatch(/^\.\/version\.json\?t=\d+$/);
    expect(await latestVersion(async () => ({ ok: false, json: async () => ({}) }))).toBeNull();
    expect(await latestVersion(async () => { throw new Error('offline'); })).toBeNull();
    expect(await latestVersion(async () => ({ ok: true, json: async () => ({ nope: 1 }) }))).toBeNull();
  });
  it('only a newer version counts', () => {
    expect(newerBuild('0.50.0', '0.49.7')).toBe(true);
    expect(newerBuild('0.49.10', '0.49.7')).toBe(true);
    expect(newerBuild('0.49.7', '0.49.7')).toBe(false);
    expect(newerBuild('0.49.6', '0.49.7')).toBe(false);
  });
});
