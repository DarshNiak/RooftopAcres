// Out-of-game screens: Login (username + 4-digit PIN) and Careers
// (my careers, new career, join a friend). Also the shared Members dialog.
import { GAME_NAME, VERSION } from '../config';
import { Accounts, PIN_RE, USERNAME_RE, colourFor, type Profile } from '../account/profiles';
import { canAccess, type FarmMeta, type SaveProvider } from '../save/store';
import type { Difficulty } from '../sim/state';
import { fmt } from '../render/world';

export interface MenuHooks {
  /** Open an existing career. */
  play(farmId: string): void;
  /** Create and open a new career. */
  create(name: string, difficulty: Difficulty): void;
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};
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
    let all: FarmMeta[] = [];
    try { all = await this.saves.list(); } catch { /* storage blocked */ }
    const mine = all.filter(m => canAccess(m, me.id));
    this.root.innerHTML = `
      <div class="panel-card wide">
        <div class="row-head">
          <div>${avatar(me.id, me.name)}</div>
          <button type="button" class="ghost" data-k="logout">🚪 Log out</button>
        </div>
        <h2>My careers</h2>
        ${note ? `<p class="note">${esc(note)}</p>` : ''}
        <div class="careers">
          ${mine.length ? mine.map(m => this.careerCard(m, me)).join('') : `<p class="empty">No careers yet. Start a new farm, or join a friend's.</p>`}
        </div>
        <div class="actions">
          <button type="button" class="primary big" data-k="new">🌱 New career</button>
          <button type="button" class="big" data-k="join">🤝 Join a friend</button>
        </div>
      </div>`;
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
        <p class="sub">Day ${m.day} · Lv ${m.level} · <i class="coin"></i>${fmt(m.money)} · ${owner ? '👑 Owner' : `Owner: ${esc(m.owner)}`}</p>
        <p class="sub">Played ${ago(m.savedAt)}${m.savedBy !== me.id ? ' by ' + esc(m.savedBy) : ''}</p>
        <div class="farmers">${farmers.map(f => `<b title="${esc(f)}" style="background:${colourFor(f)}">${esc(f[0].toUpperCase())}</b>`).join('')}</div>
      </div>
      <button type="button" class="primary" data-play="${esc(m.farmId)}">Play</button>
    </div>`;
  }

  private newCareer(me: Profile) {
    this.root.innerHTML = `
      <div class="panel-card">
        <h2>🌱 New career</h2>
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

  private join(me: Profile) {
    this.root.innerHTML = `
      <div class="panel-card">
        <h2>🤝 Join a friend</h2>
        <p>Ask the farm's owner to add <b>${esc(me.name)}</b> under ☰ → Members. Then enter the farm code they share when they open the farm to friends.</p>
        <form class="form">
          <label>Farm code<input name="code" class="code" maxlength="5" autocapitalize="characters" placeholder="RK4QZ"></label>
          <p class="err"></p>
          <div class="actions">
            <button type="button" data-k="back">Back</button>
            <button class="primary" type="submit">Join</button>
          </div>
        </form>
        <p class="hint">Live co-op over the internet arrives with the multiplayer milestone (M8). Your username is already set up for it.</p>
      </div>`;
    this.root.querySelector('[data-k=back]')!.addEventListener('click', () => void this.careers());
    this.root.querySelector('form')!.addEventListener('submit', e => { e.preventDefault(); this.setErr('Joining by code is coming in the multiplayer milestone (M8).'); });
  }
}

/** Members dialog content (owner can add / remove by exact username). */
export function membersHtml(owner: string, members: string[], me: string): string {
  const isOwner = owner === me;
  return `
    <h2>👥 Farmers</h2>
    <p class="sub">Only these usernames can open and join this farm.</p>
    <ul class="members">
      <li>${avatar(owner)} <span class="tag">👑 Owner</span></li>
      ${members.map(m => `<li>${avatar(m)} ${isOwner ? `<button type="button" class="ghost small" data-remove="${esc(m)}">Remove</button>` : ''}</li>`).join('')}
    </ul>
    ${isOwner ? `<form class="form inline" autocomplete="off">
      <input name="user" maxlength="16" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Friend's username">
      <button class="primary" type="submit">Add</button>
    </form><p class="err"></p>` : `<p class="hint">Only the owner (${esc(owner)}) can add farmers.</p>`}`;
}
