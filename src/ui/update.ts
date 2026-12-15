// "A new version is ready" (v0.49.7): each build publishes version.json beside the page. The game
// looks at it now and then (on start, every few minutes, and when the app comes back to the front)
// and, if it is newer, offers to update — saving the farm first. Friends on one farm must run the
// same version, so this keeps everyone in step without anyone having to clear their browser.
import { newerBuild } from '../net/session';
import { freshStart } from '../fresh';

const EVERY_MS = 5 * 60_000, LATER_MS = 30 * 60_000;

export interface UpdateOpts {
  /** Save whatever is open before the page reloads. */
  beforeUpdate?: () => Promise<void>;
  fetch?: (url: string) => Promise<{ ok: boolean; json(): Promise<any> }>;
}

/** The newest published version, or null if it can't be read (offline, dev server). */
export async function latestVersion(f: UpdateOpts['fetch'] = (u: string) => fetch(u, { cache: 'no-store' })): Promise<string | null> {
  try {
    const r = await f(`./version.json?t=${Date.now()}`);
    if (!r.ok) return null;
    const j = await r.json();
    return typeof j?.version === 'string' ? j.version : null;
  } catch { return null; }
}

export class UpdateWatcher {
  private shownFor = '';
  private snoozeUntil = 0;
  private el: HTMLElement | null = null;
  beforeUpdate: (() => Promise<void>) | null = null;
  constructor(private current: string, private opts: UpdateOpts = {}) {}

  start() {
    setTimeout(() => void this.check(), 5000);
    setInterval(() => void this.check(), EVERY_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void this.check(); });
  }

  async check(): Promise<string | null> {
    if (this.el || Date.now() < this.snoozeUntil) return null;
    const v = await latestVersion(this.opts.fetch);
    if (!v || !newerBuild(v, this.current)) return null;
    // "Later" on one version: asked again after a while, or at once for an even newer one
    if (v === this.shownFor && Date.now() < this.snoozeUntil) return null;
    this.show(v);
    return v;
  }

  private show(v: string) {
    this.shownFor = v;
    const el = document.createElement('div');
    el.className = 'sheet-backdrop open away update-card';
    el.innerHTML = `<div class="sheet"><h2>✨ New version ready</h2>
      <p>Rooftop Acres <b>v${v}</b> is out (you have v${this.current}). Your farm is saved first, then the game restarts on the new version.</p>
      <p class="note">Friends on one farm need the same version to play together.</p>
      <div class="actions"><button data-later>Later</button><button class="primary" data-now>Update now</button></div></div>`;
    el.addEventListener('pointerdown', e => e.stopPropagation());
    el.querySelector('[data-later]')!.addEventListener('click', () => { el.remove(); this.el = null; this.snoozeUntil = Date.now() + LATER_MS; });
    el.querySelector<HTMLButtonElement>('[data-now]')!.addEventListener('click', async ev => {
      const b = ev.currentTarget as HTMLButtonElement;
      b.disabled = true; b.textContent = 'Saving…';
      const save = this.beforeUpdate ?? this.opts.beforeUpdate;
      try { await Promise.race([save?.(), new Promise(r => setTimeout(r, 5000))]); } catch { /* update anyway: the last autosave stands */ }
      b.textContent = 'Updating…';
      void freshStart(false);
    });
    this.el = el;
    document.body.append(el);
  }
}
