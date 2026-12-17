// Local accounts (username + 4-digit PIN). Not real security: it only keeps
// careers apart on a device and identifies farmers by their exact username.
// Profiles and the current session live in localStorage.
import { FARMER_COLOURS, FARMER_COLOURS_CB, FARMER_PALETTE } from '../render/palette';

export interface Profile { id: string; name: string; pinHash: string; colour: string; createdAt: number }
export interface Session { profileId: string; lastFarmId: string | null }

const PROFILES_KEY = 'ra.profiles';
const SESSION_KEY = 'ra.session';

export const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;
export const PIN_RE = /^\d{4}$/;

/** Usernames are case-insensitive: "Yumpri" and "yumpri" are the same farmer. */
export function userId(name: string): string { return name.trim().toLowerCase(); }

/** Stable colour for a username (the colour-blind safe set when that setting is on). */
export function colourFor(id: string): string {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  const set = FARMER_PALETTE.cb ? FARMER_COLOURS_CB : FARMER_COLOURS;
  return set[(h >>> 0) % set.length];
}

export async function hashPin(id: string, pin: string): Promise<string> {
  const data = new TextEncoder().encode(`rooftop-acres|${id}|${pin}`);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

export class Accounts {
  constructor(private kv: KV = localStorage) {}

  profiles(): Record<string, Profile> {
    try { return JSON.parse(this.kv.getItem(PROFILES_KEY) || '{}'); } catch { return {}; }
  }
  private saveProfiles(p: Record<string, Profile>) { this.kv.setItem(PROFILES_KEY, JSON.stringify(p)); }
  get(id: string): Profile | null { return this.profiles()[id] ?? null; }

  session(): Session | null {
    try {
      const s = JSON.parse(this.kv.getItem(SESSION_KEY) || 'null') as Session | null;
      return s && this.get(s.profileId) ? s : null;
    } catch { return null; }
  }
  setLastFarm(farmId: string | null) {
    const s = this.session();
    if (s) this.kv.setItem(SESSION_KEY, JSON.stringify({ ...s, lastFarmId: farmId }));
  }
  logout() { this.kv.removeItem(SESSION_KEY); }
  /** Drop a profile again (a new name that turned out to be taken online). */
  forget(id: string) { const p = this.profiles(); delete p[id]; this.saveProfiles(p); this.kv.removeItem(SESSION_KEY); }

  /**
   * Log in, or create the account if this username is new on this device.
   * Returns an error message, or null on success.
   */
  async login(name: string, pin: string, createIfMissing: boolean): Promise<{ ok: true; created: boolean } | { ok: false; error: string }> {
    name = name.trim();
    if (!USERNAME_RE.test(name)) return { ok: false, error: 'Username: 3–16 letters, numbers or _' };
    if (!PIN_RE.test(pin)) return { ok: false, error: 'PIN must be exactly 4 digits' };
    const id = userId(name);
    const all = this.profiles();
    const pinHash = await hashPin(id, pin);
    let created = false;
    if (all[id]) {
      if (all[id].pinHash !== pinHash) return { ok: false, error: 'Wrong PIN for this username' };
    } else {
      if (!createIfMissing) return { ok: false, error: 'No such user on this device' };
      all[id] = { id, name, pinHash, colour: colourFor(id), createdAt: Date.now() };
      this.saveProfiles(all);
      created = true;
    }
    this.kv.setItem(SESSION_KEY, JSON.stringify({ profileId: id, lastFarmId: null } satisfies Session));
    return { ok: true, created };
  }
}
