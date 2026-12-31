// DOM HUD (§21.2/§21.3): top bar, presence strip, camera buttons, bottom tab bar,
// context card for a selected field, toasts, and the ☰ menu.
import { GRADES, GRADE_LOOKS } from '../render/grades';

/** Settings → Text size (§26: 90–130 %) */
const TEXT_SIZES = [[0.9, 'small'], [1, 'normal'], [1.15, 'large'], [1.3, 'largest']] as const;
import { toolOf } from '../sim/manual';
import { titleOf } from '../sim/titles';
import { grandpaName } from '../data/grandpa';
import { inRect } from '../data/map';
import { isParcel, quorum, teamLive, TEAM_NAME } from '../sim/team';
import { GAME_NAME, STUDIO, VERSION } from '../config';
import { CROPS, PLANTER_CROPS, SEEDER_CROPS } from '../data/crops';
import { GOODS, isGood, type GoodId } from '../data/goods';
import { TOW_FEE } from '../sim/mud';
import { SEASONS, seasonOf, type Field, type GameState } from '../sim/state';
import { WEATHER, weatherOn } from '../sim/weather';

const SEASON_HELLO = ['🌸 Spring is here — the snow melts and the flowers come back', '☀️ Summer! Long sunny days on the farm', '🍂 Autumn — the leaves are turning gold', '❄️ Winter — snow on the fields (crops grow slower)'];
import { fmt } from '../render/world';
import { avatar } from './menu';
import type { Command } from '../sim/commands';
import { FERT_PRICE, HOPPER_RATE, MACHINES, OP_NAME, OP_VERB, type OpKind } from '../data/machines';
import { expectedYield, planJob } from '../sim/jobs';
import { breakdown, fertInfo, ripeCrop } from '../sim/cells';
import { price } from '../sim/market';
import { daysToReady, GROWTH_PACES, paceOf } from '../sim/growth';
import { xpToNext } from '../sim/progression';
import { MarketSheet } from './market';
import { fleetSheet } from './fleet';
import { Panel, farmSheet, financeSheet, landSheet, progressSheet, shopSheet, type SheetActions, ordersSheet, siloSheet } from './sheets';
import { animalsSheet } from './animals';
import { productionSheet } from './production';
import { crewSheet } from './crew';
import { bookSheet } from './book';
import { ICON, STEER_LOCKS } from './drive';
import { applyHudHidden, hudHidden, onHudHidden, setHudHidden } from './hudhide';
import { albumSheet, type AlbumActions } from './album';
import { MILESTONE } from '../data/milestones';
import { goalPill, type PillAct } from './goals';
import { resale } from '../sim/economy';
import { applySettings, settings } from '../audio/core';
import { sfx } from '../audio/sfx';
import { opAllowed, resultState } from '../sim/fields';
import type { Job, Vehicle } from '../sim/state';
import type { CropId } from '../data/crops';
import type { AwaySummary } from '../sim/catchup';
import { ago, SLOT_NAME } from './files';
import { askNotify } from './notify';
import { journalSheet, lineOf, who, ago as agoW } from './journal';
import { unseen, type PEntry } from '../sim/presence';
import { isDark } from '../data/daylight';

export interface HudActions {
  /** the neighbour grandpa's tips from the start; the story cards again */
  guide(): void;
  story(): void;
  /** roll the credits (the farm's farmers as stars) */
  credits(): void;
  /** clear the browser's copy of the game and restart (erase: also this phone's farms and profiles) */
  fresh(erase: boolean): Promise<void>;
  /** the farmers & online sheet (🌐) */
  farmers(): void;
  /** sit beside the driver (M8.6) */
  ride(id: number): void;
  album: AlbumActions;
  recenter(): void;
  rotate(dir: 1 | -1): void;
  /** 🥽 put the farm on your table in a headset (Quest MR / VR) */
  headset(): void;
  zoom(f: number): void;
  closeCard(): void;
  /** Leave this career for the careers screen. */
  home(): void;
  logout(): void;
  /** Queue a command; resolves with an error message or null. */
  command(c: Command): Promise<string | null>;
  /** Follow a vehicle with the camera (null = stop following). */
  follow(vehicleId: number | null): void;
  /** Climb into the cab and drive by hand (§1a.2). */
  drive(vehicleId: number): void;
  /** Fly to a field and open its card. */
  showField(num: number): void;
  /** Fly to a machine and open its card. */
  showVehicle(id: number): void;
  showPlace(x: number, y: number): void;
  /** 🚜 Fleet (ui/fleet.ts): where the farmer is, and the machine the arrow points to */
  here(): { x: number; y: number } | null;
  navTo(id: number | null): void;
  navigating(): number | null;
  /** move and resize the on-screen driving controls */
  arrangeDrive(): void;
  /** draw the world again (a look setting changed) */
  redraw?(): void;
  /** open the team-job sheet (M8) */
  team?(): void;
  /** saves & backups (§19, M6) */
  saves: {
    lastSaved(): number;
    exportFarm(): Promise<void>;
    backups(): Promise<{ slot: string; savedAt: number; day: number; money: number }[]>;
    restore(slot: string): Promise<void>;
  };
}

/** "~4m 58s" */
export function eta(secs: number): string {
  const t = Math.max(1, Math.round(secs));
  return t < 60 ? `~${t}s` : `~${Math.floor(t / 60)}m ${String(t % 60).padStart(2, '0')}s`;
}

const OP_ICON: Record<OpKind, string> = { plough: '⛏️', cultivate: '〰️', sow: '🌱', fertilise: '🧪', harvest: '🌾' };
const SOW_CROPS: CropId[] = [...SEEDER_CROPS, ...PLANTER_CROPS];

/** Short status line of a job (§7.6). */
export function jobStatus(s: GameState, j: Job): string {
  const f = s.fields.find(f => f.id === j.fieldId);
  const t = s.vehicles.find(v => v.id === j.tractor);
  const i = s.vehicles.find(v => v.id === j.implement);
  const tool = i ? MACHINES[i.model].name.replace(/ \d.*$/, '').toLowerCase() : 'tool';
  switch (j.phase) {
    case 'drop': return 'Dropping the old tool in the yard';
    case 'hitch': return `${t ? MACHINES[t.model].name : 'Tractor'} is hitching the ${tool}`;
    case 'route': return j.contractor ? `${j.crop === 'strawberry' ? 'The picking crew' : 'Bill’s Harvest Co.'} is on the way to Field ${f?.num ?? '?'}` : `Driving to Field ${f?.num ?? '?'}`;
    case 'toSilo': return j.finished ? 'Taking the grain to the silo' : 'Tank full! Driving to the silo';
    case 'unload': return `Unloading into the silo · ${fmt(t?.tank?.litres ?? 0)} L left`;
    case 'return': return `Back to Field ${f?.num ?? '?'}`;
    case 'leave': return 'Bill heads home 👋';
    case 'manual': return t?.drive ? `✋ ${OP_VERB[j.kind][0].toUpperCase() + OP_VERB[j.kind].slice(1)} by hand · ${jobPct(j)}%` : `⏸ Paused at ${jobPct(j)}% — hop in to carry on`;
    case 'work': return `${OP_VERB[j.kind][0].toUpperCase() + OP_VERB[j.kind].slice(1)} · ${jobPct(j)}%${j.kind === 'harvest' && t?.tank ? ` · tank ${fmt(t.tank.litres)} L` : ''}`;
    default: return 'Parking at the field gate';
  }
}
export function jobPct(j: Job): number {
  if (j.finished || j.phase === 'exit' || j.phase === 'done' || j.phase === 'leave') return 100;
  return j.total ? Math.min(100, Math.floor((j.covered / j.total) * 100)) : 0;
}

const STATE_TEXT: Record<Field['state'], string> = {
  STUBBLE: 'Stubble — ready to cultivate', CULTIVATED: 'Cultivated — ready to sow', PLOUGHED: 'Ploughed — ready to sow',
  SOWN: 'Sown', GROW1: 'Sprouting', GROW2: 'Growing (leafy)', GROW3: 'Growing (ripening)', READY: 'Ready to harvest ✨',
  GRASS_SHORT: 'Grass (short)', GRASS_MID: 'Grass (growing)', GRASS_READY: 'Grass ready to mow',
};

/** colour chips for the field card's parts */
const SWATCH: Partial<Record<Field['state'], string>> = { STUBBLE: '#CDB77E', CULTIVATED: '#8A6A45', PLOUGHED: '#6B4A2E', SOWN: '#8A6A45' };

