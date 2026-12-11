// The production sheet (§12, M10): build processing plants, pick recipes, watch batches, sell what they make.
import { CELLAR_COST, CELLAR_STEP, SHOP_COST, MADE, MADE_IDS, PLANTS, PLANT_IDS, UPGRADE_SHARE, type PlantId } from '../data/production';
import { DECOR } from '../data/decor';
import { HOUSE_START, HOUSE_TIERS } from '../data/house';
import { haveItem, madeRate, itemIcon, itemName, plantOf, type Plant } from '../sim/production';
import type { GameState } from '../sim/state';
import { fmt } from '../render/world';
import { Panel, head, type SheetActions } from './sheets';

const coin = '<i class="coin"></i>';

export function productionSheet(state: () => GameState, me: string, act: SheetActions, onClose = () => {}): Panel {
  let confirm = '';
  const panel: Panel = new Panel(() => {
    const s = state();
    const cards = PLANT_IDS.map(id => {
      const d = PLANTS[id], p = plantOf(s, id);
      if (!p) {
        const poor = s.money < d.cost;
        const outs = [...new Set(d.recipes.map(r => `${MADE[r.out[0]].icon} ${MADE[r.out[0]].name.toLowerCase()}`))].join(', ');
        return `<div class="good shopitem pen ${poor ? 'saving' : ''}"><span class="mico">${d.icon}</span>
          <span class="name">${d.name}<small>Makes ${outs} · upkeep ${coin}${fmt(d.upkeep)}/day</small></span>
          ${confirm === `build:${id}` ? `<button class="primary" data-act="build" data-p="${id}">Build it!</button>` : `<button class="${poor ? 'muted' : 'primary'}" data-act="ask" data-k="build:${id}" ${poor ? 'data-poor="1"' : ''}>${coin}${fmt(d.cost)}</button>`}</div>`;
      }
      return plantCard(s, p);
    }).join('');
    const stock = MADE_IDS.map(i => {
      const n = Math.floor(haveItem(s, i));
      return n > 0 ? `<div class="good shopitem"><span class="mico">${MADE[i].icon}</span><span class="name">${MADE[i].name}<small>${fmt(n)} ${MADE[i].unit} · ${coin}${fmt(Math.round(n * MADE[i].price * madeRate(s)))} if sold</small></span><span></span><button class="primary" data-act="sell" data-i="${i}">Sell</button></div>` : '';
    }).join('');
    const steps = Math.round(s.capacity.root / CELLAR_STEP), full = steps >= CELLAR_COST.length;
    const cellar = `<div class="good shopitem pen ${!full && s.money < CELLAR_COST[steps] ? 'saving' : ''}"><span class="mico">🧅</span>
          <span class="name">Root cellar<small>${s.capacity.root ? `Holds ${fmt(s.capacity.root)} L of potatoes and beet` : 'Needed to keep potatoes, sugar beet and strawberries — without one they are sold the moment they are lifted'}</small></span>
          ${full ? '<span></span>' : confirm === 'cellar' ? '<button class="primary" data-act="cellar">Build it!</button>' : `<button class="${s.money < CELLAR_COST[steps] ? 'muted' : 'primary'}" data-act="ask" data-k="cellar" ${s.money < CELLAR_COST[steps] ? 'data-poor="1"' : ''}>${coin}${fmt(CELLAR_COST[steps])}</button>`}</div>`;
    const shop = s.production?.shop;
    const shopCard = `<div class="good shopitem pen ${!shop && s.money < SHOP_COST ? 'saving' : ''}"><span class="mico">🏪</span>
          <span class="name">Farm Shop<small>${shop ? 'Open — everything the plants make sells for 10% more than at Valley Freight' : 'A stall by the yard gate: sell what the plants make for 10% more'}</small></span>
          ${shop ? '<span class="stamp">✔</span>' : confirm === 'shop' ? '<button class="primary" data-act="shop">Build it!</button>' : `<button class="${s.money < SHOP_COST ? 'muted' : 'primary'}" data-act="ask" data-k="shop" ${s.money < SHOP_COST ? 'data-poor="1"' : ''}>${coin}${fmt(SHOP_COST)}</button>`}</div>`;
    const hn = s.house ?? 0, hnext = HOUSE_TIERS[hn], hnow = hn ? HOUSE_TIERS[hn - 1] : HOUSE_START;
    const houseCard = `<div class="good shopitem pen ${hnext && s.money < hnext.cost ? 'saving' : ''}"><span class="mico">${hnow.icon}</span>
          <span class="name">Farmhouse: ${hnow.name}<small>${hnext ? `Next: ${hnext.name} — ${hnext.text}. The bank counts half of it as farm worth.` : 'The grandest house in the valley'}</small></span>
          ${!hnext ? '<span class="stamp">✔</span>' : confirm === 'house' ? '<button class="primary" data-act="house">Build it!</button>' : `<button class="${s.money < hnext.cost ? 'muted' : 'primary'}" data-act="ask" data-k="house" ${s.money < hnext.cost ? 'data-poor="1"' : ''}>${coin}${fmt(hnext.cost)}</button>`}</div>`;
    const decorRows = DECOR.map(d => {
      const own = s.decor?.includes(d.id), poor = s.money < d.cost;
      return `<div class="good shopitem pen ${!own && poor ? 'saving' : ''}"><span class="mico">${d.icon}</span><span class="name">${d.name}<small>${d.text}</small></span>
        ${own ? '<span class="stamp">✔</span>' : confirm === `decor:${d.id}` ? `<button class="primary" data-act="decor" data-p="${d.id}">Place it!</button>` : `<button class="${poor ? 'muted' : 'primary'}" data-act="ask" data-k="decor:${d.id}" ${poor ? 'data-poor="1"' : ''}>${coin}${fmt(d.cost)}</button>`}</div>`;
    }).join('');
    return `${head('🏭 Production', `${coin}${fmt(s.money)} · sold ${coin}${fmt(s.production?.sold ?? 0)}`)}
      ${cards}
      ${cellar}
      ${shopCard}
      ${houseCard}
      <h3>🌷 Yard decorations (${s.decor?.length ?? 0} / ${DECOR.length})</h3>${decorRows}
      ${stock ? `<h3>In the store</h3>${stock}` : ''}
      <p class="note">Plants take crops from the silo, animal goods from the pens, and run on their own while the farm is away. Every plant is optional. Turn on auto-sell to turn each batch straight into coins.</p>`;
  }, el => {
    const run = async (c: Parameters<SheetActions['command']>[0], ok = '') => {
      const r = await act.command(c);
      confirm = '';
      if (r) { act.toast(r); act.sound('error'); } else { if (ok) act.toast(ok); act.sound('coin'); }
      panel.refresh(true);
    };
    el.querySelectorAll<HTMLElement>('[data-act]').forEach(b => b.addEventListener('click', () => {
      const a = b.dataset.act, p = b.dataset.p as PlantId;
      if (a === 'ask') {
        if (b.dataset.poor) { act.toast('Not enough coins yet — sell some crops or take a loan 🏦'); act.sound('error'); return; }
        confirm = b.dataset.k!; panel.refresh(true); return;
      }
      if (a === 'decor') return void run({ type: 'buyDecor', by: me, id: b.dataset.p! }, '🌷 Looks lovely!');
      if (a === 'house') return void run({ type: 'upgradeHouse', by: me }, '🏡 The farmhouse grows!');
      if (a === 'shop') return void run({ type: 'buyFarmShop', by: me }, '🏪 The Farm Shop is open!');
      if (a === 'cellar') return void run({ type: 'buyRootStore', by: me }, '🧅 Bigger root cellar!');
      if (a === 'build') return void run({ type: 'buildPlant', by: me, plant: p }, `🎉 ${PLANTS[p].name} is built!`);
      if (a === 'upgrade') return void run({ type: 'upgradePlant', by: me, plant: p }, '⚙️ Twice as fast!');
      if (a === 'recipe') return void run({ type: 'setRecipe', by: me, plant: p, recipe: b.dataset.r!, on: b.dataset.on === '1' });
      if (a === 'auto') return void run({ type: 'setAuto', by: me, plant: p, auto: b.dataset.on === '1' });
      if (a === 'sell') return void run({ type: 'sellMade', by: me, item: b.dataset.i as 'flour' }, '🪙 Sold!');
    }));
  }, onClose);

  function plantCard(s: GameState, p: Plant): string {
    const d = PLANTS[p.id];
    const cyc = p.cycle ? d.recipes.find(r => r.id === p.cycle!.recipe) : undefined;
    const pct = cyc ? Math.round(100 * (1 - p.cycle!.left / cyc.min)) : 0;
    const status = cyc
      ? `⚙️ Making ${cyc.name.toLowerCase()} — ${pct}%`
      : p.waiting ? `💤 ${p.waiting}` : '💤 Idle';
    const recipes = d.recipes.map(r => {
      const on = !p.off.includes(r.id);
      const ins = r.in.map(([i, n]) => `${itemIcon(i)}${fmt(n)}`).join(' + ');
      return `<button class="chip ${on ? 'on' : ''}" data-act="recipe" data-p="${p.id}" data-r="${r.id}" data-on="${on ? 0 : 1}" title="${r.in.map(([i, n]) => `${fmt(n)} ${itemName(i)}`).join(' + ')}">${on ? '✔' : '○'} ${r.name}<small>${ins} → ${MADE[r.out[0]].icon}${fmt(r.out[1])}</small></button>`;
    }).join('');
    const up = Math.round(d.cost * UPGRADE_SHARE);
    const upBtn = p.level < 2
      ? `<button data-act="${confirm === `up:${p.id}` ? 'upgrade' : 'ask'}" data-k="up:${p.id}" data-p="${p.id}" ${s.money < up ? 'data-poor="1"' : ''}>${confirm === `up:${p.id}` ? 'Upgrade!' : `⚙️ Twice as fast <small>${coin}${fmt(up)}</small>`}</button>`
      : '<small>⚙️ Upgraded — twice as fast</small>';
    return `<div class="pen card2">
      <div class="penhead"><span class="mico">${d.icon}</span><b>${d.name}</b> <span class="cnt">${p.made} batches</span></div>
      <div class="penstats"><span>${status}</span></div>
      ${cyc ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}
      <div class="chips">${recipes}</div>
      <div class="penbtns">
        <button class="${p.auto ? 'on' : ''}" data-act="auto" data-p="${p.id}" data-on="${p.auto ? 0 : 1}">${p.auto ? '✔' : '○'} Auto-sell</button>${upBtn}</div></div>`;
  }
  return panel;
}
