// M5 screens: Shop (machines), Land (fields), Finance (money, loan, upkeep) and
// Goals (pinned goal, suggestions, farm milestones — M5.9 §1b). They share the market sheet look.
// Nothing here is locked by level: money is the only gate.
import { goldUnlocked, GOLD_TROPHIES } from '../sim/team';
import { MACHINES, type MachineDef } from '../data/machines';
import { CROPS } from '../data/crops';
import { MILESTONE, MILESTONES } from '../data/milestones';
import { BOOK } from '../data/book';
import { bookDone } from '../sim/book';
import { goalInfo, goalLeft, sameGoal, suggestGoals, type Goal } from '../sim/goals';
import { stats } from '../sim/milestones';
import { CAT_NAME, LOAN_STEP, dailyUpkeep, farmValue, maxLoan, recentIncome, seasonInterest, type Cat } from '../sim/economy';
import { repMul, xpToNext } from '../sim/progression';
import { SEASONS, seasonOf, type GameState } from '../sim/state';
import type { Command } from '../sim/commands';
import { fmt } from '../render/world';
import { ShopPreview } from '../render/preview3d';
import { TASK_TEXT, chestReward } from '../sim/daily';
import { daysToReady } from '../sim/growth';
import { GOODS, GOOD_IDS, type GoodId } from '../data/goods';
import { used } from '../sim/market';
import { POIS } from '../data/map';
import { DROP_NAME, SELF_DELIVERY } from '../sim/deliveries';