const esc = (s: string) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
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
  private journalBtn!: HTMLButtonElement;

  private strip = h('div', 'presence');
  /** buttons beside the farmer chips (journal, camera, and the co-op ones from main) */
  readonly tools = h('span', 'tools');
  private market: MarketSheet | null = null;
  private panel: Panel | null = null;
  /** the "next goal" pill (§1b): starter steps, then the pinned goal or "pick a goal" */
  private goalPill = h('button', 'unlockpill goalpill');
  private pillAct: PillAct = { k: 'goals' };
  private chips = h('div', 'jobchips');
  /** what the card shows: a field (in which mode) or a vehicle */
  private subject: { k: 'field'; id: number; mode: 'info' | 'confirm' } | { k: 'vehicle'; id: number } | null = null;
  private chipsKey = '';
  private shownMoney: number | null = null;
  private moneyAnim = 0;
  private lastSeason = -1;

  constructor(private state: () => GameState, private me: string, private act: HudActions) {
    const top = h('div', 'topbar');
    const menuBtn = this.btn('☰', 'icon-btn', () => this.openMenu());
    menuBtn.setAttribute('aria-label', 'Menu');
    top.append(menuBtn, this.money, this.level, this.clock);

    const strip = this.strip;
    strip.append(h('span', 'farmers'));
    const tools = this.tools;
    this.journalBtn = this.btn('📖', 'icon-btn journalbtn', () => this.openPanel('journal'));
    this.journalBtn.setAttribute('aria-label', 'Farm journal');
    // one eye hides the whole HUD (only the farmers online stay); tap again to bring it back
    const eye = this.btn('', 'icon-btn hudeye', () => setHudHidden(!hudHidden()));
    onHudHidden(() => { eye.innerHTML = hudHidden() ? ICON.eyeOff : ICON.eye; eye.setAttribute('aria-label', hudHidden() ? 'Show the buttons' : 'Hide the buttons'); eye.classList.toggle('on', hudHidden()); });
    tools.append(this.journalBtn,
      this.btn('📷', 'icon-btn', () => this.openPanel('album')));
    strip.append(tools);
    // the top row scrolls sideways by finger: done by hand because iOS Safari ignores native panning under the game's touch-action: none
    {
      let x0 = 0, s0 = 0, moved = false, last = 0, lastT = 0, vel = 0, raf = 0;
      strip.addEventListener('touchstart', e => {
        cancelAnimationFrame(raf);
        x0 = e.touches[0].clientX; s0 = strip.scrollLeft; moved = false; last = x0; lastT = e.timeStamp; vel = 0;
      }, { passive: true });
      strip.addEventListener('touchmove', e => {
        const x = e.touches[0].clientX, dx = x0 - x;
        if (Math.abs(dx) > 6) moved = true;
        if (moved) strip.scrollLeft = s0 + dx;
        const dt = e.timeStamp - lastT; if (dt > 0) vel = (last - x) / dt;
        last = x; lastT = e.timeStamp;
      }, { passive: true });
      const glide = () => { if (Math.abs(vel) < 0.02) return; strip.scrollLeft += vel * 16; vel *= 0.93; raf = requestAnimationFrame(glide); };
      strip.addEventListener('touchend', e => { if (moved && e.timeStamp - lastT < 80) glide(); }, { passive: true });
      // a swipe that began on a button must not also press it
      strip.addEventListener('click', e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
    }

    const cam = h('div', 'cambtns');
    cam.append(eye,
      this.btn('＋', 'icon-btn', () => act.zoom(1.25)),
      this.btn('－', 'icon-btn', () => act.zoom(0.8)),
      this.btn('⌖', 'icon-btn', () => act.recenter()),
      this.btn('⟲', 'icon-btn', () => act.rotate(-1)),
      this.btn('⟳', 'icon-btn', () => act.rotate(1)),
      this.xrBtn,
    );
    this.xrBtn.hidden = true;
    this.xrBtn.title = 'Put the farm on your table (headset)';
    this.xrBtn.setAttribute('aria-label', 'Headset view: put the farm on your table');

    const tabs = h('nav', 'tabbar');
    const open: Record<string, () => void> = {
      Farm: () => this.openPanel('farm'), Market: () => this.openMarket(), Shop: () => this.openPanel('shop'),
      Orders: () => this.openPanel('orders'), Land: () => this.openPanel('land'), Animals: () => this.openPanel('animals'), Plants: () => this.openPanel('production'), Crew: () => this.openPanel('crew'), Fleet: () => this.openPanel('fleet'),
    };
    for (const [ico, name] of [['🏠', 'Farm'], ['📈', 'Market'], ['🛒', 'Shop'], ['📋', 'Orders'], ['🗺️', 'Land'], ['🐾', 'Animals'], ['🏭', 'Plants'], ['🧑‍🌾', 'Crew'], ['🚜', 'Fleet']]) {
      const b = this.btn(`<i>${ico}</i><span>${name}</span>`, 'tab', open[name]);
      b.dataset.tab = name.toLowerCase();
      tabs.append(b);
    }
    this.money.addEventListener('click', () => this.openPanel('finance'));
    // the clock: today's and tomorrow's weather
    this.clock.addEventListener('click', () => {
      const st = this.state(), d = st.clock.day, a = weatherOn(st.farmId, d), b = weatherOn(st.farmId, d + 1);
      const grow = (w: string) => (w === 'rain' || w === 'drizzle' ? ' — crops grow 10% faster' : '');
      this.toast(`Today: ${WEATHER[a].icon} ${WEATHER[a].name}${grow(a)} · Tomorrow: ${WEATHER[b].icon} ${WEATHER[b].name}`);
    });
    this.clock.setAttribute('role', 'button');
    this.level.addEventListener('click', () => this.openPanel('progress'));
    this.money.setAttribute('role', 'button'); this.level.setAttribute('role', 'button');
    this.goalPill.addEventListener('click', e => { e.stopPropagation(); this.pillTap(); });
    strip.insertBefore(this.goalPill, tools);

    this.card.addEventListener('pointerdown', e => e.stopPropagation());
    this.chips.addEventListener('pointerdown', e => e.stopPropagation());
    this.root.append(top, strip, this.chips, cam, this.card, tabs, this.toasts, this.menu);
    this.menu.addEventListener('click', e => { if (e.target === this.menu) this.menu.classList.remove('open'); });
    this.update();
    this.updateFarmers();
    applyHudHidden();
  }

  /** 🥽 shown only where a headset can show the farm (showHeadset) */
  private xrBtn = this.btn('🥽', 'icon-btn xrbtn', () => this.act.headset());
  showHeadset(on: boolean) { this.xrBtn.hidden = !on; }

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
    // online together right now (§17.8): a green dot on their chip, and they come first
    const on = (s.online ?? []).length > 1 ? new Set(s.online) : new Set<string>();
    list.sort((a, b) => (a === this.me ? -2 : on.has(a) ? -1 : 0) - (b === this.me ? -2 : on.has(b) ? -1 : 0));
    // only "You" carries a name, so the strip stays one row beside the tools
    box.innerHTML = list.slice(0, 4).map(f => { const ti = titleOf(s, f); return avatar(f, f === this.me ? `You${ti ? ` ${ti.icon}` : ''}` : '').replace('class="avatar"', `class="avatar${f === this.me ? '' : ' mini'}${on.has(f) ? ' online' : ''}" title="${f}${ti ? ` · ${ti.icon} ${ti.name}` : ''}"`); }).join('') + (list.length > 4 ? `<span class="avatar more">+${list.length - 4}</span>` : '');
  }

  update() {
    const s = this.state();
    this.rollMoney(s.money);
    const need = xpToNext(s.progression.level);
    this.level.title = `Reputation ${s.progression.level} · ${s.progression.xp} / ${need}`;
    this.level.innerHTML = `⭐ ${s.progression.level} <span class="bar"><span style="width:${Math.min(100, (s.progression.xp / need) * 100)}%"></span></span>`;
    const hh = Math.floor(s.clock.minute / 60), mm = Math.floor(s.clock.minute % 60);
    const season = SEASONS[seasonOf(s.clock.day)];
    const wx = weatherOn(s.farmId, s.clock.day), night = isDark(s.clock.minute);
    const icon = night && (wx === 'sunny' || (wx === 'fog' && s.clock.minute > 720)) ? '🌙' : wx === 'fog' && s.clock.minute > 720 ? '⛅' : WEATHER[wx].icon;
    this.clock.textContent = `${icon} D${s.clock.day} ${season.slice(0, 3)} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    // a new season: say so once (not on the very first look at the farm)
    const si = seasonOf(s.clock.day);
    if (this.lastSeason >= 0 && si !== this.lastSeason) this.toast(SEASON_HELLO[si]);
    this.lastSeason = si;
    const gp = goalPill(s, this.me);
    if (this.goalPill.innerHTML !== gp.html) this.goalPill.innerHTML = gp.html;
    this.goalPill.className = `unlockpill goalpill ${gp.cls}`;
    this.pillAct = gp.act;
    this.money.classList.toggle('neg', s.money < 0);
    // the Farm tab wears a dot while today's tasks or chest are waiting
    const d = s.daily?.[this.me];
    const farmTab = this.root.querySelector<HTMLElement>('.tabbar [data-tab=farm]');
    farmTab?.classList.toggle('badge', !!d && (d.chest === 'ready' || d.tasks.some(t => !t.done)));
    farmTab?.classList.toggle('gift', d?.chest === 'ready');
    // the journal wears a count of friends' news and gifts waiting (§17.4)
    const news = unseen(s, this.me).length + (s.presence?.gifts.filter(g => g.to === this.me).length ?? 0);
    const label = news ? String(Math.min(news, 99)) : '';
    if (this.journalBtn.dataset.n !== label) { this.journalBtn.dataset.n = label; this.journalBtn.classList.toggle('news', !!news); }
  }

  private sheetActions(): SheetActions {
    return {
      command: c => this.act.command(c),
      toast: t => this.toast(t),
      showField: n => this.act.showField(n),
      showVehicle: id => this.act.showVehicle(id),
      showPlace: (x, y) => this.act.showPlace(x, y),
      open: (w, arg) => this.openPanel(w, arg),
      sound: n => sfx(n),
    };
  }
  /** Shop, Land, Finance, Goals ('progress'), Farm or Orders sheet (one at a time). */
  openPanel(which: 'shop' | 'land' | 'finance' | 'progress' | 'farm' | 'orders' | 'journal' | 'animals' | 'production' | 'crew' | 'book' | 'album' | 'silo' | 'market' | 'fleet', arg?: string) {
    if (which === 'market') { this.panel?.close(); this.openMarket(arg); return; }
    this.act.closeCard();
    this.panel?.close();
    const a = this.sheetActions(), done = () => { this.panel = null; };
    this.panel = which === 'shop' ? shopSheet(this.state, this.me, a, (arg as 'tractor') ?? 'tractor', done)
      : which === 'land' ? landSheet(this.state, this.me, a, done)
      : which === 'finance' ? financeSheet(this.state, this.me, a, done)
      : which === 'farm' ? farmSheet(this.state, this.me, a, done)
      : which === 'orders' ? ordersSheet(this.state, a, done)
      : which === 'silo' ? siloSheet(this.state, a, done)
      : which === 'animals' ? animalsSheet(this.state, this.me, a, done)
      : which === 'album' ? albumSheet(this.state, this.me, a, this.act.album, done)
      : which === 'book' ? bookSheet(this.state, this.me, a, done)
      : which === 'crew' ? crewSheet(this.state, this.me, a, done)
      : which === 'fleet' ? fleetSheet(this.state, this.me, { ...a, here: () => this.act.here(), guide: id => this.act.navTo(id), guiding: () => this.act.navigating() }, done)
      : which === 'production' ? productionSheet(this.state, this.me, a, done)
      : which === 'journal' ? journalSheet(this.state, this.me, a, () => { done(); this.markSeen(); }, (arg as 'notes') ?? 'journal')
      : progressSheet(this.state, this.me, a, done);
    this.root.append(this.panel.root);
    sfx('open_card');
  }

  /** Everything in the journal so far counts as seen by me. */
  /** Mark friends' news as read; resolves once the command has been applied. */
  async markSeen(): Promise<boolean> {
    const p = this.state().presence;
    if (!p || (p.seen[this.me] ?? 0) >= p.seq) return false;
    await this.act.command({ type: 'seen', by: this.me, upTo: p.seq });
    return true;
  }

  get cardSubject() { return this.subject; }

  private cardSound(open: boolean) {
    const was = this.card.classList.contains('open');
    if (open !== was) sfx(open ? 'open_card' : 'close_card');
  }

  showField(f: Field | null) {
    this.cardSound(!!f);
    if (!f) { this.subject = null; this.card.classList.remove('open'); return; }
    this.subject = { k: 'field', id: f.id, mode: 'info' };
    const s = this.state();
    const ha = (f.rect.w * f.rect.h) / 10000;
    const crop = f.crop && f.crop !== 'grass' ? CROPS[f.crop].name : null;
    const soil = f.soil === 0 ? 'Average soil' : `Soil ${f.soil > 0 ? '+' : ''}${Math.round(f.soil * 100)}%`;
    const job = s.jobs.find(j => j.fieldId === f.id);
    let actions = '', extra = '';
    if (f.owned || isParcel(s, f)) {
      // the field is worked from the machines (v0.44): the card only says how it is, patch by patch
      extra = this.fieldStatus(f);
      if (job) {
        extra = this.jobHtml(job) + extra;
        actions = `<button data-follow="${job.tractor}">🎥 Follow</button><button data-cancel="${job.id}">✋ Stop</button>`;
      } else if (planJob(s, 'harvest', f.id, undefined, undefined, true).ok) {
        // Bill is always there to hire; he is the first choice only while we have no harvester that can do it (§7.5)
        const own = planJob(s, 'harvest', f.id).ok;
        const berry = (f.cells ? ripeCrop(f).crop : f.crop) === 'strawberry';
        actions += `<button class="${own ? '' : 'primary'}" data-hire>${berry ? '🍓 Send the pickers' : '🤝 Hire Bill'}</button>`;
      }
      if (isParcel(s, f) && s.team) {
        const t = s.team, live = teamLive(s);
        extra = `<p class="note teamnote">🤝 Lent by the neighbours for <b>${TEAM_NAME[t.kind].name}</b> — the co-op pays fuel and seed. ${t.prep.length ? `${t.prep.map(k => OP_NAME[k]).join(', ')} any time (prep counts for you); ` : ''}${t.finale ? `${OP_NAME[t.finale].toLowerCase()} ${live ? '<b>now — the team is here!</b>' : `together Thu–Sun with ${quorum(s)} farmers online`}` : ''}.</p>` + extra;
        actions += `<button data-team>🏆 Team job</button>`;
      }
    } else {
      actions = `<button class="primary" data-buyfield="${f.id}">Buy for <i class="coin"></i>${fmt(f.price)}</button>`;
    }
    this.card.innerHTML = `
      <div class="grip"></div>
      <div class="card-head">
        <div><h2>Field ${f.num}</h2><p class="sub">${f.rect.w} × ${f.rect.h} m · ${ha.toFixed(2)} ha · ${soil}</p></div>
        <button class="icon-btn close" aria-label="Close">✕</button>
      </div>
      <p class="state">${f.owned ? '🏡 Ours' : '🧑‍🌾 Neighbour’s field'} · ${f.cells && breakdown(f).length > 1 ? 'Worked in parts' : STATE_TEXT[f.state] + (crop ? ' · ' + crop : '')}</p>
      ${extra}
      ${(s.presence?.notes ?? []).filter(n => !n.done && n.field === f.num).map(n => `<p class="note fieldnote">📌 ${who(n.by, this.me, true)}: “${esc(n.text)}”${n.claimedBy ? ` <small>· ${who(n.claimedBy, this.me)} is on it</small>` : ''}</p>`).join('')}
      <div class="actions">${actions}${f.owned ? '<button data-fnote>📌 Note</button>' : ''}</div>`;
    this.wireCard();
    this.card.querySelector('[data-fnote]')?.addEventListener('click', () => this.openPanel('journal', 'notes'));
    this.card.querySelector('[data-team]')?.addEventListener('click', () => { this.act.closeCard(); this.act.team?.(); });
    this.card.querySelector<HTMLButtonElement>('[data-drive]')?.addEventListener('click', e => { this.act.closeCard(); this.act.drive(Number((e.currentTarget as HTMLButtonElement).dataset.drive)); });
    this.card.querySelectorAll<HTMLButtonElement>('[data-op]').forEach(b => b.addEventListener('click', () => {
      if (b.dataset.why) { this.toast(b.dataset.why); return; }
      this.confirmJob(f, b.dataset.op as OpKind, (b.dataset.crop as CropId) || undefined);
    }));
    this.card.querySelector('[data-hire]')?.addEventListener('click', () => this.confirmJob(f, 'harvest', 'wheat', true));
    this.card.querySelector<HTMLButtonElement>('[data-buyfield]')?.addEventListener('click', async e => {
      const b = e.currentTarget as HTMLButtonElement;
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.innerHTML = `Sure? Buy for <i class="coin"></i>${fmt(f.price)}`; return; }
      const r = await this.act.command({ type: 'buyField', by: this.me, fieldId: f.id });
      if (r) { this.toast(r); return; }
      sfx('kaching');
      this.toast(`🎉 Field ${f.num} is ours!`);
      this.showField(this.state().fields.find(x => x.id === f.id) ?? null);
    });
    this.card.classList.add('open');
  }

  /** What the field is like now, patch by patch: each part's state and share, what grows and when it's ready, the grain to come. */
  private fieldStatus(f: Field): string {
    const s = this.state();
    const area = f.rect.w * f.rect.h;
    const NAME: Partial<Record<Field['state'], string>> = { STUBBLE: '🌾 Stubble', CULTIVATED: '🟫 Cultivated', PLOUGHED: '🟤 Ploughed' };
    const parts = breakdown(f);
    const rows = parts.map(b => {
      const m2 = Math.round(b.share * area);
      const name = NAME[b.state] ?? `${b.state === 'READY' ? '✨' : b.state.startsWith('GRASS') ? '🌿' : '🌱'} ${b.crop && b.crop !== 'grass' ? CROPS[b.crop].name : 'Grass'} · ${STATE_TEXT[b.state].split(' — ')[0].replace(' ✨', '').toLowerCase()}`;
      return `<li><span class="sw" style="background:${SWATCH[b.state] ?? (b.crop ? CROPS[b.crop].colour : '#8FCB62')}"></span><b>${name}</b><small>${Math.round(b.share * 100)}% · ${fmt(m2)} m²</small>${b.fert > 0 ? `<em class="fert">🧪 ${b.fert >= 0.98 ? 'fertilised' : Math.round(b.fert * 100) + '% fertilised'}</em>` : ''}</li>`;
    }).join('');
    // each crop sown: how far along, when it's ready
    const plants = (f.cells ? (f.plants ?? []).filter((p): p is NonNullable<typeof p> => !!p && p.n > 0) : f.crop && f.state !== 'STUBBLE' && f.state !== 'CULTIVATED' && f.state !== 'PLOUGHED'
      ? [{ crop: f.crop, growth: f.growth, day: f.sownDay ?? 0, by: f.sownBy, inSeason: f.inSeason, n: 1 }] : []);
    const grow = plants.map(p => {
      const pct = Math.floor(p.growth * 100), name = p.crop === 'grass' ? 'Grass' : CROPS[p.crop].name;
      if (p.growth >= 1) return `<p class="note">✨ ${name} is ripe${p.crop === 'grass' ? '' : ' — drive a harvester over it'}.</p>`;
      const d = daysToReady(s, { ...f, crop: p.crop, growth: p.growth }), mins = Math.ceil(d * 12 / s.settings.timeSpeed);
      const who = p.by ? ` · sown by ${p.by === this.me ? 'you' : p.by}, Day ${p.day}` : '';
      return `<div class="jobprog grow"><p>🌱 ${name} ${pct}% grown · ready in ~${mins < 60 ? mins + ' min' : (mins / 60).toFixed(1) + ' h'}${who}</p><span class="bar"><span style="width:${pct}%"></span></span></div>`;
    }).join('');
    const litres = Math.round(expectedYield(f));
    const grain = litres > 0 ? `<p class="note">🌾 About ${fmt(litres)} L of grain to come${f.perfect ? ' · ✨ Perfect +10%' : ''}.</p>` : '';
    // fertiliser (§5.2): where it is, what it adds, what spreading the rest would add
    const fi = fertInfo(f), main = plants.find(p => p.crop !== 'grass' && isGood(p.crop))?.crop;
    const worth = (l: number) => main ? ` (≈ <i class="coin"></i>${fmt(Math.round(l / 1000 * price(s, main as GoodId)))})` : '';
    const fcost = Math.round(fi.openM2 * HOPPER_RATE.spreader! * FERT_PRICE);
    const shop = s.vehicles.some(v => MACHINES[v.model].tool === 'spreader') ? '' : ' (buy a spreader in the 🛒 Shop)';
    const fert = (fi.share > 0 ? `<p class="note fertnote">🧪 Fertilised on <b>${Math.round(fi.share * 100)}%</b> of the field${fi.extraL >= 1 ? ` — <b>+${fmt(Math.round(fi.extraL))} L</b> of grain from it${worth(fi.extraL)}` : ' — +30% grain on what grows there'}.</p>` : '')
      + (fi.missedL >= 1 ? `<p class="note fertnote off">🧪 ${fi.share > 0 ? 'The rest isn’t' : 'Not'} fertilised — a spreader over the growing crop adds <b>+${fmt(Math.round(fi.missedL))} L</b>${worth(fi.missedL)} for about <i class="coin"></i>${fmt(fcost)} of fertiliser${shop}.</p>`
        : fi.share === 0 && fi.openM2 > 0 ? `<p class="note fertnote off">🧪 No fertiliser yet — spread it on the worked ground or the young crop for <b>+30% grain</b> (about <i class="coin"></i>${fmt(fcost)} here)${shop}.</p>` : '');
    const last = f.harvest && (!f.crop || f.state === 'STUBBLE') ? `<p class="note">🌾 Last harvest: ${fmt(f.harvest.litres)} L ${CROPS[f.harvest.crop].name.toLowerCase()} on Day ${f.harvest.day}${f.harvest.perfect ? ' · ✨ Perfect' : ''}${(f.harvest.fertL ?? 0) >= 1 ? ` · 🧪 ${fmt(f.harvest.fertL!)} L of it from fertiliser` : ''}</p>` : '';
    const how = `<p class="note how">🚜 Hitch a tool, drive onto the field and lower it — it works the ground under it, patch by patch. In the cab, 🧑‍🌾 Auto hands the rest to a hired driver.</p>`;
    return `<ul class="parts">${rows}</ul>${grow}${grain}${fert}${last}${how}`;
  }

  /** Job confirm sheet (§7.3): machines, ETA, cost, result, Go. */
  private confirmJob(f: Field, kind: OpKind, crop: CropId = 'wheat', contractor = false) {
    this.subject = { k: 'field', id: f.id, mode: 'confirm' };
    const s = this.state();
    const p = planJob(s, kind, f.id, kind === 'sow' ? crop : undefined, undefined, contractor);
    const tName = contractor ? (f.crop === 'strawberry' ? 'Berry Picking Crew' : 'Bill’s Harvest Co.') : p.tractor ? MACHINES[p.tractor.model].name : '—';
    const iName = p.implement && p.implement !== p.tractor ? MACHINES[p.implement.model].name : '';
    const res = kind === 'harvest' ? `≈ ${fmt(p.litres ?? 0)} L ${CROPS[f.crop ?? 'wheat'].name.toLowerCase()} into the silo` : kind === 'fertilise' ? 'Fertilised — 30% more grain at harvest' : STATE_TEXT[resultState(kind, crop)].split(' — ')[0];
    let crops = '';
    if (kind === 'sow') {
      crops = `<div class="chips">${SOW_CROPS.map(c => {
        const d = CROPS[c];
        return `<button class="chip ${c === crop ? 'on' : ''}" data-crop="${c}"><span class="dot" style="background:${d.colour}"></span>${d.name}</button>`;
      }).join('')}</div>`;
    }
    this.card.innerHTML = `
      <div class="grip"></div>
      <div class="card-head">
        <div><h2>${OP_ICON[kind]} ${OP_NAME[kind]} Field ${f.num}</h2><p class="sub">${(f.rect.w * f.rect.h / 10000).toFixed(2)} ha → ${res}${kind === 'sow' ? ' · ' + CROPS[crop].name : ''}${p.resume ? ` · carrying on from ${jobPct(s.jobs.find(j => j.fieldId === f.id)!)}%` : ''}</p></div>
        <button class="icon-btn close" aria-label="Close">✕</button>
      </div>
      ${crops}
      <dl class="plan">
        <dt>🚜 Machines</dt><dd>${tName}${iName ? ' + ' + iName : ''}</dd>
        <dt>⏱ Takes</dt><dd>${p.eta ? eta(p.eta) : '—'}</dd>
        ${contractor
          ? `<dt>🤝 Fee</dt><dd>${fmt(p.fee ?? 0)} L <small>(${f.crop === 'strawberry' ? '30' : '25'}% of the crop, no coins)</small></dd>`
          : p.resume ? `<dt><i class="coin"></i> Cost</dt><dd>${fmt(p.cost)} <small>(driver only — fuel${kind === 'sow' ? ' and seed' : kind === 'fertilise' ? ' and fertiliser' : ''} paid when it began)</small></dd>`
          : `<dt><i class="coin"></i> Cost</dt><dd>${fmt(p.cost)}${p.seedCost || p.wage ? ` <small>(${[p.seedCost ? `${kind === 'fertilise' ? 'fertiliser' : 'seed'} ${fmt(p.seedCost)}` : '', `fuel ${fmt(p.runCost)}`, p.wage ? `driver ${fmt(p.wage)}` : ''].filter(Boolean).join(' + ')})</small>` : ' <small>fuel & wear</small>'}</dd>`}
      </dl>
      ${p.ok ? '' : `<p class="err">${p.error}</p>`}
      ${!contractor && p.tractor ? `<p class="note">🎮 Drive it yourself: <b>+25% ⭐ reputation</b> and a shot at ✨ Perfect.</p>` : ''}
      <div class="actions"><button data-back>Back</button>${!contractor && p.tractor ? `<button class="primary" data-selfdrive>🎮 Drive it</button><button data-go ${p.ok ? '' : 'disabled'}>🧑‍🌾 Auto</button>` : `<button class="primary" data-go ${p.ok ? '' : 'disabled'}>Go! 🚜</button>`}</div>`;
    this.wireCard();
    this.card.querySelectorAll<HTMLButtonElement>('[data-crop]').forEach(b => b.addEventListener('click', () => this.confirmJob(f, kind, b.dataset.crop as CropId)));
    this.card.querySelector('[data-back]')!.addEventListener('click', () => this.showField(f));
    this.card.querySelector('[data-selfdrive]')?.addEventListener('click', async () => {
      if (kind === 'sow' && p.implement) await this.act.command({ type: 'pickSeed', by: this.me, vehicle: p.implement.id, crop });
      this.act.closeCard();
      this.act.drive(p.tractor!.id);
    });
    this.card.querySelector('[data-go]')!.addEventListener('click', async () => {
      const r = await this.act.command(contractor
        ? { type: 'hireContractor', by: this.me, fieldId: f.id }
        : { type: 'startJob', by: this.me, kind, fieldId: f.id, crop: kind === 'sow' ? crop : undefined });
      if (r) { this.toast(r); return; }
      const st = this.state();
      const job = st.jobs.find(j => j.fieldId === f.id);
      this.toast(contractor ? `Bill’s Harvest Co. is on the way 🌾` : `${tName} is on it — ${OP_VERB[kind]} Field ${f.num} 🚜`);
      this.act.closeCard();
      if (job) this.act.follow(job.tractor);
      this.refresh();
    });
  }

  private jobHtml(j: Job): string {
    const s = this.state();
    const by = j.startedBy === this.me ? 'you' : j.startedBy;
    return `<div class="jobprog" data-job="${j.id}"><p>${jobStatus(s, j)} <small>· started by ${by}</small></p><span class="bar"><span style="width:${jobPct(j)}%"></span></span></div>`;
  }

  /** Vehicle card (§7.2): what it is, what it's doing, who drove it last. */
  showVehicle(v: Vehicle | null) {
    this.cardSound(!!v);
    if (!v) { this.subject = null; this.card.classList.remove('open'); return; }
    this.subject = { k: 'vehicle', id: v.id };
    const s = this.state();
    const m = MACHINES[v.model];
    const job = s.jobs.find(j => j.tractor === v.id || j.implement === v.id);
    const other = v.implement !== undefined ? s.vehicles.find(x => x.id === v.implement) : v.attachedTo !== undefined ? s.vehicles.find(x => x.id === v.attachedTo) : undefined;
    const tank = v.tank && (m.tank ?? 0) < 1e8 ? ` · tank ${fmt(v.tank.litres)} / ${fmt(m.tank!)} L` : '';
    const spec = m.npc ? (m.kind === 'harvester' ? 'Contractor · keeps 25% of the crop' : 'Delivery to town') : m.kind === 'harvester' ? `${m.hp} hp · ${m.width} m header${tank}` : m.kind === 'tractor' ? `${m.hp} hp · ${m.roadSpeed! * 3.6 | 0} km/h` : m.kind === 'pickup' ? `2.8 L turbo diesel · ${m.hp} hp · 500 Nm · 4×4 · tub ${fmt(m.capacity!)} L` : m.width ? `${m.width} m wide · needs ${m.hpNeeded} hp` : m.capacity ? `${fmt(m.capacity)} L` : '';
    const truck = s.trucks.find(t => t.vehicle === v.id);
    const errandTool = v.errand ? s.vehicles.find(x => x.id === v.errand!.implement) : undefined;
    const status = errandTool ? `Fetching the ${MACHINES[errandTool.model].name} to hitch it` : truck ? `Taking ${fmt(truck.litres)} L ${truck.good} to town · ${fmt(truck.coins)} coins on arrival` : job ? jobStatus(s, job) : v.attachedTo !== undefined ? 'Hitched' : v.drive ? `Driven by ${v.drive.by === this.me ? 'you' : v.drive.by}${v.rider ? ` · ${v.rider === this.me ? 'you ride along' : `${v.rider} rides along`}` : ''}` : 'Parked';
    const last = v.lastDriver ? ` · last driven by ${v.lastDriver === this.me ? 'you' : v.lastDriver}` : '';
    // which machine the Drive button climbs into: this one, or the tractor pulling this implement
    const cab = v.kind === 'tractor' || v.kind === 'harvester' || v.kind === 'pickup' ? v : v.attachedTo !== undefined ? s.vehicles.find(x => x.id === v.attachedTo) : undefined;
    const rideable = cab && cab.drive && cab.drive.by !== this.me && !cab.rider && (s.online ?? []).includes(this.me) ? cab.id : 0;
    const drivable = cab && !MACHINES[cab.model].npc && (!cab.drive || cab.drive.by === this.me) ? cab.id : 0;
    // hand it to a hired driver: a parked machine with a field tool on a field does the rest of it (M8.7, v0.44)
    const cabJob = cab ? s.jobs.find(j => j.tractor === cab.id) : undefined;
    const cabTool = cab && !MACHINES[cab.model].npc ? toolOf(s, cab) : undefined;
    const onField = !!cabTool && s.fields.some(f => inRect(cabTool.pos.x, cabTool.pos.y, f.rect) || inRect(cab!.pos.x, cab!.pos.y, f.rect));
    const autoable = cab && !cab.drive && !cab.errand && cabTool && MACHINES[cabTool.model].tool !== 'trailer' && !cabJob && onField ? cab.id : 0;
    // fetch a tool (M8.7): a free implement asks the nearest free tractor to come and hitch it; a tractor lists the free tools
    let fetchHtml = '';
    if (!m.npc && !v.drive && !v.errand && !job) {
      if ((v.kind === 'implement' || v.kind === 'trailer') && v.attachedTo === undefined) {
        fetchHtml = `<p class="sellrow"><button data-fetch="${v.id}">🔗 Hitch to a tractor</button></p>`;
      } else if (v.kind === 'tractor') {
        const seen = new Set<string>();
        const tools = s.vehicles.filter(i => (i.kind === 'implement' || i.kind === 'trailer') && i.attachedTo === undefined && i.id !== v.implement && !s.jobs.some(j => j.implement === i.id && j.phase !== 'manual') && (MACHINES[i.model].hpNeeded ?? 0) <= (m.hp ?? 0) && !seen.has(i.model) && (seen.add(i.model), true));
        if (tools.length) fetchHtml = `<div class="fetchrow"><small>🔗 Hitch:</small>${tools.slice(0, 6).map(i => `<button data-fetch="${i.id}" data-by="${v.id}">${MACHINES[i.model].name}</button>`).join('')}</div>`;
      }
    }
    this.card.innerHTML = `
      <div class="grip"></div>
      <div class="card-head">
        <div><h2>${m.name}</h2><p class="sub">${m.brand} · ${spec}</p></div>
        <button class="icon-btn close" aria-label="Close">✕</button>
      </div>
      <p class="state">${job ? '🚜' : '🅿️'} ${status}${last}</p>
      ${other ? `<p class="note">🔗 ${v.kind === 'tractor' ? 'Pulling' : 'Hitched to'} ${MACHINES[other.model].name}</p>` : ''}
      ${job ? this.jobHtml(job) : ''}
      ${(() => {
        // fill bar for anything that holds grain, seed or fertiliser
        const cap = m.npc ? 0 : m.tank ?? m.capacity ?? m.hopper ?? 0;
        if (!cap || cap >= 1e8) return '';
        const l = v.tank?.litres ?? (m.hopper ? cap : 0);
        const what = m.hopper ? (m.tool === 'spreader' ? '🧪 Fertiliser' : '🌱 Seed') : m.kind === 'trailer' || m.kind === 'pickup' ? `🛻 ${m.kind === 'pickup' ? 'In the tub' : 'Load'}${v.tank?.good && l > 0 ? ' · ' + GOODS[v.tank.good].name.toLowerCase() : ''}` : `🌾 Grain tank${v.tank?.good && l > 0 ? ' · ' + GOODS[v.tank.good].name.toLowerCase() : ''}`;
        return `<div class="jobprog"><p>${what} — ${fmt(Math.round(l))} / ${fmt(cap)} L</p><span class="bar"><span style="width:${Math.min(100, (l / cap) * 100)}%"></span></span></div>`;
      })()}
      ${cab?.mud?.stuck ? `<p class="note">🪢 <b>Stuck in a mud hole.</b> It won’t come out on its own: bring another tractor and tow it out — or a neighbour will pull it out for ${fmt(TOW_FEE)} coins.</p><p class="sellrow"><button data-calltow="${cab.id}">📞 Call a neighbour · ${fmt(TOW_FEE)}</button></p>` : ''}
      <div class="actions">${drivable ? `<button class="primary" data-drive="${drivable}">🎮 ${job || v.errand ? 'Take it manual' : 'Drive'}</button>` : ''}${autoable ? `<button data-auto="${autoable}">🧑‍🌾 Auto-work this field</button>` : ''}${rideable ? `<button class="primary" data-ride="${rideable}">🧑‍🤝‍🧑 Ride along</button>` : ''}<button class="${drivable ? '' : 'primary'}" data-follow="${job ? job.tractor : v.attachedTo ?? v.id}">🎥 Follow</button>${job ? `<button data-cancel="${job.id}">✋ Stop</button>` : ''}${v.errand ? `<button data-stoperr="${v.id}">✋ Stop</button>` : ''}</div>
      ${fetchHtml}
      ${!m.npc && !job && !v.drive ? `<p class="sellrow"><button class="linkish" data-sellm="${v.id}">Sell to the dealer for <i class="coin"></i>${fmt(resale(v.model))}</button></p>` : ''}`;
    this.wireCard();
    this.card.classList.add('open');
  }

  private wireCard() {
    this.card.querySelector('.close')?.addEventListener('click', () => this.act.closeCard());
    this.card.querySelectorAll<HTMLButtonElement>('[data-soon]').forEach(b => b.addEventListener('click', () => this.toast(b.dataset.soon!)));
    this.card.querySelectorAll<HTMLButtonElement>('[data-follow]').forEach(b => b.addEventListener('click', () => { this.act.follow(Number(b.dataset.follow)); this.act.closeCard(); }));
    this.card.querySelectorAll<HTMLButtonElement>('[data-cancel]').forEach(b => b.addEventListener('click', () => void this.cancel(Number(b.dataset.cancel))));
    this.card.querySelectorAll<HTMLButtonElement>('[data-drive]').forEach(b => b.addEventListener('click', () => this.act.drive(Number(b.dataset.drive))));
    this.card.querySelector<HTMLButtonElement>('[data-calltow]')?.addEventListener('click', async e => {
      const b = e.currentTarget as HTMLButtonElement;
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = `Sure? ${fmt(TOW_FEE)} coins`; return; }
      const r = await this.act.command({ type: 'callTow', by: this.me, vehicle: Number(b.dataset.calltow) });
      if (r) this.toast(r);
    });
    this.card.querySelectorAll<HTMLButtonElement>('[data-auto]').forEach(b => b.addEventListener('click', async () => {
      const r = await this.act.command({ type: 'autoDrive', by: this.me, vehicle: Number(b.dataset.auto) });
      this.toast(r ?? '🧑‍🌾 A hired driver takes it from here');
      this.refresh(true);
    }));
    this.card.querySelectorAll<HTMLButtonElement>('[data-fetch]').forEach(b => b.addEventListener('click', async () => {
      const r = await this.act.command({ type: 'fetchTool', by: this.me, implement: Number(b.dataset.fetch), tractor: b.dataset.by ? Number(b.dataset.by) : undefined });
      this.toast(r ?? '🔗 On its way to hitch it');
      this.refresh(true);
    }));
    this.card.querySelectorAll<HTMLButtonElement>('[data-stoperr]').forEach(b => b.addEventListener('click', async () => {
      await this.act.command({ type: 'stopErrand', by: this.me, vehicle: Number(b.dataset.stoperr) });
      this.refresh(true);
    }));
    this.card.querySelectorAll<HTMLButtonElement>('[data-ride]').forEach(b => b.addEventListener('click', () => this.act.ride(Number(b.dataset.ride))));
    this.card.querySelector<HTMLButtonElement>('[data-sellm]')?.addEventListener('click', async e => {
      const b = e.currentTarget as HTMLButtonElement;
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again to sell'; b.classList.add('warn'); return; }
      const id = Number(b.dataset.sellm);
      const r = await this.act.command({ type: 'sellMachine', by: this.me, vehicle: id });
      if (r) { this.toast(r); return; }
      sfx('kaching');
      this.act.closeCard();
    });
  }

  private async cancel(jobId: number) {
    const r = await this.act.command({ type: 'cancelJob', by: this.me, jobId });
    const j = this.state().jobs.find(x => x.id === jobId);
    this.toast(r ?? (j ? `Stopped at ${jobPct(j)}% — the work so far is kept` : 'Job stopped'));
    this.refresh(true);
  }

  /** Called a few times a second: job chips + live parts of the card. */
  refresh(force = false) {
    const s = this.state();
    this.market?.refresh();
    this.panel?.refresh();
    const key = s.jobs.map(j => `${j.id}:${j.phase}:${jobPct(j)}`).join('|') + '#' + s.vehicles.map(v => `${v.errand?.phase ?? ''}${v.implement ?? ''}${v.drive?.by ?? ''}`).join(',');
    if (key !== this.chipsKey || force) {
      this.chipsKey = key;
      this.chips.innerHTML = s.jobs.map(j => {
        const f = s.fields.find(f => f.id === j.fieldId);
        return `<div class="jobchip" data-t="${j.tractor}"><b>${OP_ICON[j.kind]} ${OP_NAME[j.kind]} F${f?.num}</b><span>${j.phase === 'work' || j.phase === 'manual' ? jobPct(j) + '%' : jobStatus(s, j).split(' ')[0].toLowerCase() + '…'}</span><span class="bar"><span style="width:${jobPct(j)}%"></span></span><button data-x="${j.id}" aria-label="Stop">✕</button></div>`;
      }).join('');
      this.chips.querySelectorAll<HTMLElement>('.jobchip').forEach(c => c.addEventListener('click', e => {
        const x = (e.target as HTMLElement).closest('[data-x]') as HTMLElement | null;
        if (x) void this.cancel(Number(x.dataset.x));
        else this.act.follow(Number(c.dataset.t));
      }));
      // card
      const sub = this.subject;
      if (sub?.k === 'vehicle') this.showVehicle(s.vehicles.find(v => v.id === sub.id) ?? null);
      else if (sub?.k === 'field' && sub.mode === 'info') this.showField(s.fields.find(f => f.id === sub.id) ?? null);
    }
  }

  /** Money counter rolls to the new value (§23 Sell: "counter rolls with ka-ching"). */
  private rollMoney(target: number) {
    if (this.shownMoney === null || settings.reduceMotion) { this.shownMoney = target; this.money.innerHTML = `<i class="coin"></i>${fmt(target)}`; return; }
    if (target === this.shownMoney) return;
    const from = this.shownMoney, t0 = performance.now(), dur = Math.min(1200, 500 + Math.abs(target - from) / 4);
    cancelAnimationFrame(this.moneyAnim);
    const stepFn = (now: number) => {
      const p = Math.min(1, (now - t0) / dur), e = 1 - (1 - p) * (1 - p) * (1 - p);
      const v = Math.round(from + (target - from) * e);
      this.money.innerHTML = `<i class="coin"></i>${fmt(v)}`;
      this.money.classList.toggle('rolling', p < 1);
      if (p < 1) this.moneyAnim = requestAnimationFrame(stepFn); else this.shownMoney = target;
    };
    this.shownMoney = target;
    this.moneyAnim = requestAnimationFrame(stepFn);
  }

  /** Coins fly from a screen point into the wallet. */
  flyCoins(x: number, y: number, n: number) {
    const tgt = this.money.getBoundingClientRect();
    const tx = tgt.left + 14, ty = tgt.top + tgt.height / 2;
    for (let i = 0; i < n; i++) {
      const c = h('i', 'coin flycoin');
      const ox = (Math.random() - 0.5) * 60, oy = (Math.random() - 0.5) * 40;
      c.style.left = `${x + ox}px`; c.style.top = `${y + oy}px`;
      this.root.append(c);
      const delay = i * 55;
      setTimeout(() => {
        c.style.transform = `translate(${tx - x - ox}px, ${ty - y - oy}px) scale(0.7)`;
        c.style.opacity = '0.9';
      }, 30 + delay);
      setTimeout(() => { c.remove(); if (i % 3 === 0) sfx('coin', { gap: 0.03 }); this.money.classList.remove('bump'); void this.money.offsetWidth; this.money.classList.add('bump'); }, 30 + delay + 650);
    }
  }

  /** The goal pill was tapped: go where it points. */
  private pillTap() {
    const a = this.pillAct;
    if (a.k === 'field') this.act.showField(a.num);
    else if (a.k === 'market') this.openMarket();
    else if (a.k === 'shop') this.openPanel('shop', a.tab);
    else if (a.k === 'land') this.openPanel('land');
    else this.openPanel('progress');
  }

  /** Farm milestone (§1b): golden ring burst + banner — history, it unlocks nothing (§23). */
  milestone(id: string, coins: number, title?: string) {
    const m = MILESTONE[id];
    if (!m) return;
    const extra = [coins ? `+${fmt(coins)} 🪙` : '', title ? `🏷️ “${title}”` : ''].filter(Boolean).join(' · ');
    const o = h('div', 'levelup', `<div class="ring"></div><div class="banner">${m.icon} ${m.name}!<small>${m.text}${extra ? ` · ${extra}` : ''}</small></div>`);
    this.root.append(o);
    if (!settings.reduceMotion) { document.body.classList.add('shake'); setTimeout(() => document.body.classList.remove('shake'), 400); }
    setTimeout(() => o.remove(), 3200);
  }

  /** Reputation went up: a small note, no fanfare (it only sweetens daily rewards). */
  reputation(level: number) {
    this.toast(`⭐ Reputation ${level} — daily rewards +${Math.min(30, 3 * (level - 1))}%`);
    this.level.classList.remove('bump'); void this.level.offsetWidth; this.level.classList.add('bump');
  }

  toast(text: string) {
    const t = h('div', 'toast', text);
    this.toasts.append(t);
    while (this.toasts.children.length > 3) this.toasts.firstElementChild!.remove();
    setTimeout(() => t.classList.add('out'), 2300);
    setTimeout(() => t.remove(), 2700);
  }

  openMarket(good?: string) {
    this.act.closeCard();
    this.market = new MarketSheet(this.state, this.me, this.act, (t: string) => this.toast(t), () => { this.market = null; });
    this.root.append(this.market.root);
    this.market.show(good);
  }

  /** ☰ → Saves & backups: autosave status, export a .farm file, restore a backup (§19.3–19.4). */
  private async openSaves() {
    const list = this.menu.querySelector('.menu-list')!;
    const render = (bks: { slot: string; savedAt: number; day: number; money: number }[]) => {
      list.innerHTML = `
        <p class="note">💾 Saved automatically in this browser every 10 seconds — last save ${ago(this.act.saves.lastSaved())}.</p>
        <button data-s="export" class="primary">📤 Export save (.farm file)</button>
        <p class="hint">Keep a copy safe, or send it to a farmer friend: they open it with 📥 Import on their My Farms screen.</p>
        <h3>Backups</h3>
        ${bks.length ? bks.map(b => `<div class="backup"><span>${SLOT_NAME[b.slot] ?? b.slot}<small>Day ${b.day} · <i class="coin"></i>${fmt(b.money)} · saved ${ago(b.savedAt)}</small></span><button data-restore="${b.slot}">Restore</button></div>`).join('') : '<p class="note">No backups yet — they appear as you play.</p>'}
        <button data-k2="back" class="primary">Back</button>`;
      list.querySelector('[data-k2]')!.addEventListener('click', () => this.openMenu());
      list.querySelector('[data-s=export]')!.addEventListener('click', async () => {
        try { await this.act.saves.exportFarm(); this.toast('📤 Farm exported'); } catch { this.toast('Could not export the farm'); }
      });
      list.querySelectorAll<HTMLButtonElement>('[data-restore]').forEach(b => b.addEventListener('click', async () => {
        if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again to restore'; return; }
        b.disabled = true;
        await this.act.saves.restore(b.dataset.restore!);
      }));
    };
    render([]);
    const marker = list.querySelector('[data-s=export]');
    const bks = await this.act.saves.backups();
    if (marker?.isConnected) render(bks); // still on this page (not Back already)
  }

  /**
   * "While you were away…" (§4.4, §17.1): what the farm did by itself (catch-up) and what
   * friends did since I last looked, most personal first (thanks and gifts for me).
   */
  welcome(o: { summary?: AwaySummary; news: PEntry[]; replay?: () => void; onClose?: () => void }) {
    const s = this.state(), sum = o.summary, me = this.me;
    const lines: string[] = [];
    let coins = sum?.coins ?? 0;
    if (sum) {
      const hrs = sum.awayMs / 3_600_000;
      const away = hrs < 1 ? `${Math.round(sum.awayMs / 60000)} minutes` : hrs < 48 ? `${Math.round(hrs)} hour${Math.round(hrs) === 1 ? '' : 's'}` : `${Math.round(hrs / 24)} days`;
      lines.push(`🌙 You were away ${away} — ${sum.days < 1 ? `${Math.round(sum.days * 24)} game hours` : `${sum.days.toFixed(sum.days % 1 ? 1 : 0)} game day${sum.days === 1 ? '' : 's'}`} passed${sum.capped ? ' (the farm naps at most 3 days)' : ''}`);
      for (const j of sum.jobs) lines.push(`🚜 ${j.by === me ? 'Your' : `${j.by}’s`} ${OP_VERB[j.kind as OpKind] ?? j.kind} on Field ${j.field} ${j.done ? 'finished' : 'is still going'}`);
      if (sum.ready.length) lines.push(`🌾 Field${sum.ready.length > 1 ? 's' : ''} ${sum.ready.join(', ')} ${sum.ready.length > 1 ? 'are' : 'is'} ready to harvest`);
      const growing = s.fields.filter(f => f.owned && f.crop && f.growth < 1 && !sum.ready.includes(f.num)).length;
      if (growing) lines.push(`🌱 ${growing} field${growing > 1 ? 's' : ''} grew on`);
      if (sum.sold) lines.push(`🚚 Valley Freight paid <i class="coin"></i>${fmt(sum.sold)}`);
      if (sum.upkeep || sum.interest) lines.push(`🧾 Upkeep (half while away) −${fmt(sum.upkeep)}${sum.interest ? ` · loan interest −${fmt(sum.interest)}` : ''}`);
      for (const id of sum.milestones) { const m = MILESTONE[id]; if (m) lines.push(`${m.icon} Milestone: ${m.name}`); }
    }
    // friends: thanks and gifts for me first, then the farm's big moments, newest first
    const rank = (e: PEntry) => (e.k === 'thanks' && e.d.to === me) || (e.k === 'gift' && e.d.to === me) ? 0
      : ['harvest', 'weekGoal', 'milestone', 'join', 'buy', 'deliver', 'sale'].includes(e.k) ? 1 : 2;
    const news = o.news.slice().sort((a, b) => rank(a) - rank(b) || b.id - a.id);
    const MAX = 7;
    for (const e of news.slice(0, MAX)) { const l = lineOf(e, me); lines.push(`${l.icon} ${l.html}${e.w ? ` <small>· ${agoW(e.w)}</small>` : ''}`); }
    if (news.length > MAX) lines.push(`📖 +${news.length - MAX} more in the journal`);
    for (const e of o.news) if (e.k === 'sale' || e.k === 'deliver' || e.k === 'sellMachine' || e.k === 'chest') coins += e.d.coins ?? 0;
    for (const e of o.news) if (e.k === 'weekGoal') coins += e.d.reward ?? 0;
    const friends = [...new Set(o.news.map(e => e.who).filter(w => w !== me))];
    const el = h('div', 'sheet-backdrop open away');
    el.innerHTML = `<div class="sheet"><h2>While you were away…</h2>
      ${friends.length ? `<p class="sub">${friends.slice(0, 4).map(f => who(f, me, true)).join(', ')}${friends.length > 4 ? ` and ${friends.length - 4} more` : ''} ${friends.length > 1 ? 'were' : 'was'} on the farm 🌻</p>` : ''}
      <ul class="upcoming">${lines.map((l, i) => `<li style="animation-delay:${i * 0.25}s">${l}</li>`).join('')}</ul>
      ${coins ? `<p class="awaytotal">${coins >= 0 ? 'The farm earned' : 'The farm spent'} <b><i class="coin"></i>${fmt(Math.abs(coins))}</b> while you were away</p>` : ''}
      <div class="actions">${o.replay ? '<button data-k="replay">🔁 Replay</button>' : ''}${o.news.length ? '<button data-k="journal">📖 Journal</button>' : ''}</div>
      <button class="primary big" data-k="ok">▶ Back to farming</button></div>`;
    const close = () => { el.remove(); o.onClose?.(); };
    el.addEventListener('click', e => { if (e.target === el) close(); });
    el.addEventListener('pointerdown', e => e.stopPropagation());
    el.querySelector('[data-k=ok]')!.addEventListener('click', close);
    el.querySelector('[data-k=replay]')?.addEventListener('click', () => { el.remove(); o.replay!(); });
    el.querySelector('[data-k=journal]')?.addEventListener('click', () => { close(); this.openPanel('journal'); });
    this.root.append(el);
  }
  /** Kept for callers of the M6 card. */
  away(sum: AwaySummary) { this.welcome({ summary: sum, news: [] }); }

  private openMenu() {
    const s = this.state();
    const owner = s.owner === this.me;
    this.menu.innerHTML = `
      <div class="sheet">
        <h2>${s.name}</h2>
        <p class="sub">Day ${s.clock.day} · ${owner ? '👑 Your farm' : 'Owner: ' + s.owner} · logged in as ${this.me}</p>
        <div class="menu-list">
          <button data-k="close" class="primary">▶ Back to the farm</button>
          <button data-k="members">👥 Farmers & play together (${1 + s.members.length})</button>
          <button data-k="saves">💾 Saves & backups</button>
          <button data-k="settings">⚙️ Sound & settings</button>
          <button data-k="home">🏠 My farms</button>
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
      if (k === 'members') { this.menu.classList.remove('open'); this.act.farmers(); return; }
      if (k === 'settings') { this.openSettings(); return; }
      if (k === 'saves') { void this.openSaves(); return; }
      if (k === 'help') { list.innerHTML = this.helpHtml() + `<button data-k3="guide">👴 ${grandpaName(this.state().farmId)}’s tips again</button>` + back; list.querySelector('[data-k3]')!.addEventListener('click', () => { this.menu.classList.remove('open'); this.act.guide(); }); }
      if (k === 'about') list.innerHTML = `<p>${STUDIO}.<br>Now in 3D: sun and shadows, wheat swaying in the wind, day to starry night, machines with spinning wheels — plus engines, birdsong and music. Sound levels are in ⚙️ Sound & settings.</p><button data-k3="story">📜 Our story</button><button data-k3="credits">🌟 Credits</button>${back}`;
      if (k === 'about') list.querySelector('[data-k3=story]')!.addEventListener('click', () => { this.menu.classList.remove('open'); this.act.story(); });
      if (k === 'about') list.querySelector('[data-k3=credits]')!.addEventListener('click', () => { this.menu.classList.remove('open'); this.act.credits(); });
      this.menu.querySelector('[data-k2]')?.addEventListener('click', () => this.openMenu());
    }));
    this.menu.classList.add('open');
  }

  /** Sound & settings (§26, the parts that exist so far). */
  private openSettings() {
    const sheet = this.menu.querySelector('.sheet')!;
    const keep = sheet.querySelector('.settings') ? sheet.scrollTop : 0;
    requestAnimationFrame(() => { sheet.scrollTop = keep; });
    const s = this.state();
    const slider = (k: 'master' | 'music' | 'sfx' | 'ambience' | 'engines', label: string) =>
      `<label class="set-row"><span>${label}</span><input type="range" min="0" max="100" value="${Math.round(settings[k] * 100)}" data-vol="${k}"></label>`;
    const toggle = (k: 'muted' | 'haptics' | 'reduceMotion' | 'notify' | 'walk' | 'straight' | 'showFps' | 'fxAo' | 'fxBloom' | 'fxGrade' | 'fxTilt' | 'fxDrops' | 'cbSafe' | 'stickRight', label: string) =>
      `<label class="set-row toggle"><span>${label}</span><input type="checkbox" data-tog="${k}" ${settings[k] ? 'checked' : ''}></label>`;
    sheet.innerHTML = `<h2>⚙️ Sound & settings</h2>
      <div class="settings">
        ${slider('master', '🔊 Master')}${slider('music', '🎵 Music')}${slider('sfx', '✨ Effects')}${slider('ambience', '🐦 Ambience')}${slider('engines', '🚜 Engines')}
        ${toggle('muted', '🔇 Mute everything')}${toggle('haptics', '📳 Vibration (taps, and a knock at full steering lock)')}${toggle('walk', '🧑‍🌾 Walk around (your farmer on foot, with a joystick)')}${'Notification' in window ? toggle('notify', '🔔 Notifications while the game is in the background') : ''}
      </div>
      <h3>♿ Accessibility</h3>
      <p class="hint"><b>🔠 Text size</b> — menus, cards, tips and the names on the map. Only affects this device.</p>
      <div class="keeps">${TEXT_SIZES.map(([v, n]) => `<button type="button" class="chip ${Math.abs(settings.textScale - v) < 0.01 ? 'on' : ''}" data-ts="${v}"><span style="font-size:${Math.round(13 * v)}px">Aa</span><br><small>${n}</small></button>`).join('')}</div>
      <div class="settings">
        <label class="set-row"><span>🌙 Night darkness</span><input type="range" min="0" max="100" value="${Math.round(settings.nightDark * 100)}" data-night></label>
        ${toggle('reduceMotion', '🧘 Reduce motion: no screen shake, fewer sparkles, the camera keeps up at once')}
        ${toggle('cbSafe', '🎨 Colour-blind friendly farmer colours (names and initials always show too)')}
        ${toggle('stickRight', '🕹️ Walking joystick on the right')}
      </div>
      <h3>🎡 Steering</h3>
      <p class="hint">How far you turn the on-screen wheel from one side to the other. 720° is like a real tractor: precise, but you turn it a lot. Smaller turns are quicker. Only affects this device.</p>
      <div class="settings">${toggle('straight', '📏 Straight-line assist: holds a straight row while you plough, sow, spread or harvest by hand (let go of the wheel; turn it to take over)')}</div>
      <div class="keeps">${STEER_LOCKS.map(v => `<button type="button" class="chip ${settings.steerLock === v ? 'on' : ''}" data-lock="${v}">${v}°<br><small>${v === 90 ? 'twitchy' : v === 180 ? 'quick' : v === 360 ? 'normal' : 'real tractor'}</small></button>`).join('')}</div>
      <h3>✨ Graphics</h3>
      <p class="hint">Auto keeps the game smooth: when this phone struggles it first draws less grass and softer shadows, and only then lowers the sharpness — and brings them back when it can. Only affects this device.</p>
      <div class="keeps">${([['auto', '⚖️ Auto', 'smooth'], ['best', '💎 Best', 'full detail'], ['battery', '🔋 Battery', '30 fps, lighter']] as const).map(([v, n, d]) => `<button type="button" class="chip ${settings.graphics === v ? 'on' : ''}" data-gfx="${v}">${n}<br><small>${d}</small></button>`).join('')}</div>
      <div class="settings">${toggle('showFps', '📈 Show frame rate')}</div>
      <h3>🎬 Premium look</h3>
      <p class="hint">Extra polish for the picture. Each one can be switched off. On ⚖️ Auto they rest while this phone needs the speed (soft shading needs the most); 🔋 Battery turns them all off.</p>
      <div class="settings">${toggle('fxAo', '🌑 Soft shading where things meet')}${toggle('fxBloom', '✨ Glow on lamps, windows and sunsets')}${toggle('fxTilt', '🔍 Miniature blur (tilt-shift)')}${toggle('fxDrops', '💧 Raindrops on the screen when it rains')}</div>
      <p class="hint"><b>🎞️ Cinematic colour</b></p>
      <div class="keeps">${[['off', '⬜ Off', 'as drawn'] as const, ...GRADE_LOOKS.map(k => [k, GRADES[k].name, GRADES[k].note] as const)].map(([v, n, d]) => `<button type="button" class="chip ${(v === 'off' ? !settings.fxGrade : settings.fxGrade && settings.fxLook === v) ? 'on' : ''}" data-look="${v}">${n}<br><small>${d}</small></button>`).join('')}</div>
      <h3>🎮 Driving controls</h3>
      <p class="hint">Move the steering wheel, pedals, gearbox and buttons where your thumbs like them, and make them bigger or smaller. Saved on this device, separately for upright and sideways.</p>
      <div class="menu-list"><button data-arrange>✥ Arrange driving controls</button></div>
      <h3>🌱 How fast crops grow</h3>
      <p class="hint">${s.owner === this.me ? 'You decide for the whole farm. Crops already growing keep their progress.' : `Set by the farm’s owner (${s.owner}).`} Slower settings grow crops in real time, even while the game is closed.</p>
      <div class="keeps">${GROWTH_PACES.map(p => `<button type="button" class="chip ${paceOf(s) === p.v ? 'on' : ''}" data-pace="${p.v}" ${s.owner === this.me ? '' : 'disabled'}>${p.name}<br><small>${p.note}</small></button>`).join('')}</div>
      <h3>🧹 Fresh start</h3>
      <p class="hint">Clears the browser’s cache and cookies for the game and restarts it with the newest version — handy in the home-screen app, which has no refresh button. Your farms stay.</p>
      <div class="menu-list"><button data-fresh>🔄 Clear cache & restart</button></div>
      <p class="hint"><button class="linkish" data-erase>Erase everything on this phone…</button></p>
      <div class="menu-list"><button data-k2="back" class="primary">Back</button></div>`;
    sheet.querySelector('[data-arrange]')!.addEventListener('click', () => { this.menu.classList.remove('open'); this.act.arrangeDrive(); });
    sheet.querySelector<HTMLButtonElement>('[data-fresh]')!.addEventListener('click', async e => {
      const b = e.currentTarget as HTMLButtonElement;
      b.disabled = true; b.textContent = '🔄 Clearing… the game restarts in a moment';
      await this.act.fresh(false);
    });
    sheet.querySelector<HTMLButtonElement>('[data-erase]')!.addEventListener('click', async e => {
      const b = e.currentTarget as HTMLButtonElement;
      if (!b.dataset.sure) {
        b.dataset.sure = '1'; b.classList.add('warn');
        b.textContent = '⚠️ Tap again to erase all farms, profiles, photos and settings on this phone. Farms saved online come back when you sign in again; others are gone for good.';
        return;
      }
      b.disabled = true; b.textContent = 'Erasing… the game restarts in a moment';
      await this.act.fresh(true);
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-look]').forEach(b => b.addEventListener('click', () => {
      const v = b.dataset.look!;
      if (v === 'off') settings.fxGrade = false; else { settings.fxGrade = true; settings.fxLook = v; }
      applySettings(); this.openSettings();
    }));
    sheet.querySelectorAll<HTMLButtonElement>('[data-gfx]').forEach(b => b.addEventListener('click', () => {
      settings.graphics = b.dataset.gfx as 'auto'; applySettings(); this.openSettings();
    }));
    sheet.querySelectorAll<HTMLButtonElement>('[data-ts]').forEach(b => b.addEventListener('click', () => {
      settings.textScale = Number(b.dataset.ts); applySettings(); this.act.redraw?.(); this.openSettings();
    }));
    sheet.querySelector<HTMLInputElement>('[data-night]')!.addEventListener('input', e => {
      settings.nightDark = Number((e.target as HTMLInputElement).value) / 100; applySettings(); this.act.redraw?.();
    });
    sheet.querySelectorAll<HTMLButtonElement>('[data-lock]').forEach(b => b.addEventListener('click', () => {
      settings.steerLock = Number(b.dataset.lock); applySettings(); this.openSettings();
    }));
    sheet.querySelectorAll<HTMLButtonElement>('[data-pace]').forEach(b => b.addEventListener('click', async () => {
      const r = await this.act.command({ type: 'setGrowth', by: this.me, pace: Number(b.dataset.pace) });
      if (r) this.toast(r); else this.toast('🌱 Crop growth changed');
      this.openSettings();
    }));
    sheet.querySelectorAll<HTMLInputElement>('[data-vol]').forEach(i => i.addEventListener('input', () => {
      settings[i.dataset.vol as 'music'] = Number(i.value) / 100; applySettings();
    }));
    sheet.querySelectorAll<HTMLInputElement>('[data-vol]').forEach(i => i.addEventListener('change', () => sfx(i.dataset.vol === 'music' ? 'chime' : 'coin')));
    sheet.querySelectorAll<HTMLInputElement>('[data-tog]').forEach(i => i.addEventListener('change', () => {
      settings[i.dataset.tog as 'muted'] = i.checked; applySettings(); this.act.redraw?.();
      if (i.dataset.tog === 'notify' && i.checked) void askNotify().then(ok => {
        if (ok) return;
        i.checked = false; settings.notify = false; applySettings();
        this.toast('Notifications are blocked for this site in the browser');
      });
    }));
    sheet.querySelector('[data-k2]')!.addEventListener('click', () => this.openMenu());
  }

  private helpHtml() {
    const touch = document.body.classList.contains('touch');
    return touch
      ? `<ul class="help"><li><b>Drag</b> to look around</li><li><b>Pinch</b> to zoom · <b>double-tap</b> to zoom in</li><li><b>Tap</b> a field to work it, or a tractor to see it</li><li>⟲ ⟳ rotate the view · ⌖ back to the farmyard</li></ul>`
      : `<ul class="help"><li><b>Drag</b> or <b>WASD / arrows</b> to pan</li><li><b>Mouse wheel</b> or <b>+ / −</b> to zoom</li><li><b>Click</b> a field to see it · <b>Esc</b> closes</li><li>⟲ ⟳ rotate the view · ⌖ back to the farmyard</li></ul>`;
  }
}
