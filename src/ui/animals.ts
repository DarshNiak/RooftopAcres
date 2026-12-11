// The animals sheet (§11, M9): build a pen, buy animals, feed, collect, sell, pet and name them.
// One card per kind of animal; pens you do not have yet just show what they cost.
import { ANIMALS, ANIMAL_IDS, PRODUCTS, TROUGH_DAYS, VISIBLE, type AnimalId } from '../data/animals';
import { capacity, dailyFeed, penOf, type Pen } from '../sim/animals';
import { FEED_GRAINS } from '../data/animals';
import type { GameState } from '../sim/state';
import { fmt } from '../render/world';
import { Panel, head, type SheetActions } from './sheets';

const coin = '<i class="coin"></i>';
const face = (h: number) => (h >= 75 ? '😊' : h >= 45 ? '🙂' : '😐');
const grainIn = (s: GameState) => FEED_GRAINS.reduce((n, g) => n + Math.floor(s.storage[g] ?? 0), 0);
const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export function animalsSheet(state: () => GameState, me: string, act: SheetActions, onClose = () => {}): Panel {
  let confirm = '';                                  // "build:chicken" waiting for a second tap
  let naming: { a: AnimalId; slot: number } | null = null;
  let nameMode = false;
  const panel: Panel = new Panel(() => {
    const s = state();
    const st = s.animals;
    const cards = ANIMAL_IDS.map(a => {
      const d = ANIMALS[a], p = penOf(s, a);
      if (!p) {
        const poor = s.money < d.penCost;
        return `<div class="good shopitem pen ${poor ? 'saving' : ''}"><span class="mico">${d.icon}</span>
          <span class="name">${d.penName}<small>Holds ${d.caps[0]} ${d.plural.toLowerCase()} (up to ${d.caps[2]}) · each ${coin}${fmt(d.price)} · makes ${PRODUCTS[d.product].icon} ${PRODUCTS[d.product].name.toLowerCase()}</small></span>
          ${confirm === `build:${a}` ? `<button class="primary" data-act="build" data-a="${a}">Build it!</button>` : `<button class="${poor ? 'muted' : 'primary'}" data-act="ask" data-k="build:${a}" ${poor ? 'data-poor="1"' : ''}>${coin}${fmt(d.penCost)}</button>`}</div>`;
      }
      return penCard(s, p);
    }).join('');
    const stock = ANIMAL_IDS.map(a => {
      const pr = PRODUCTS[ANIMALS[a].product], n = Math.floor(st?.stock[pr.id] ?? 0);
      return n > 0 ? `<div class="good shopitem"><span class="mico">${pr.icon}</span><span class="name">${pr.name}<small>${fmt(n)} ${pr.unit} · ${coin}${fmt(Math.round(n * pr.price * 0.95))} if sold</small></span><span></span><button class="primary" data-act="sell" data-p="${pr.id}">Sell</button></div>` : '';
    }).join('');
    return `${head('🐾 Animals', `${coin}${fmt(s.money)} · grain in the silo ${fmt(grainIn(s))} L`)}
      ${cards}
      ${stock ? `<h3>In the store</h3>${stock}` : ''}
      <p class="note">Animals never get ill and never die — an unfed animal just stops making things. Feed them silo grain (hay and silage come later), collect daily, tap one to pet it. 🐷 Everything here is optional.</p>`;
  }, el => {
    const run = async (c: Parameters<SheetActions['command']>[0], ok = '') => {
      const r = await act.command(c);
      confirm = '';
      if (r) { act.toast(r); act.sound('error'); } else { if (ok) act.toast(ok); act.sound('coin'); }
      panel.refresh(true);
    };
    el.querySelectorAll<HTMLElement>('[data-act]').forEach(b => b.addEventListener('click', () => {
      const a = b.dataset.a as AnimalId, act2 = b.dataset.act;
      if (act2 === 'ask') {
        if (b.dataset.poor) { act.toast('Not enough coins yet — sell some crops or take a loan 🏦'); act.sound('error'); return; }
        confirm = b.dataset.k!; panel.refresh(true); return;
      }
      if (act2 === 'build') return void run({ type: 'buyPen', by: me, animal: a }, `🎉 ${ANIMALS[a].penName} is built!`);
      if (act2 === 'upgrade') return void run({ type: 'upgradePen', by: me, animal: a }, '🔨 Bigger pen!');
      if (act2 === 'buy') return void run({ type: 'buyAnimals', by: me, animal: a, n: Number(b.dataset.n) }, `${ANIMALS[a].icon} Welcome to the farm!`);
      if (act2 === 'feed') return void run({ type: 'feedPen', by: me, animal: a }, '🥣 Fed!');
      if (act2 === 'collect') return void run({ type: 'collectPens', by: me, animal: a }, `${PRODUCTS[ANIMALS[a].product].icon} Collected!`);
      if (act2 === 'sell') return void run({ type: 'sellProduct', by: me, product: b.dataset.p as 'egg' }, '🪙 Sold!');
      if (act2 === 'namemode') { nameMode = !nameMode; naming = null; panel.refresh(true); return; }
      if (act2 === 'savename') {
        const input = el.querySelector<HTMLInputElement>('[data-name]');
        if (naming && input) { const n = naming; naming = null; nameMode = false; void run({ type: 'nameAnimal', by: me, animal: n.a, slot: n.slot, name: input.value }, '✏️ Named!'); }
      }
    }));
    el.querySelectorAll<HTMLElement>('[data-pet]').forEach(b => b.addEventListener('click', async () => {
      const a = b.dataset.a as AnimalId, slot = Number(b.dataset.pet);
      if (nameMode) { naming = { a, slot }; panel.refresh(true); el.querySelector<HTMLInputElement>('[data-name]')?.focus(); return; }
      const r = await act.command({ type: 'petAnimal', by: me, animal: a, slot });
      if (r) act.toast(r); else { act.toast('💗'); act.sound('coin'); }
      panel.refresh(true);
    }));
  }, onClose);

  function penCard(s: GameState, p: Pen): string {
    const d = ANIMALS[p.animal], pr = PRODUCTS[d.product];
    const cap = capacity(p), feed = dailyFeed(p);
    const days = feed > 0 ? p.trough / feed : 0;
    const basket = Math.floor(p.basket);
    const shown = Math.min(p.count, VISIBLE);
    const chips = Array.from({ length: shown }, (_, i) => {
      const nm = p.names[i], petted = p.petted[i] === s.clock.day;
      return `<button class="chip animal ${petted ? 'on' : ''} ${naming && naming.a === p.animal && naming.slot === i ? 'sel' : ''}" data-pet="${i}" data-a="${p.animal}" title="${nm ? esc(nm.name) + ' — named by ' + esc(nm.by) : d.name}">${d.icon}${nm ? `<small>${esc(nm.name)}</small>` : ''}</button>`;
    }).join('');
    const room = cap - p.count;
    const buy = (n: number) => `<button class="${s.money < d.price * n ? 'muted' : ''}" data-act="buy" data-a="${p.animal}" data-n="${n}" ${n > room || room < 1 ? 'disabled' : ''}>+${n} <small>${coin}${fmt(d.price * n)}</small></button>`;
    const up = p.tier < 2 ? `<button data-act="${confirm === `up:${p.animal}` ? 'upgrade' : 'ask'}" data-k="up:${p.animal}" data-a="${p.animal}" ${s.money < d.upgrade[p.tier] ? 'data-poor="1"' : ''}>${confirm === `up:${p.animal}` ? 'Build bigger!' : `🔨 Bigger pen <small>${coin}${fmt(d.upgrade[p.tier])}</small>`}</button>` : '';
    return `<div class="pen card2">
      <div class="penhead"><span class="mico">${d.icon}</span><b>${d.plural}</b> <span class="cnt">${p.count} / ${cap}</span><span class="face" title="Happiness ${Math.round(p.happy)}">${face(p.happy)}</span></div>
      <div class="penstats">
        <span>🥣 ${p.count ? (days >= 1 ? `food lasts ${days.toFixed(1)} days` : p.trough > 0 ? 'food runs out today' : '<b>needs feeding</b>') : '—'}</span>
        <span>${pr.icon} ${fmt(basket)} ${pr.unit} ready</span></div>
      <div class="chips">${chips || '<small>No animals yet — add some below</small>'}</div>
      ${naming && naming.a === p.animal ? `<div class="namerow"><input data-name maxlength="14" placeholder="Name for this ${d.name.toLowerCase()}" value="${esc(p.names[naming.slot]?.name ?? '')}"><button class="primary" data-act="savename">Save</button></div>` : ''}
      <div class="penbtns">
        <button class="${p.count && days < TROUGH_DAYS - 0.5 ? 'primary' : ''}" data-act="feed" data-a="${p.animal}" ${p.count ? '' : 'disabled'}>🥣 Feed</button>
        <button class="${basket ? 'primary' : ''}" data-act="collect" data-a="${p.animal}" ${basket ? '' : 'disabled'}>${pr.icon} Collect</button>
        <button data-act="namemode" data-a="${p.animal}" ${p.count ? '' : 'disabled'} class="${nameMode ? 'on' : ''}">✏️ Name</button>
      </div>
      <div class="penbtns">${buy(1)}${buy(5)}${up}</div></div>`;
  }
  return panel;
}