const h = (tag: string, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const coin = '<i class="coin"></i>';

export interface SheetActions {
  command(c: Command): Promise<string | null>;
  toast(t: string): void;
  showField(num: number): void;
  showVehicle(id: number): void;
  showPlace(x: number, y: number): void;
  open(which: 'shop' | 'land' | 'finance' | 'progress' | 'farm' | 'orders' | 'journal' | 'animals' | 'production' | 'crew' | 'book' | 'album' | 'silo' | 'market' | 'fleet', arg?: string): void;
  sound(name: 'kaching' | 'error' | 'coin'): void;
}

/** A sheet that re-renders itself when what it shows changes. */
export class Panel {
  readonly root = h('div', 'sheet-backdrop open market panel');
  private sheet = h('div', 'sheet');
  private key = '';
  constructor(private html: () => string, private wire: (el: HTMLElement) => void, private onClose: () => void) {
    this.root.append(this.sheet);
    // the click of the tap that opened this sheet lands on its backdrop a moment later: don't let it close it
    const born = performance.now();
    this.root.addEventListener('click', e => { if (e.target === this.root && performance.now() - born > 350) this.close(); });
    this.root.addEventListener('pointerdown', e => e.stopPropagation());
    this.refresh(true);
  }
  private waiting = false;
  refresh(force = false) {
    // someone is typing in this sheet: redrawing would replace the box (on a phone the keyboard closes after
    // every letter) — catch up once they leave it
    const a = document.activeElement as HTMLElement | null;
    if (!force && a && this.sheet.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) {
      if (!this.waiting) { this.waiting = true; a.addEventListener('blur', () => setTimeout(() => { this.waiting = false; if (this.root.isConnected) this.refresh(); }, 300), { once: true }); }
      return;
    }
    const html = this.html();
    if (!force && html === this.key) return;
    this.key = html;
    const scroll = this.sheet.scrollTop;
    this.sheet.innerHTML = html;
    this.sheet.scrollTop = scroll;
    this.sheet.querySelector('.close')?.addEventListener('click', () => this.close());
    this.wire(this.sheet);
  }
  close() { this.root.remove(); this.onClose(); }
}

/** "✓ can buy" / "🐷 18 400 to go" — the shop's affordable vs saving-for mark (§1b). */
const afford = (s: GameState, price: number) => s.money >= price
  ? '<b class="ok">✓ can buy now</b>' : `<span class="saving">🐷 ${fmt(price - Math.max(0, s.money))} to go</span>`;
/** The pin button: make this the goal (or un-pin it). */
const pinBtn = (s: GameState, me: string, g: Goal) => {
  const on = sameGoal(s.goals?.[me], g);
  return `<button class="pin ${on ? 'on' : ''}" data-pin='${JSON.stringify(g)}' aria-label="${on ? 'Un-pin goal' : 'Pin as goal'}">${on ? '📌' : '🎯'}</button>`;
};
/** Wire every pin button in a sheet. */
function wirePins(el: HTMLElement, state: () => GameState, me: string, act: SheetActions, panel: () => Panel) {
  el.querySelectorAll<HTMLElement>('[data-pin]').forEach(b => b.addEventListener('click', async e => {
    e.stopPropagation();
    const g = JSON.parse(b.dataset.pin!) as Goal;
    const off = sameGoal(state().goals?.[me], g);
    const r = await act.command({ type: 'setGoal', by: me, goal: off ? null : g });
    if (r) { act.toast(r); return; }
    act.toast(off ? 'Goal un-pinned — you’re free to do anything 🌿' : `🎯 New goal: ${goalInfo(state(), g)?.name ?? ''}`);
    panel().refresh(true);
  }));
}

export const head = (title: string, sub: string) => `<div class="card-head"><div><h2>${title}</h2><p class="sub">${sub}</p></div><button class="icon-btn close" aria-label="Close">✕</button></div>`;

// ------------------------------------------------------------------ shop
type ShopTab = 'tractor' | 'harvester' | 'implement' | 'trailer';
// the Haulage tab: trailers, and the farm pickup with its own tub
const SHOP_TABS: [ShopTab, string][] = [['tractor', '🚜 Tractors'], ['implement', '🛠️ Tools'], ['harvester', '🌾 Harvesters'], ['trailer', '🛻 Haulage']];
const inTab = (m: MachineDef, t: ShopTab) => m.kind === t || (t === 'trailer' && m.kind === 'pickup');

function spec(m: MachineDef): string {
  if (m.kind === 'tractor') return `${m.hp} hp · ${Math.round(m.roadSpeed! * 3.6)} km/h`;
  if (m.kind === 'harvester') return `${m.width} m header · ${fmt(m.tank!)} L tank`;
  if (m.kind === 'trailer') return `${fmt(m.capacity!)} L · needs ${m.hpNeeded} hp`;
  if (m.kind === 'pickup') return `${m.hp} hp · 500 Nm · 6-speed auto · 4×4 · ${fmt(m.capacity!)} L tub`;
  return `${m.width} m · needs ${m.hpNeeded} hp${m.hopper ? ` · ${fmt(m.hopper)} L ${m.tool === 'spreader' ? 'fertiliser' : 'seed'}` : ''}`;
}

const KIND_ICON: Record<string, string> = { tractor: '🚜', harvester: '🌾', trailer: '🛻', pickup: '🛻', implement: '🛠️' };
const TOOL_NAME: Record<string, string> = { plough: 'Plough', cultivator: 'Cultivator', seeder: 'Seeder', harvester: 'Harvester', spreader: 'Spreader', mower: 'Mower', planter: 'Planter' };
function facts(m: MachineDef): [string, string][] {
  const out: [string, string][] = [];
  if (m.hp) out.push(['Power', m.kind === 'pickup' ? `${m.hp} hp (150 kW) at 3 400 rpm` : `${m.hp} hp`]);
  if (m.kind === 'pickup') out.push(['Engine', '2.8 L four-cylinder turbo diesel'], ['Torque', '500 Nm from 1 600 to 2 800 rpm'],
    ['Gearbox', '6-speed automatic · 2H, or 4L low range'], ['Top speed', '100 km/h (farm governor)'], ['Tub', `${fmt(m.capacity!)} L (about 750 kg of grain)`],
    ['Payload', '1 000 kg'], ['Weight', '2 100 kg'], ['Suspension', 'coil springs in front, leaf springs at the back']);
  if (m.kind === 'tractor' || m.kind === 'harvester') out.push(['Road speed', `${Math.round(m.roadSpeed! * 3.6)} km/h`]);
  if (m.kind === 'implement' && m.tool) out.push(['Type', TOOL_NAME[m.tool] ?? m.tool]);
  if (m.width) out.push([m.kind === 'harvester' ? 'Header' : 'Working width', `${m.width} m`]);
  if (m.tank) out.push(['Grain tank', `${fmt(m.tank)} L`]);
  if (m.kind === 'trailer' && m.capacity) out.push(['Capacity', `${fmt(m.capacity)} L`]);
  if (m.hopper) out.push([m.tool === 'spreader' ? 'Fertiliser tank' : 'Seed hopper', `${fmt(m.hopper)} L`]);
  if (m.kind !== 'tractor' && m.kind !== 'harvester' && m.hpNeeded) out.push(['Needs', `${m.hpNeeded} hp`]);
  out.push(['Length', `${m.length} m`], ['Upkeep', `${m.upkeep} / day`]);
  return out;
}

/** The vehicle store (FS-style): a rotating 3D model of the selected machine, its facts and price, and a strip of the others. */
export function shopSheet(state: () => GameState, me: string, act: SheetActions, tab: ShopTab = 'tractor', onClose = () => {}): Panel {
  let cur: ShopTab = tab;
  let sel = '';
  let confirm = '';
  let preview: ShopPreview | null = null;
  const pv = () => (preview ??= new ShopPreview());
  const listOf = () => Object.values(MACHINES).filter(m => !m.npc && m.price > 0 && inTab(m, cur)).sort((a, b) => a.price - b.price);
  const panel: Panel = new Panel(() => {
    const s = state();
    const list = listOf();
    if (!list.some(m => m.id === sel)) sel = (list.find(m => s.money >= m.price && !(m.gold && !goldUnlocked(s))) ?? list[0])?.id ?? '';
    const m = MACHINES[sel];
    const owned = (id: string) => s.vehicles.filter(v => v.model === id).length;
    const g = s.goals?.[me], gi = g && goalInfo(s, g);
    const strip = list.map(x => {
      const poor = s.money < x.price, n = owned(x.id);
      return `<button class="fscard shopitem ${x.id === sel ? 'sel' : ''} ${poor ? 'saving' : 'ok'}" data-sel="${x.id}"><img alt="" src="${pv().thumb(x.id)}"><b>${x.name}</b><small>${x.gold && !goldUnlocked(s) ? '🏆 Co-op Gold' : `${coin}${fmt(x.price)}`}${n ? ` · own ${n}` : ''}</small></button>`;
    }).join('');
    let detail = '';
    if (m) {
      const poor = s.money < m.price, n = owned(m.id), locked = m.gold && !goldUnlocked(s);
      const btn = locked ? `<button class="muted" disabled>🏆 ${s.trophies?.length ?? 0}/${GOLD_TROPHIES} trophies</button>` : confirm === m.id
        ? `<button class="primary buy" data-buy="${m.id}">Buy it!</button>`
        : `<button class="${poor ? 'muted' : 'primary'} buy" data-ask="${m.id}" ${poor ? 'data-poor="1"' : ''}>Buy ${coin}${fmt(m.price)}</button>`;
      detail = `<div class="fs-stage"><div class="pv-slot"></div>
        <div class="fs-info">
          <div class="fs-title"><div><small>${m.brand}</small><h3>${m.name}</h3></div>${pinBtn(s, me, { kind: 'machine', model: m.id })}</div>
          <dl class="fs-facts">${facts(m).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}${n ? `<dt>Owned</dt><dd><b>${n}</b></dd>` : ''}</dl>
          <div class="fs-buy">${locked ? 'Co-op Gold · unlocks after ' + GOLD_TROPHIES + ' team trophies' : afford(s, m.price)}${btn}</div>
        </div></div>`;
    }
    return `${head('🛒 Shop', `${coin}${fmt(s.money)}${gi ? ` · 🎯 ${gi.name}` : ''}`)}
      <div class="chips">${SHOP_TABS.map(([k, n]) => `<button class="chip ${k === cur ? 'on' : ''}" data-tab="${k}">${n}</button>`).join('')}</div>
      ${detail}
      <div class="fs-strip">${strip}</div>
      <p class="note">Everything is for sale from day one — buy what suits the farm you want. Tap a machine to look at it; 🎯 pins a goal to save for. New machines park in the farmyard; sell old ones from their card (half price back).</p>`;
  }, el => {
    const slot = el.querySelector<HTMLElement>('.pv-slot');
    if (slot && sel) {
      slot.append(pv().canvas);
      pv().show(sel, { w: Math.max(200, Math.round(slot.clientWidth || 320)), h: Math.max(130, Math.round(slot.clientHeight || 200)) });
    }
    const strip = el.querySelector<HTMLElement>('.fs-strip'), card = strip?.querySelector<HTMLElement>('.sel');
    if (strip && card) strip.scrollLeft = card.offsetLeft - (strip.clientWidth - card.offsetWidth) / 2;   // sideways only: never scrolls the sheet
    el.querySelectorAll<HTMLElement>('[data-tab]').forEach(b => b.addEventListener('click', () => { cur = b.dataset.tab as ShopTab; sel = ''; confirm = ''; panel.refresh(true); }));
    el.querySelectorAll<HTMLElement>('[data-sel]').forEach(b => b.addEventListener('click', () => { sel = b.dataset.sel!; confirm = ''; panel.refresh(true); }));
    el.querySelectorAll<HTMLElement>('[data-ask]').forEach(b => b.addEventListener('click', () => {
      if (b.dataset.poor) { act.toast('Not enough coins yet — 🎯 pin it as a goal, sell some crops or take a loan 🏦'); act.sound('error'); return; }
      confirm = b.dataset.ask!; panel.refresh(true);
    }));
    el.querySelectorAll<HTMLElement>('[data-buy]').forEach(b => b.addEventListener('click', async () => {
      const id = b.dataset.buy!;
      const r = await act.command({ type: 'buyMachine', by: me, model: id });
      confirm = '';
      if (r) { act.toast(r); panel.refresh(true); return; }
      act.sound('kaching');
      act.toast(`🎉 ${MACHINES[id].name} is ours! Parked in the farmyard 🅿️`);
      panel.refresh(true);
    }));
    wirePins(el, state, me, act, () => panel);
  }, () => { preview?.dispose(); preview = null; onClose(); });
  return panel;
}

// ------------------------------------------------------------------ land
export function landSheet(state: () => GameState, me: string, act: SheetActions, onClose = () => {}): Panel {
  let confirm = -1;
  const panel: Panel = new Panel(() => {
    const s = state();
    const mine = s.fields.filter(f => f.owned);
    const area = mine.reduce((a, f) => a + f.rect.w * f.rect.h, 0);
    const others = s.fields.filter(f => !f.owned).sort((a, b) => a.price - b.price);
    return `${head('🗺️ Land', `We farm ${mine.length} field${mine.length === 1 ? '' : 's'} · ${(area / 10000).toFixed(2)} ha`)}
      <div class="goods">${others.map(f => {
        const crop = f.crop && f.crop !== 'grass' && f.state.startsWith('GROW') ? ` · 🌾 ${CROPS[f.crop].name} growing` : f.state.startsWith('GRASS') ? ' · grass' : '';
        const btn = confirm === f.id
          ? `<button class="primary" data-buyf="${f.id}">Buy it!</button>`
          : `<button class="${s.money < f.price ? 'muted' : 'primary'}" data-askf="${f.id}">${coin}${fmt(f.price)}</button>`;
        return `<div class="good shopitem ${s.money < f.price ? 'saving' : ''}"><button class="mico chipbtn" data-show="${f.num}" aria-label="Show">📍</button>
          <span class="name">Field ${f.num}<small>${(f.rect.w * f.rect.h / 10000).toFixed(2)} ha · ${f.soil === 0 ? 'average soil' : `soil ${f.soil > 0 ? '+' : ''}${Math.round(f.soil * 100)}%`}${crop}</small><small>${afford(s, f.price)} · upkeep ${fmt(Math.round(f.rect.w * f.rect.h * 0.002))}/day</small></span>${pinBtn(s, me, { kind: 'field', fieldId: f.id })}${btn}</div>`;
      }).join('')}</div>
      <p class="note">Any field is for sale, near or far. 📍 shows it on the map, 🎯 pins it as a goal. Fields with a crop growing come with it!</p>`;
  }, el => {
    el.querySelectorAll<HTMLElement>('[data-show]').forEach(b => b.addEventListener('click', () => { panel.close(); act.showField(Number(b.dataset.show)); }));
    el.querySelectorAll<HTMLElement>('[data-askf]').forEach(b => b.addEventListener('click', () => {
      const f = state().fields.find(f => f.id === Number(b.dataset.askf))!;
      if (state().money < f.price) { act.toast('Not enough coins yet — 🎯 pin it as a goal, or a loan from the bank can help 🏦'); act.sound('error'); return; }
      confirm = f.id; panel.refresh(true);
    }));
    el.querySelectorAll<HTMLElement>('[data-buyf]').forEach(b => b.addEventListener('click', async () => {
      const id = Number(b.dataset.buyf);
      const r = await act.command({ type: 'buyField', by: me, fieldId: id });
      confirm = -1;
      if (r) { act.toast(r); panel.refresh(true); return; }
      const f = state().fields.find(f => f.id === id)!;
      act.sound('kaching');
      act.toast(`🎉 Field ${f.num} is ours!`);
      panel.close();
      act.showField(f.num);
    }));
    wirePins(el, state, me, act, () => panel);
  }, onClose);
  return panel;
}

// ------------------------------------------------------------------ finance
export function financeSheet(state: () => GameState, me: string, act: SheetActions, onClose = () => {}): Panel {
  const panel: Panel = new Panel(() => {
    const s = state();
    const u = dailyUpkeep(s);
    const days = s.finance?.days ?? [];
    const today = days.find(d => d.day === s.clock.day)?.cats ?? {};
    const seasonStart = s.clock.day - ((s.clock.day - 1) % 6);
    const season: Partial<Record<Cat, number>> = {};
    for (const d of days) if (d.day >= seasonStart) for (const [k, v] of Object.entries(d.cats)) season[k as Cat] = (season[k as Cat] ?? 0) + (v ?? 0);
    const rows = (c: Partial<Record<Cat, number>>) => {
      const e = Object.entries(c).filter(([, v]) => v).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
      if (!e.length) return '<p class="note">Nothing yet.</p>';
      const sum = e.reduce((a, [, v]) => a + (v ?? 0), 0);
      return `<dl class="plan">${e.map(([k, v]) => `<dt>${CAT_NAME[k as Cat]}</dt><dd class="${(v ?? 0) > 0 ? 'up' : 'down'}">${(v ?? 0) > 0 ? '+' : '−'}${fmt(Math.abs(v ?? 0))}</dd>`).join('')}<dt><b>Total</b></dt><dd class="${sum >= 0 ? 'up' : 'down'}"><b>${sum >= 0 ? '+' : '−'}${fmt(Math.abs(sum))}</b></dd></dl>`;
    };
    const last = days.slice(-12);
    const max = Math.max(1, ...last.map(d => Math.max(...Object.values(d.cats).map(v => Math.abs(v ?? 0)), 1)));
    const bars = last.map(d => {
      const inn = Object.values(d.cats).reduce((a, v) => a + Math.max(0, v ?? 0), 0);
      const out = Object.values(d.cats).reduce((a, v) => a + Math.max(0, -(v ?? 0)), 0);
      return `<span class="fbar"><i class="in" style="height:${Math.min(100, inn / max * 100)}%"></i><i class="out" style="height:${Math.min(100, out / max * 100)}%"></i><small>${d.day}</small></span>`;
    }).join('');
    const ml = maxLoan(s), fv = farmValue(s);
    return `${head('🏦 Finance', `${SEASONS[seasonOf(s.clock.day)]} · Day ${s.clock.day}`)}
      <div class="fin-top"><div><small>Money</small><b class="${s.money < 0 ? 'down' : ''}">${coin}${fmt(s.money)}</b></div><div><small>Loan</small><b>${fmt(s.loan)}</b></div></div>
      <div class="actions"><button data-loan="${LOAN_STEP}" ${s.loan + LOAN_STEP > ml ? 'disabled' : ''}>Borrow ${fmt(LOAN_STEP)}</button><button data-loan="-${LOAN_STEP}" ${s.loan < LOAN_STEP || s.money < LOAN_STEP ? 'disabled' : ''}>Repay ${fmt(LOAN_STEP)}</button></div>
      <p class="note">The bank lends up to <b>${fmt(ml)}</b> against this farm (¾ of land ${fmt(fv.land)} + machines ${fmt(fv.machines)}${fv.house ? ` + farmhouse ${fmt(fv.house)}` : ''}, plus twice the last 6 days’ income ${fmt(recentIncome(s))}) · interest 2% each season (${fmt(seasonInterest(s))} next) · no rush to repay.</p>
      <p class="note">🧾 Upkeep every morning at 06:00: machines ${fmt(u.machines)} + fields ${fmt(u.fields)}${u.plants ? ` + production ${fmt(u.plants)}` : ''}${u.crew ? ` + hired hands ${fmt(u.crew)}` : ''} = <b>${fmt(u.machines + u.fields + u.plants + u.crew)}</b></p>
      ${last.length ? `<div class="fbars">${bars}</div>` : ''}
      <h3>Today</h3>${rows(today)}
      <h3>This season</h3>${rows(season)}
      <p class="note">All time: earned ${coin}${fmt(s.finance?.life.in ?? 0)} · spent ${coin}${fmt(s.finance?.life.out ?? 0)}</p>`;
  }, el => {
    el.querySelectorAll<HTMLElement>('[data-loan]').forEach(b => b.addEventListener('click', async () => {
      const a = Number(b.dataset.loan);
      const r = await act.command({ type: 'loan', by: me, amount: a });
      if (r) { act.toast(r); return; }
      act.sound('coin');
      act.toast(a > 0 ? `🏦 Borrowed ${fmt(a)}` : `🏦 Repaid ${fmt(-a)} — well done!`);
      panel.refresh(true);
    }));
  }, onClose);
  return panel;
}

// ------------------------------------------------------------------ goals & milestones (§1b)
const SAVE_STEPS = [10000, 25000, 50000, 100000, 250000];

export function progressSheet(state: () => GameState, me: string, act: SheetActions, onClose = () => {}): Panel {
  const panel: Panel = new Panel(() => {
    const s = state();
    const g = s.goals?.[me], gi = g && goalInfo(s, g);
    let cur = '<p class="note">No goal pinned — farm however you like. Pin one below, or 🎯 anything in the Shop or Land list.</p>';
    if (g && gi) {
      const left = goalLeft(s, g), pct = Math.min(100, (1 - left / gi.cost) * 100);
      cur = `<div class="good shopitem goalnow"><span class="mico">${gi.icon}</span><span class="name">${gi.name}<small>${left > 0 ? `${coin}${fmt(left)} to go of ${fmt(gi.cost)}` : g.kind === 'save' ? 'Saved up! 🎉' : 'We can buy it now!'}</small>
        <span class="bar"><span style="width:${pct.toFixed(0)}%"></span></span></span>${left <= 0 && g.kind !== 'save' ? `<button class="primary" data-go='${JSON.stringify(g)}'>Buy…</button>` : '<span></span>'}<button data-clear>✕</button></div>`;
    }
    const sug = suggestGoals(s, me).map(x => {
      const i = goalInfo(s, x.goal)!;
      return `<div class="good shopitem"><span class="mico">${i.icon}</span><span class="name">${i.name}<small>${x.why} · ${afford(s, i.cost)}</small></span><span class="price">${coin}${fmt(i.cost)}</span>${pinBtn(s, me, x.goal)}</div>`;
    }).join('');
    const saves = SAVE_STEPS.filter(n => n > Math.max(0, s.money)).slice(0, 3)
      .map(n => `<button class="chip" data-pin='${JSON.stringify({ kind: 'save', amount: n })}'>🐷 ${fmt(n)}</button>`).join('');
    const done = (s.milestones ?? []).slice().reverse();
    const hist = done.map(r => { const m = MILESTONE[r.id]; return m ? `<li><b>${m.icon} ${m.name}</b> · ${m.text} <small>Day ${r.day}${r.by !== me ? ` · ${r.by}` : ''}${m.coins ? ` · +${fmt(m.coins)}` : ''}${m.title ? ` · 🏷️ “${m.title}”` : ''}</small></li>` : ''; }).join('');
    const ahead = MILESTONES.filter(m => !done.some(r => r.id === m.id)).slice(0, 3)
      .map(m => `<li class="ahead">${m.icon} ${m.name} <small>${m.text}</small></li>`).join('');
    const p = s.progression, need = xpToNext(p.level), st = stats(s);
    return `${head('🎯 Goals & milestones', `${s.title ? `🏷️ ${s.title} · ` : ''}${(st.workedM2 / 10000).toFixed(st.workedM2 < 100000 ? 2 : 0)} ha worked · ${fmt(st.soldL)} L sold`)}
      <button class="primary" data-book style="width:100%;margin:6px 0 0">📖 Farm Book · ${bookDone(s)} / ${BOOK.length} stamps</button>
      <h3>Our goal</h3>${cur}
      <h3>Ideas for this farm</h3><div class="goods">${sug}</div>
      <div class="chips">${saves}</div>
      <h3>Farm history</h3>${hist ? `<ul class="upcoming milestones">${hist}</ul>` : '<p class="note">Our story starts with the first harvest 🌾</p>'}
      ${ahead ? `<ul class="upcoming milestones">${ahead}</ul>` : ''}
      <p class="note">⭐ Reputation ${p.level} (${fmt(p.xp)} / ${fmt(need)}) — earned by farming, selling and daily tasks; it only sweetens daily rewards (+${Math.round((repMul(s) - 1) * 100)}%). Nothing in the valley is locked: money is the only gate.</p>`;
  }, el => {
    wirePins(el, state, me, act, () => panel);
    el.querySelector('[data-book]')?.addEventListener('click', () => act.open('book'));
    el.querySelector('[data-clear]')?.addEventListener('click', async () => { await act.command({ type: 'setGoal', by: me, goal: null }); panel.refresh(true); });
    el.querySelector<HTMLElement>('[data-go]')?.addEventListener('click', e => {
      const g = JSON.parse((e.currentTarget as HTMLElement).dataset.go!) as Goal;
      panel.close();
      if (g.kind === 'machine') act.open('shop', MACHINES[g.model].kind);
      else if (g.kind === 'field') act.showField(state().fields.find(f => f.id === g.fieldId)?.num ?? 1);
    });
  }, onClose);
  return panel;
}

// ------------------------------------------------------------------ farm / today (§1a.5)

/** Real minutes until game time `days` from now at the farm's clock speed (1 game day = 12 real min at 1×). */
const realMins = (s: GameState, days: number) => Math.ceil(days * 12 / s.settings.timeSpeed);
const mins = (m: number) => m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`;

/** What will be ready soon: the "Coming up" list (§1a.5). */
export function comingUp(s: GameState): string[] {
  const out: { t: number; text: string }[] = [];
  for (const f of s.fields) {
    if (!f.owned) continue;
    if (f.state === 'READY') out.push({ t: 0, text: `🌾 Field ${f.num} is ready to harvest now` });
    else if (f.crop && f.growth < 1 && (f.state === 'SOWN' || f.state.startsWith('GROW') || f.state.startsWith('GRASS'))) {
      const m = realMins(s, daysToReady(s, f));
      out.push({ t: m, text: `🌱 Field ${f.num} ${f.crop === 'grass' ? 'grass' : CROPS[f.crop].name.toLowerCase()} ready in ${mins(m)}` });
    } else if (f.state === 'STUBBLE' || f.state === 'PLOUGHED' || f.state === 'CULTIVATED') {
      out.push({ t: 1, text: `🚜 Field ${f.num} is waiting for you (${f.state === 'STUBBLE' ? 'plough it' : 'sow it'})` });
    }
  }
  for (const t of s.trucks) out.push({ t: 0.5, text: `🚚 ${fmt(t.coins)} coins on their way from town` });
  return out.sort((a, b) => a.t - b.t).slice(0, 5).map(x => x.text);
}

/** The farm's latest milestone (or its title) for the Farm sheet footer. */
function lastMilestone(s: GameState): string {
  const r = s.milestones?.[s.milestones.length - 1], m = r && MILESTONE[r.id];
  return m ? `${m.icon} Latest milestone: <b>${m.name}</b> (Day ${r.day})${s.title ? ` · 🏷️ ${s.title}` : ''}` : '🌾 Our first milestone is the first harvest';
}

export function farmSheet(state: () => GameState, me: string, act: SheetActions, onClose = () => {}): Panel {
  const panel: Panel = new Panel(() => {
    const s = state();
    const d = s.daily?.[me];
    const ev = s.event;
    const tasks = d ? d.tasks.map(t => `<div class="good shopitem task ${t.done ? 'done' : ''}"><span class="mico">${t.done ? '✅' : '◻️'}</span>
        <span class="name">${TASK_TEXT[t.kind](t.need)}<small>${t.need > 1 ? `${fmt(Math.floor(t.have))} / ${fmt(t.need)} · ` : ''}reward ${coin}${fmt(t.coins)} + ${t.xp} ⭐</small>
        ${t.need > 1 && !t.done ? `<span class="bar"><span style="width:${Math.min(100, t.have / t.need * 100)}%"></span></span>` : ''}</span><span></span><span></span></div>`).join('') : '<p class="note">Loading today’s tasks…</p>';
    const r = d ? chestReward(s, d.streak) : { coins: 0, xp: 0 };
    const chest = !d ? '' : d.chest === 'ready'
      ? `<button class="primary chestbtn" data-chest>🎁 Open today’s chest!</button>`
      : `<div class="chest ${d.chest}"><span>${d.chest === 'claimed' ? '🎉' : '🎁'}</span><p>${d.chest === 'claimed' ? 'Chest opened — a new one tomorrow!' : `Do all 3 tasks to open today’s chest: ${coin}${fmt(r.coins)} + ${r.xp} ⭐`}</p></div>`;
    const streak = d ? `<p class="streak">🔥 <b>${d.streak}-day streak</b>${d.streak > 1 ? ` · chest +${Math.min(7, d.streak) * 10}%` : ''}<small>${d.grace ? 'Grace day used — come back tomorrow to keep it' : 'Miss a day? One is forgiven 💛'}</small></p>` : '';
    const up = comingUp(s);
    return `${head('🏠 Today on the farm', `Day ${s.clock.day} · ${SEASONS[seasonOf(s.clock.day)]}`)}
      ${streak}
      ${ev ? `<p class="event">📣 <b>${ev.title}!</b> ${GOODS[ev.good].name} sells for <b>+${Math.round((ev.mul - 1) * 100)}%</b> all week</p>` : ''}
      <h3>Daily tasks</h3><div class="goods">${tasks}</div>
      ${chest}
      <h3>Coming up</h3>${up.length ? `<ul class="upcoming">${up.map(x => `<li>${x}</li>`).join('')}</ul>` : '<p class="note">All quiet — a good time to buy a new field!</p>'}
      <p class="note">${lastMilestone(s)}</p>`;
  }, el => {
    el.querySelector('[data-chest]')?.addEventListener('click', async () => {
      const r = await act.command({ type: 'claimChest', by: me });
      if (r) act.toast(r);
      panel.refresh(true);
    });
  }, onClose);
  return panel;
}

// ------------------------------------------------------------------ orders (§1a delivery runs)
export function ordersSheet(state: () => GameState, act: SheetActions, onClose = () => {}): Panel {
  const panel: Panel = new Panel(() => {
    const s = state();
    const trailer = s.vehicles.some(v => v.kind === 'trailer' || v.kind === 'pickup');
    return `${head('📋 Orders', 'Haul it there yourself for the best price')}
      <div class="goods">${(s.orders ?? []).map(o => {
        const have = s.storage[o.good] ?? 0;
        return `<div class="good shopitem"><button class="mico chipbtn" data-place="${o.drop}" aria-label="Show">📍</button>
          <span class="name">${o.who} · ${DROP_NAME[o.drop]}<small>${fmt(o.litres)} L ${GOODS[o.good].name.toLowerCase()} · we have ${fmt(have)} L${have >= o.litres ? ' ✅' : ''}</small></span>
          <span></span><span class="price">${coin}${fmt(o.coins)}<small>+${o.xp} ⭐</small></span></div>`;
      }).join('')}</div>
      <p class="note">${trailer
        ? '🛻 Hitch a trailer (or take the pickup), stop at the silo and tap 📦 Load, then drive to the place and tap 🤝 Deliver. No bumps = ⭐⭐⭐ and a bigger tip!'
        : '🛻 Buy a trailer in the 🛒 Shop to run deliveries.'}<br>Anything you drive to the Mill, Co-op or town without an order still sells for ${Math.round((SELF_DELIVERY - 1) * 100)}% over market.</p>
      ${trailer ? '' : '<div class="actions"><button class="primary" data-shop>🛒 Trailers</button></div>'}`;
  }, el => {
    el.querySelectorAll<HTMLElement>('[data-place]').forEach(b => b.addEventListener('click', () => {
      const p = POIS.find(p => p.kind === b.dataset.place)!;
      panel.close(); act.showPlace(p.rect.x + p.rect.w / 2, p.rect.y + p.rect.h / 2);
    }));
    el.querySelector('[data-shop]')?.addEventListener('click', () => act.open('shop', 'trailer'));
  }, onClose);
  return panel;
}

/** Tap the farmyard silo: every grain we have in it right now, in litres (and what is still in the machines). */
export function siloSheet(state: () => GameState, act: SheetActions, onClose = () => {}): Panel {
  const panel: Panel = new Panel(() => {
    const s = state();
    const full = used(s, 'silo'), cap = s.capacity.silo;
    const pct = Math.min(100, cap ? full / cap * 100 : 0);
    const row = (g: GoodId, l: number, sub: string) => `<button class="good shopitem" data-good="${g}"><span class="dot" style="background:${GOODS[g].colour}"></span>
      <span class="name">${GOODS[g].name}<small>${sub}</small></span><span></span><span class="price"><b>${fmt(l)} L</b></span></button>`;
    const inSilo = GOOD_IDS.filter(g => GOODS[g].store === 'silo' && (s.storage[g] ?? 0) >= 1).sort((a, b) => s.storage[b]! - s.storage[a]!);
    const inBarn = GOOD_IDS.filter(g => GOODS[g].store === 'root' && (s.storage[g] ?? 0) >= 1);
    const onBoard: Partial<Record<GoodId, number>> = {};
    for (const v of s.vehicles) if (v.tank?.good && v.tank.litres >= 1 && v.tank.good in GOODS) onBoard[v.tank.good as GoodId] = (onBoard[v.tank.good as GoodId] ?? 0) + v.tank.litres;
    const moving = (Object.keys(onBoard) as GoodId[]).sort((a, b) => onBoard[b]! - onBoard[a]!);
    return `${head('🏚️ Farm silo', `${fmt(full)} of ${fmt(cap)} L full · tap a grain to sell it`)}
      <div class="silo"><span>🏚️ Silo</span><span class="bar"><span style="width:${pct}%"></span></span><b>${fmt(full)} / ${fmt(cap)} L</b></div>
      <div class="goods">${inSilo.length ? inSilo.map(g => row(g, s.storage[g]!, `${Math.round(s.storage[g]! / (full || 1) * 100)}% of the silo`)).join('') : '<p class="note">The silo is empty — harvest a field, or unload a combine or trailer here 🌾</p>'}</div>
      ${inBarn.length ? `<h3>🥔 In the barn</h3><div class="goods">${inBarn.map(g => row(g, s.storage[g]!, 'root store')).join('')}</div>` : ''}
      ${moving.length ? `<h3>🚜 Still in machines</h3><div class="goods">${moving.map(g => row(g, onBoard[g]!, 'in combine tanks and trailers')).join('')}</div>` : ''}`;
  }, el => {
    el.querySelectorAll<HTMLElement>('[data-good]').forEach(b => b.addEventListener('click', () => { panel.close(); act.open('market', b.dataset.good); }));
  }, onClose);
  return panel;
}
