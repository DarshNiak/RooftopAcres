// DOM HUD (§21.2/§21.3): top bar, presence strip, camera buttons, bottom tab bar,
// context card for a selected field, toasts, and the ☰ menu.
import { GAME_NAME, STUDIO, VERSION } from '../config';
import { CROPS } from '../data/crops';
import { SEASONS, seasonOf, type Field, type GameState } from '../sim/state';
import { fmt } from '../render/world';
import { avatar, membersHtml } from './menu';
import type { Command } from '../sim/commands';

export interface HudActions {
  recenter(): void;
  rotate(dir: 1 | -1): void;
  zoom(f: number): void;
  closeCard(): void;
  /** Leave this career for the careers screen. */
  home(): void;
  logout(): void;
  /** Queue a command; resolves with an error message or null. */
  command(c: Command): Promise<string | null>;
}

const STATE_TEXT: Record<Field['state'], string> = {
  STUBBLE: 'Stubble — ready to cultivate', CULTIVATED: 'Cultivated — ready to sow', PLOUGHED: 'Ploughed — ready to sow',
  SOWN: 'Sown', GROW1: 'Sprouting', GROW2: 'Growing (leafy)', GROW3: 'Growing (ripening)', READY: 'Ready to harvest ✨',
  GRASS_SHORT: 'Grass (short)', GRASS_MID: 'Grass (growing)', GRASS_READY: 'Grass ready to mow',
};

const h = (tag: string, cls = '', html = '') => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};

export class Hud {
  root = h('div', 'hud');
  private money = h('span', 'stat money');
  private level = h('span', 'stat level');
  private clock = h('span', 'stat clock');
  private card = h('div', 'card');
  private toasts = h('div', 'toasts');
  private menu = h('div', 'sheet-backdrop');

  private strip = h('div', 'presence');

  constructor(private state: () => GameState, private me: string, private act: HudActions) {
    const top = h('div', 'topbar');
    const menuBtn = this.btn('☰', 'icon-btn', () => this.openMenu());
    menuBtn.setAttribute('aria-label', 'Menu');
    top.append(menuBtn, this.money, this.level, this.clock);

    const strip = this.strip;
    strip.append(h('span', 'farmers'));
    const tools = h('span', 'tools');
    tools.append(this.btn('📖', 'icon-btn', () => this.toast('Journal arrives with Presence (M7)')),
      this.btn('📷', 'icon-btn', () => this.toast('Photos arrive with the Album (M13)')));
    strip.append(tools);

    const cam = h('div', 'cambtns');
    cam.append(
      this.btn('＋', 'icon-btn', () => act.zoom(1.25)),
      this.btn('－', 'icon-btn', () => act.zoom(0.8)),
      this.btn('⌖', 'icon-btn', () => act.recenter()),
      this.btn('⟲', 'icon-btn', () => act.rotate(-1)),
      this.btn('⟳', 'icon-btn', () => act.rotate(1)),
    );

    const tabs = h('nav', 'tabbar');
    const soon: Record<string, string> = { Farm: 'M5', Market: 'M3', Build: 'M9', Orders: 'M5', Land: 'M5' };
    for (const [ico, name] of [['🏠', 'Farm'], ['🛒', 'Market'], ['🔨', 'Build'], ['📋', 'Orders'], ['🗺️', 'Land']]) {
      const b = this.btn(`<i>${ico}</i><span>${name}</span>`, 'tab', () => this.toast(`${name} screen is coming in ${soon[name]}`));
      tabs.append(b);
    }

    this.card.addEventListener('pointerdown', e => e.stopPropagation());
    this.root.append(top, strip, cam, this.card, tabs, this.toasts, this.menu);
    this.menu.addEventListener('click', e => { if (e.target === this.menu) this.menu.classList.remove('open'); });
    this.update();
    this.updateFarmers();
  }

  private btn(html: string, cls: string, fn: () => void) {
    const b = h('button', cls, html) as HTMLButtonElement;
    b.type = 'button';
    b.addEventListener('click', e => { e.stopPropagation(); fn(); });
    return b;
  }

  /** Farmers of this career in the presence strip (you first). */
  updateFarmers() {
    const s = this.state();
    const all = [s.owner, ...s.members];
    const list = [this.me, ...all.filter(f => f !== this.me)];
    const box = this.strip.querySelector('.farmers')!;
    box.innerHTML = list.slice(0, 4).map(f => avatar(f, f === this.me ? 'You' : f)).join('') + (list.length > 4 ? `<span class="avatar more">+${list.length - 4}</span>` : '');
  }

