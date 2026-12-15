// Out-of-game screens: Login (username + 4-digit PIN) and My Farms
// (play, export / import / back up / delete, new farm, join a friend). Also the shared Members dialog.
import { playCredits } from './credits';
import { GAME_NAME, VERSION } from '../config';
import { Accounts, PIN_RE, USERNAME_RE, colourFor, type Profile } from '../account/profiles';
import { BACKUP_SLOTS, canAccess, type FarmMeta, type SaveProvider } from '../save/store';
import { applyImport, decodeFarm, encodeFarm, farmFileName, planImport, restoreBackup, type ImportPlan } from '../save/session';
import { SLOT_NAME, pickFarmFile, shareOrDownload } from './files';
import type { Difficulty } from '../sim/state';
import { fmt } from '../render/world';

export interface MenuHooks {
  /** Open an existing career. */
  play(farmId: string): void;
  /** Create and open a new career. */
  create(name: string, difficulty: Difficulty): void;
  /** Join a friend's open farm by code (M8); `status` shows progress or an error. */
  join(code: string, status: (text: string, err?: boolean) => void): void;
  /** Stop trying to join (Back pressed). */
  cancelJoin(): void;
  /** Delete a farm (online too, when it is ours); resolves with a message for the careers screen, or an error. */
  remove(farmId: string): Promise<{ ok: boolean; msg: string }>;
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
import { ago } from './files';
const IOS_TIP_KEY = 'ra.iosTip';
const isIos = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
export const avatar = (id: string, label = id) => `<span class="avatar"><b style="background:${colourFor(id)}">${esc(id[0]?.toUpperCase() ?? '?')}</b>${esc(label)}</span>`;

export class Menu {
  readonly root = document.createElement('div');

  constructor(private accounts: Accounts, private saves: SaveProvider, private hooks: MenuHooks) {
    this.root.className = 'screen';
  }

  show() {
    const s = this.accounts.session();
    if (!s) this.login(); else void this.careers();
  }

