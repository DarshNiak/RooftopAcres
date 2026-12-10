// M5 screens: Shop (machines), Land (fields), Finance (money, loan, upkeep) and
// Progress (level, what the next levels unlock). They share the market sheet look.
import { MACHINES, type MachineDef } from '../data/machines';
import { CROPS } from '../data/crops';
import { nextUnlock, unlocksAt } from '../data/unlocks';
import { CAT_NAME, LOAN_STEP, dailyUpkeep, maxLoan, seasonInterest, type Cat } from '../sim/economy';
import { xpToNext } from '../sim/progression';
import { SEASONS, seasonOf, type GameState } from '../sim/state';
import type { Command } from '../sim/commands';
import { fmt } from '../render/world';
import { TASK_TEXT, chestReward } from '../sim/daily';
import { daysToReady } from '../sim/growth';
import { GOODS } from '../data/goods';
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
  open(which: 'shop' | 'land' | 'finance' | 'progress' | 'farm' | 'orders', arg?: string): void;
  sound(name: 'kaching' | 'error' | 'coin'): void;
}

/** A sheet that re-renders itself when what it shows changes. */
export class Panel {
  readonly root = h('div', 'sheet-backdrop open market panel');
  private sheet = h('div', 'sheet');
  private key = '';
  constructor(private html: () => string, private wire: (el: HTMLElement) => void, private onClose: () => void) {
    this.root.append(this.sheet);
    this.root.addEventListener('click', e => { if (e.target === this.root) this.close(); });
    this.root.addEventListener('pointerdown', e => e.stopPropagation());
    this.refresh(true);
  }
  refresh(force = false) {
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

const head = (title: string, sub: string) => `<div class="card-head"><div><h2>${title}</h2><p class="sub">${sub}</p></div><button class="icon-btn close" aria-label="Close">✕</button></div>`;

// ------------------------------------------------------------------ shop
type ShopTab = 'tractor' | 'harvester' | 'implement' | 'trailer';
const SHOP_TABS: [ShopTab, string][] = [['tractor', '🚜 Tractors'], ['implement', '🛠️ Tools'], ['harvester', '🌾 Harvesters'], ['trailer', '🛻 Trailers']];

function spec(m: MachineDef): string {
  if (m.kind === 'tractor') return `${m.hp} hp · ${Math.round(m.roadSpeed! * 3.6)} km/h`;
  if (m.kind === 'harvester') return `${m.width} m header · ${fmt(m.tank!)} L tank`;
  if (m.kind === 'trailer') return `${fmt(m.capacity!)} L · needs ${m.hpNeeded} hp`;
  return `${m.width} m · needs ${m.hpNeeded} hp`;
}

export function shopSheet(state: () => GameState, me: string, act: SheetActions, tab: ShopTab = 'tractor', onClose = () => {}): Panel {
  let cur: ShopTab = tab;
  let confirm = '';
  const panel: Panel = new Panel(() => {
    const s = state();
    const list = Object.values(MACHINES).filter(m => !m.npc && m.price > 0 && m.kind === cur).sort((a, b) => a.unlock - b.unlock || a.price - b.price);
    const owned = (id: string) => s.vehicles.filter(v => v.model === id).length;
    return `${head('🛒 Shop', `${coin}${fmt(s.money)} · Farm Level ${s.progression.level}`)}
      <div class="chips">${SHOP_TABS.map(([k, n]) => `<button class="chip ${k === cur ? 'on' : ''}" data-tab="${k}">${n}</button>`).join('')}</div>
      <div class="goods">${list.map(m => {
        const lock = m.unlock > s.progression.level;
        const poor = s.money < m.price;
        const n = owned(m.id);
        const btn = lock ? `<button disabled>🔒 Lv ${m.unlock}</button>` : confirm === m.id
          ? `<button class="primary" data-buy="${m.id}">Buy it!</button>`
          : `<button class="${poor ? 'muted' : 'primary'}" data-ask="${m.id}" ${poor ? 'data-poor="1"' : ''}>${coin}${fmt(m.price)}</button>`;
        return `<div class="good shopitem ${lock ? 'empty' : ''}"><span class="mico">${m.kind === 'tractor' ? '🚜' : m.kind === 'harvester' ? '🌾' : m.kind === 'trailer' ? '🛻' : '🛠️'}</span>
          <span class="name">${m.name}<small>${m.brand} · ${spec(m)}${n ? ` · <b>own ${n}</b>` : ''}</small></span><span class="price"><small>upkeep ${m.upkeep}/day</small></span>${btn}</div>`;
      }).join('')}</div>
      <p class="note">New machines park in the farmyard. Sell old ones from their card (half price back).</p>`;
  }, el => {
    el.querySelectorAll<HTMLElement>('[data-tab]').forEach(b => b.addEventListener('click', () => { cur = b.dataset.tab as ShopTab; confirm = ''; panel.refresh(true); }));
    el.querySelectorAll<HTMLElement>('[data-ask]').forEach(b => b.addEventListener('click', () => {
      if (b.dataset.poor) { act.toast('Not enough coins yet — sell some crops or take a loan 🏦'); act.sound('error'); return; }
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
  }, onClose);
  return panel;
}

// ------------------------------------------------------------------ land
export function landSheet(state: () => GameState, me: string, act: SheetActions, onClose = () => {}): Panel {
  let confirm = -1;
  const panel: Panel = new Panel(() => {
    const s = state();
    const mine = s.fields.filter(f => f.owned);
    const area = mine.reduce((a, f) => a + f.rect.w * f.rect.h, 0);
    const others = s.fields.filter(f => !f.owned).sort((a, b) => a.unlockLevel - b.unlockLevel || a.price - b.price);
    return `${head('🗺️ Land', `We farm ${mine.length} field${mine.length === 1 ? '' : 's'} · ${(area / 10000).toFixed(2)} ha`)}
      <div class="goods">${others.map(f => {
        const lock = f.unlockLevel > s.progression.level;
        const crop = f.crop && f.crop !== 'grass' && f.state.startsWith('GROW') ? ` · 🌾 ${CROPS[f.crop].name} growing` : f.state.startsWith('GRASS') ? ' · grass' : '';
        const btn = lock ? `<button disabled>🔒 Lv ${f.unlockLevel}</button>` : confirm === f.id
          ? `<button class="primary" data-buyf="${f.id}">Buy it!</button>`
          : `<button class="${s.money < f.price ? 'muted' : 'primary'}" data-askf="${f.id}">${coin}${fmt(f.price)}</button>`;
        return `<div class="good shopitem ${lock ? 'empty' : ''}"><button class="mico chipbtn" data-show="${f.num}" aria-label="Show">📍</button>
          <span class="name">Field ${f.num}<small>${(f.rect.w * f.rect.h / 10000).toFixed(2)} ha · ${f.soil === 0 ? 'average soil' : `soil ${f.soil > 0 ? '+' : ''}${Math.round(f.soil * 100)}%`}${crop}</small></span><span></span>${btn}</div>`;
      }).join('')}</div>
      <p class="note">📍 shows a field on the map. Fields with a crop growing come with it!</p>`;
  }, el => {
    el.querySelectorAll<HTMLElement>('[data-show]').forEach(b => b.addEventListener('click', () => { panel.close(); act.showField(Number(b.dataset.show)); }));
    el.querySelectorAll<HTMLElement>('[data-askf]').forEach(b => b.addEventListener('click', () => {
      const f = state().fields.find(f => f.id === Number(b.dataset.askf))!;
      if (state().money < f.price) { act.toast('Not enough coins yet — a loan from the bank can help 🏦'); act.sound('error'); return; }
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
    const ml = maxLoan(s);
    return `${head('🏦 Finance', `${SEASONS[seasonOf(s.clock.day)]} · Day ${s.clock.day}`)}
      <div class="fin-top"><div><small>Money</small><b class="${s.money < 0 ? 'down' : ''}">${coin}${fmt(s.money)}</b></div><div><small>Loan</small><b>${fmt(s.loan)}</b></div></div>
      <div class="actions"><button data-loan="${LOAN_STEP}" ${s.loan + LOAN_STEP > ml ? 'disabled' : ''}>Borrow ${fmt(LOAN_STEP)}</button><button data-loan="-${LOAN_STEP}" ${s.loan < LOAN_STEP || s.money < LOAN_STEP ? 'disabled' : ''}>Repay ${fmt(LOAN_STEP)}</button></div>
      <p class="note">The bank lends up to ${fmt(ml)} at your level · interest 1% each season (${fmt(seasonInterest(s))} next) · no rush to repay.</p>
      <p class="note">🧾 Upkeep every morning at 06:00: machines ${fmt(u.machines)} + fields ${fmt(u.fields)} = <b>${fmt(u.machines + u.fields)}</b></p>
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

// ------------------------------------------------------------------ progress
export function progressSheet(state: () => GameState, act: SheetActions, onClose = () => {}): Panel {
  const panel: Panel = new Panel(() => {
    const s = state();
    const p = s.progression, need = xpToNext(p.level);
    const levels: string[] = [];
    for (let l = p.level + 1, n = 0; l <= 50 && n < 4; l++) {
      const u = unlocksAt(l);
      if (!u.length) continue;
      n++;
      levels.push(`<div class="good shopitem"><span class="mico">⭐</span><span class="name">Level ${l}<small>${u.map(x => `${x.icon} ${x.name}`).join(' · ')}</small></span><span></span><span></span></div>`);
    }
    return `${head(`⭐ Farm Level ${p.level}`, `${fmt(p.xp)} / ${fmt(need)} XP to level ${p.level + 1}`)}
      <div class="jobprog"><span class="bar"><span style="width:${Math.min(100, p.xp / need * 100)}%"></span></span></div>
      <p class="note">🎮 Drive jobs yourself for +25% XP and a shot at ✨ Perfect. Selling crops gives 1 XP per 100 coins.</p>
      <h3>Coming up</h3><div class="goods">${levels.join('')}</div>
      <div class="actions"><button class="primary" data-shop>🛒 Open the shop</button></div>`;
  }, el => {
    el.querySelector('[data-shop]')?.addEventListener('click', () => { panel.close(); act.open('shop'); });
  }, onClose);
  return panel;
}

/** "Lv 2: Hired drivers +2" for the always-visible next-unlock pill (§1a.5). */
export function nextUnlockText(level: number): string {
  const n = nextUnlock(level);
  if (!n) return '';
  const first = n.items[0];
  return `🔓 Lv ${n.level}: ${first.icon} ${first.name}${n.items.length > 1 ? ` +${n.items.length - 1}` : ''}`;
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

export function farmSheet(state: () => GameState, me: string, act: SheetActions, onClose = () => {}): Panel {
  const panel: Panel = new Panel(() => {
    const s = state();
    const d = s.daily?.[me];
    const ev = s.event;
    const tasks = d ? d.tasks.map(t => `<div class="good shopitem task ${t.done ? 'done' : ''}"><span class="mico">${t.done ? '✅' : '◻️'}</span>
        <span class="name">${TASK_TEXT[t.kind](t.need)}<small>${t.need > 1 ? `${fmt(Math.floor(t.have))} / ${fmt(t.need)} · ` : ''}reward ${coin}${fmt(t.coins)} + ${t.xp} XP</small>
        ${t.need > 1 && !t.done ? `<span class="bar"><span style="width:${Math.min(100, t.have / t.need * 100)}%"></span></span>` : ''}</span><span></span><span></span></div>`).join('') : '<p class="note">Loading today’s tasks…</p>';
    const r = d ? chestReward(s, d.streak) : { coins: 0, xp: 0 };
    const chest = !d ? '' : d.chest === 'ready'
      ? `<button class="primary chestbtn" data-chest>🎁 Open today’s chest!</button>`
      : `<div class="chest ${d.chest}"><span>${d.chest === 'claimed' ? '🎉' : '🎁'}</span><p>${d.chest === 'claimed' ? 'Chest opened — a new one tomorrow!' : `Do all 3 tasks to open today’s chest: ${coin}${fmt(r.coins)} + ${r.xp} XP`}</p></div>`;
    const streak = d ? `<p class="streak">🔥 <b>${d.streak}-day streak</b>${d.streak > 1 ? ` · chest +${Math.min(7, d.streak) * 10}%` : ''}<small>${d.grace ? 'Grace day used — come back tomorrow to keep it' : 'Miss a day? One is forgiven 💛'}</small></p>` : '';
    const up = comingUp(s);
    return `${head('🏠 Today on the farm', `Day ${s.clock.day} · ${SEASONS[seasonOf(s.clock.day)]}`)}
      ${streak}
      ${ev ? `<p class="event">📣 <b>${ev.title}!</b> ${GOODS[ev.good].name} sells for <b>+${Math.round((ev.mul - 1) * 100)}%</b> all week</p>` : ''}
      <h3>Daily tasks</h3><div class="goods">${tasks}</div>
      ${chest}
      <h3>Coming up</h3>${up.length ? `<ul class="upcoming">${up.map(x => `<li>${x}</li>`).join('')}</ul>` : '<p class="note">All quiet — a good time to buy a new field!</p>'}
      <p class="note">⭐ ${nextUnlockText(s.progression.level) || 'Everything unlocked!'}</p>`;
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
    const trailer = s.vehicles.some(v => v.kind === 'trailer');
    return `${head('📋 Orders', 'Haul it there yourself for the best price')}
      <div class="goods">${(s.orders ?? []).map(o => {
        const have = s.storage[o.good] ?? 0;
        return `<div class="good shopitem"><button class="mico chipbtn" data-place="${o.drop}" aria-label="Show">📍</button>
          <span class="name">${o.who} · ${DROP_NAME[o.drop]}<small>${fmt(o.litres)} L ${GOODS[o.good].name.toLowerCase()} · we have ${fmt(have)} L${have >= o.litres ? ' ✅' : ''}</small></span>
          <span></span><span class="price">${coin}${fmt(o.coins)}<small>+${o.xp} XP</small></span></div>`;
      }).join('')}</div>
      <p class="note">${trailer
        ? '🛻 Hitch a trailer, stop at the silo and tap 📦 Load, then drive to the place and tap 🤝 Deliver. No bumps = ⭐⭐⭐ and a bigger tip!'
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