  update() {
    const s = this.state();
    this.money.innerHTML = `<i class="coin"></i>${fmt(s.money)}`;
    const need = 120;
    this.level.innerHTML = `⭐ Lv ${s.progression.level} <span class="bar"><span style="width:${Math.min(100, (s.progression.xp / need) * 100)}%"></span></span>`;
    const hh = Math.floor(s.clock.minute / 60), mm = Math.floor(s.clock.minute % 60);
    const season = SEASONS[seasonOf(s.clock.day)];
    this.clock.textContent = `☀ D${s.clock.day} ${season.slice(0, 3)} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }

  showField(f: Field | null) {
    if (!f) { this.card.classList.remove('open'); return; }
    const s = this.state();
    const ha = (f.rect.w * f.rect.h) / 10000;
    const locked = f.unlockLevel > s.progression.level;
    const crop = f.crop && f.crop !== 'grass' ? CROPS[f.crop].name : null;
    const soil = f.soil === 0 ? 'Average soil' : `Soil ${f.soil > 0 ? '+' : ''}${Math.round(f.soil * 100)}%`;
    let actions: string;
    if (f.owned) {
      actions = `<button class="primary" data-soon="Field work (cultivate, plough, sow) arrives in M1–M2">🚜 Work this field</button>`;
    } else if (locked) {
      actions = `<button disabled>🔒 Unlocks at Farm Level ${f.unlockLevel}</button>`;
    } else {
      actions = `<button class="primary" data-soon="Buying land arrives in M5">Buy for <i class="coin"></i>${fmt(f.price)}</button>`;
    }
    this.card.innerHTML = `
      <div class="grip"></div>
      <div class="card-head">
        <div><h2>Field ${f.num}</h2><p class="sub">${f.rect.w} × ${f.rect.h} m · ${ha.toFixed(2)} ha · ${soil}</p></div>
        <button class="icon-btn close" aria-label="Close">✕</button>
      </div>
      <p class="state">${f.owned ? '🏡 Ours' : '🧑‍🌾 Neighbour’s field'} · ${STATE_TEXT[f.state]}${crop ? ' · ' + crop : ''}</p>
      <div class="actions">${actions}</div>`;
    this.card.querySelector('.close')!.addEventListener('click', () => this.act.closeCard());
    this.card.querySelectorAll<HTMLButtonElement>('[data-soon]').forEach(b => b.addEventListener('click', () => this.toast(b.dataset.soon!)));
    this.card.classList.add('open');
  }

  toast(text: string) {
    const t = h('div', 'toast', text);
    this.toasts.append(t);
    while (this.toasts.children.length > 3) this.toasts.firstElementChild!.remove();
    setTimeout(() => t.classList.add('out'), 2300);
    setTimeout(() => t.remove(), 2700);
  }

  private openMenu() {
    const s = this.state();
    const owner = s.owner === this.me;
    this.menu.innerHTML = `
      <div class="sheet">
        <h2>${s.name}</h2>
        <p class="sub">Day ${s.clock.day} · ${owner ? '👑 Your farm' : 'Owner: ' + s.owner} · logged in as ${this.me}</p>
        <div class="menu-list">
          <button data-k="close" class="primary">▶ Back to the farm</button>
          <button data-k="members">👥 Farmers on this farm (${1 + s.members.length})</button>
          <button data-k="home">🏠 Home — switch career</button>
          <button data-k="help">❓ Controls</button>
          <button data-k="about">ℹ️ About this build</button>
          <button data-k="logout">🚪 Log out</button>
        </div>
        <p class="foot">${GAME_NAME} · A Game by RTE · v${VERSION}</p>
      </div>`;
    const back = '<button data-k2="back" class="primary">Back</button>';
    this.menu.querySelectorAll<HTMLButtonElement>('[data-k]').forEach(b => b.addEventListener('click', () => {
      const k = b.dataset.k;
      const list = this.menu.querySelector('.menu-list')!;
      if (k === 'close') this.menu.classList.remove('open');
      if (k === 'home') this.act.home();
      if (k === 'logout') this.act.logout();
      if (k === 'members') { this.openMembers(); return; }
      if (k === 'help') list.innerHTML = this.helpHtml() + back;
      if (k === 'about') list.innerHTML = `<p>${STUDIO}.<br>Milestone M0: the valley map, camera, accounts and careers. Fields, machines and harvests arrive in the next milestones.</p>${back}`;
      this.menu.querySelector('[data-k2]')?.addEventListener('click', () => this.openMenu());
    }));
    this.menu.classList.add('open');
  }

  private openMembers(err = '') {
    const s = this.state();
    const sheet = this.menu.querySelector('.sheet')!;
    sheet.innerHTML = membersHtml(s.owner, s.members, this.me) + '<div class="menu-list"><button data-k2="back" class="primary">Back</button></div>';
    const e = sheet.querySelector('.err'); if (e) e.textContent = err;
    sheet.querySelector('[data-k2]')!.addEventListener('click', () => this.openMenu());
    sheet.querySelectorAll<HTMLButtonElement>('[data-remove]').forEach(b => b.addEventListener('click', async () => {
      const r = await this.act.command({ type: 'removeMember', by: this.me, user: b.dataset.remove! });
      this.updateFarmers(); this.openMembers(r ?? '');
    }));
    const form = sheet.querySelector('form');
    form?.addEventListener('submit', async ev => {
      ev.preventDefault();
      const input = form.querySelector('input')!;
      const user = input.value.trim().toLowerCase();
      const r = await this.act.command({ type: 'addMember', by: this.me, user });
      if (!r) this.toast(`${user} can now join this farm 🤝`);
      this.updateFarmers(); this.openMembers(r ?? '');
    });
    (sheet.querySelector('form input') as HTMLInputElement | null)?.focus();
  }

  private helpHtml() {
    const touch = document.body.classList.contains('touch');
    return touch
      ? `<ul class="help"><li><b>Drag</b> to look around</li><li><b>Pinch</b> to zoom · <b>double-tap</b> to zoom in</li><li><b>Tap</b> a field to see it</li><li>⟲ ⟳ rotate the view · ⌖ back to the farmyard</li></ul>`
      : `<ul class="help"><li><b>Drag</b> or <b>WASD / arrows</b> to pan</li><li><b>Mouse wheel</b> or <b>+ / −</b> to zoom</li><li><b>Click</b> a field to see it · <b>Esc</b> closes</li><li>⟲ ⟳ rotate the view · ⌖ back to the farmyard</li></ul>`;
  }
}