  // ------------------------------------------------------------ login
  login(error = '') {
    const known = Object.values(this.accounts.profiles()).sort((a, b) => b.createdAt - a.createdAt);
    this.root.innerHTML = `
      <div class="panel-card">
        <h1 class="logo">${GAME_NAME}</h1>
        <p class="sub">A cosy farm you share with friends</p>
        ${known.length ? `<div class="known">${known.map(p => `<button type="button" class="chip" data-user="${esc(p.name)}">${avatar(p.id, p.name)}</button>`).join('')}</div>` : ''}
        <form class="form" autocomplete="off">
          <label>Username<input name="user" maxlength="16" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="e.g. Yumpri" required></label>
          <label>4-digit PIN<input name="pin" class="pin" type="password" inputmode="numeric" pattern="\\d{4}" maxlength="4" placeholder="••••" required></label>
          <p class="err">${esc(error)}</p>
          <button class="primary big" type="submit">Log in / Sign up</button>
        </form>
        <p class="hint">New username? An account is created on this device. Your friends add you to their farm by this exact username.</p>
        <p class="foot">A Game by RTE · v${VERSION}</p>
      </div>`;
    const form = this.root.querySelector('form')!;
    const user = form.elements.namedItem('user') as HTMLInputElement;
    const pin = form.elements.namedItem('pin') as HTMLInputElement;
    this.root.querySelectorAll<HTMLButtonElement>('[data-user]').forEach(b => b.addEventListener('click', () => { user.value = b.dataset.user!; pin.focus(); }));
    pin.addEventListener('input', () => { pin.value = pin.value.replace(/\D/g, '').slice(0, 4); });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (!USERNAME_RE.test(user.value.trim())) return this.setErr('Username: 3–16 letters, numbers or _');
      if (!PIN_RE.test(pin.value)) return this.setErr('PIN must be exactly 4 digits');
      const r = await this.accounts.login(user.value, pin.value, true);
      if (!r.ok) { this.setErr(r.error); pin.value = ''; pin.focus(); return; }
      void this.careers(r.created ? `Welcome, ${user.value.trim()}! 🌻` : '');
    });
    if (!known.length) user.focus();
  }
  private setErr(t: string) { const e = this.root.querySelector('.err'); if (e) e.textContent = t; }

  // ------------------------------------------------------------ careers
  async careers(note = '') {
    const s = this.accounts.session();
    if (!s) return this.login();
    const me = this.accounts.get(s.profileId)!;
    // opened from a friend's invite link (?join=CODE): straight to Join a friend, the code filled in
    const invite = takeInvite();
    if (invite) return this.join(me, invite);
    let all: FarmMeta[] = [];
    try { all = await this.saves.list(); } catch { /* storage blocked */ }
    const mine = all.filter(m => canAccess(m, me.id));
    this.root.innerHTML = `
      <div class="panel-card wide">
        <div class="row-head">
          <div>${avatar(me.id, me.name)}</div>
          <button type="button" class="ghost" data-k="logout">🚪 Log out</button>
        </div>
        <h2>My farms</h2>
        ${note ? `<p class="note">${esc(note)}</p>` : ''}
        <div class="careers">
          ${mine.length ? mine.map(m => this.careerCard(m, me)).join('') : `<p class="empty">No farms yet. Start a new farm, or join a friend's.</p>`}
        </div>
        <div class="actions">
          <button type="button" class="primary big" data-k="new">🌱 New farm</button>
          <button type="button" class="big" data-k="join">🤝 Join a friend</button>
        </div>
        <div class="actions"><button type="button" data-k="import">📥 Import a farm file</button><button type="button" data-k="credits">🌟 Credits</button></div>
        <p class="store-note">💾 Saved in this browser. Export a backup now and then.</p>
        ${isIos() && !standalone() && mine.length && !localStorage.getItem(IOS_TIP_KEY) ? `<p class="ios-tip">📲 <span>Add to Home Screen to keep your farm safe — Safari may clear sites you haven't opened for a while.</span><button type="button" data-k="tip">OK</button></p>` : ''}
      </div>`;
    this.root.querySelector('[data-k=tip]')?.addEventListener('click', e => { localStorage.setItem(IOS_TIP_KEY, '1'); (e.currentTarget as HTMLElement).parentElement!.remove(); });
    this.root.querySelector('[data-k=import]')!.addEventListener('click', () => void this.importFile(me));
    this.root.querySelector('[data-k=credits]')!.addEventListener('click', () => void playCredits(document.body, [me.id, ...mine.flatMap(m => [m.owner, ...m.members])]));
    this.root.querySelectorAll<HTMLButtonElement>('[data-export]').forEach(b => b.addEventListener('click', () => void this.exportFarm(b.dataset.export!)));
    this.root.querySelectorAll<HTMLButtonElement>('[data-backups]').forEach(b => b.addEventListener('click', () => void this.backups(b.dataset.backups!)));
    this.root.querySelectorAll<HTMLButtonElement>('[data-delete]').forEach(b => b.addEventListener('click', () => {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = b.dataset.mine ? 'Delete it everywhere?' : 'Remove from this phone?'; b.classList.add('danger'); return; }
      b.disabled = true; b.textContent = 'Deleting…';
      void this.hooks.remove(b.dataset.delete!).then(r => this.careers(r.msg));
    }));
    this.root.querySelector('[data-k=logout]')!.addEventListener('click', () => { this.accounts.logout(); this.login(); });
    this.root.querySelector('[data-k=new]')!.addEventListener('click', () => this.newCareer(me));
    this.root.querySelector('[data-k=join]')!.addEventListener('click', () => this.join(me));
    this.root.querySelectorAll<HTMLElement>('[data-play]').forEach(b => b.addEventListener('click', () => this.hooks.play(b.dataset.play!)));
  }

  private careerCard(m: FarmMeta, me: Profile) {
    const owner = m.owner === me.id;
    const farmers = [m.owner, ...m.members];
    return `<div class="career">
      <div class="career-main">
        <h3>${esc(m.name)}</h3>
        <p class="sub">Day ${m.day} · ⭐ ${m.level} · <i class="coin"></i>${fmt(m.money)} · ${owner ? '👑 Owner' : `Owner: ${esc(m.owner)}`}</p>
        <p class="sub">Played ${ago(m.savedAt)}${m.savedBy !== me.id ? ' by ' + esc(m.savedBy) : ''}${m.fields ? ` · ${m.fields} field${m.fields > 1 ? 's' : ''}` : ''}${m.ready ? ` · <b>🌾 ${m.ready} ready</b>` : ''}</p>
        <div class="farmers">${farmers.map(f => `<b title="${esc(f)}" style="background:${colourFor(f)}">${esc(f[0].toUpperCase())}</b>`).join('')}</div>
        <div class="career-actions">
          <button type="button" data-export="${esc(m.farmId)}">📤 Export</button>
          <button type="button" data-backups="${esc(m.farmId)}">🗂️ Backups</button>
          <button type="button" data-delete="${esc(m.farmId)}" ${owner ? 'data-mine="1"' : ''}>🗑️ ${owner ? 'Delete' : 'Remove'}</button>
        </div>
      </div>
      <button type="button" class="primary" data-play="${esc(m.farmId)}">Play</button>
    </div>`;
  }

  private async exportFarm(farmId: string) {
    try {
      const blob = await this.saves.load(farmId);
      if (!blob) throw new Error('missing');
      await shareOrDownload(await encodeFarm(blob), farmFileName(blob));
    } catch { void this.careers('Could not export that farm'); }
  }

  private async backups(farmId: string) {
    const [meta, bks] = await Promise.all([this.saves.load(farmId).catch(() => null), this.saves.backups(farmId).catch(() => [])]);
    const list = BACKUP_SLOTS.map(s => bks.find(b => b.slot === s)).filter(b => !!b);
    this.root.innerHTML = `
      <div class="panel-card">
        <h2>🗂️ Backups · ${esc(meta?.meta.name ?? 'Farm')}</h2>
        <p class="hint">Kept automatically: one from the start of each play session, one from within the last hour and one from the start of the latest game day. Restoring keeps your current save as a backup too.</p>
        <div class="menu-list">
          ${list.length ? list.map(b => `<div class="backup"><span>${SLOT_NAME[b.slot]}<small>Day ${b.blob.meta.day} · <i class="coin"></i>${fmt(b.blob.meta.money)} · saved ${ago(b.blob.wallClockSavedAt)}</small></span><button type="button" data-restore="${b.slot}">Restore</button></div>`).join('') : '<p class="note">No backups yet — they appear as you play.</p>'}
        </div>
        <div class="actions"><button type="button" data-k="back">Back</button></div>
      </div>`;
    this.root.querySelector('[data-k=back]')!.addEventListener('click', () => void this.careers());
    this.root.querySelectorAll<HTMLButtonElement>('[data-restore]').forEach(b => b.addEventListener('click', async () => {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again to restore'; return; }
      const err = await restoreBackup(this.saves, farmId, b.dataset.restore as never, Date.now());
      void this.careers(err ?? `Restored ${SLOT_NAME[b.dataset.restore!].replace(/^\S+ /, '').toLowerCase()} backup ✔️`);
    }));
  }

  private async importFile(me: Profile) {
    const bytes = await pickFarmFile();
    if (!bytes) return;
    let plan: ImportPlan | string;
    try { plan = await planImport(this.saves, await decodeFarm(bytes), me.id); } catch (e) { plan = (e as Error).message; }
    if (typeof plan === 'string') return void this.careers(plan);
    const p = plan;
    const done = async (useImported: boolean, msg: string) => { await applyImport(this.saves, p, useImported); void this.careers(msg); };
    if (p.relation === 'new') return void done(true, `📥 ${p.state.name} imported — tap Play`);
    if (p.relation === 'same') return void this.careers(`You already have this exact copy of ${p.state.name}`);
    const card = (label: string, b: { meta: FarmMeta; wallClockSavedAt: number }) =>
      `<small>${label}: Day ${b.meta.day} · <i class="coin"></i>${fmt(b.meta.money)} · saved ${ago(b.wallClockSavedAt)} by ${esc(b.meta.savedBy)}</small>`;
    const text = p.relation === 'newer' ? `This file is <b>newer</b> than the copy in this browser — it carries on from yours.`
      : p.relation === 'older' ? `This file is <b>older</b> than the copy in this browser. We suggest keeping yours.`
      : `This file and your copy have <b>each moved on separately</b>. Pick the one to keep playing.`;
    this.root.innerHTML = `
      <div class="panel-card reconcile">
        <h2>📥 ${esc(p.state.name)}</h2>
        <p>${text}</p>
        <p class="hint">The copy you don't pick is kept as a backup (🗂️ Backups), never deleted.</p>
        <div class="choice">
          <button type="button" class="${p.relation === 'older' ? '' : 'primary'}" data-k="theirs">Continue from the file<br>${card('File', p.blob)}</button>
          <button type="button" class="${p.relation === 'older' ? 'primary' : ''}" data-k="mine">Keep mine<br>${card('Yours', p.local!)}</button>
        </div>
      </div>`;
    this.root.querySelector('[data-k=theirs]')!.addEventListener('click', () => void done(true, `📥 Now playing the imported ${p.state.name}`));
    this.root.querySelector('[data-k=mine]')!.addEventListener('click', () => void done(false, 'Kept your copy — the file is in 🗂️ Backups'));
  }

  private newCareer(me: Profile) {
    this.root.innerHTML = `
      <div class="panel-card">
        <h2>🌱 New farm</h2>
        <form class="form">
          <label>Farm name<input name="name" maxlength="24" value="${esc(me.name)}'s Farm" required></label>
          <label>Difficulty
            <select name="diff">
              <option value="relaxed">Relaxed — start with 20 000 coins</option>
              <option value="standard" selected>Standard — 6 000 coins + small loan</option>
              <option value="tough">Tough — 2 000 coins + loan</option>
            </select>
          </label>
          <p class="hint">You'll be the owner 👑. Add friends by username from the in-game menu (☰ → Members).</p>
          <p class="err"></p>
          <div class="actions">
            <button type="button" data-k="back">Back</button>
            <button class="primary" type="submit">Start farming</button>
          </div>
        </form>
      </div>`;
    const form = this.root.querySelector('form')!;
    this.root.querySelector('[data-k=back]')!.addEventListener('click', () => void this.careers());
    form.addEventListener('submit', e => {
      e.preventDefault();
      const name = (form.elements.namedItem('name') as HTMLInputElement).value.trim();
      if (!name) return this.setErr('Give your farm a name');
      this.hooks.create(name, (form.elements.namedItem('diff') as HTMLSelectElement).value as Difficulty);
    });
  }

  private join(me: Profile, code = '') {
    this.root.innerHTML = `
      <div class="panel-card">
        <h2>🤝 Join a friend</h2>
        <p>Type the code your friend sees in their <b>🌐 Farmers</b> sheet — the code is the invitation: you join as <b>${esc(me.name)}</b>, even if nobody else is playing right now.</p>
        <form class="form" autocomplete="off">
          <label>Farm code<input name="code" class="code" maxlength="5" autocapitalize="characters" autocorrect="off" spellcheck="false" placeholder="RK4QZ" value="${esc(code)}"></label>
          <p class="status"></p>
          <p class="err"></p>
          <div class="actions">
            <button type="button" data-k="back">Back</button>
            <button class="primary" type="submit">Join</button>
          </div>
        </form>
        <p class="hint">You play on your friend's farm live; a copy is kept on this device too, so you can carry on alone later.</p>
      </div>`;
    const status = this.root.querySelector<HTMLElement>('.status')!, go = this.root.querySelector<HTMLButtonElement>('button[type=submit]')!;
    this.root.querySelector('[data-k=back]')!.addEventListener('click', () => { this.hooks.cancelJoin(); void this.careers(); });
    this.root.querySelector('form')!.addEventListener('submit', e => {
      e.preventDefault();
      const code = (this.root.querySelector('input[name=code]') as HTMLInputElement).value;
      this.setErr('');
      go.disabled = true;
      this.hooks.join(code, (text, err) => {
        if (err) { this.setErr(text); status.textContent = ''; go.disabled = false; } else status.textContent = text;
      });
    });
  }
}

/** The farm code from an invite link (?join=CODE), once: read, then taken out of the address bar. */
let inviteRead = false;
function takeInvite(): string {
  if (inviteRead) return '';
  inviteRead = true;
  try {
    const u = new URL(location.href), code = (u.searchParams.get('join') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    if (u.searchParams.has('join')) { u.searchParams.delete('join'); history.replaceState(null, '', u.pathname + u.search + u.hash); }
    return code;
  } catch { return ''; }
}

/** A link that opens the game on Join a friend with this farm code filled in. */
export function inviteLink(code: string): string {
  return `${location.origin}${location.pathname.replace(/[^/]*$/, '')}?join=${encodeURIComponent(code)}`;
}
