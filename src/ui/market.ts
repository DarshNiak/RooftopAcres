// Market screen (§21.4, §8.3, §9.2): goods with stock, price, trend and sparkline;
// a good's 24-day chart and a sell slider. Selling loads a Valley Freight truck.
import { GOODS, GOOD_IDS, QUICK_SELL, type GoodId } from '../data/goods';
import { price, used } from '../sim/market';
import type { GameState } from '../sim/state';
import { fmt } from '../render/world';
import type { HudActions } from './hud';

const h = (tag: string, cls = '', html = '') => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};

/** Draw a price line into a canvas (CSS px size w×h). */
function chart(cv: HTMLCanvasElement, data: number[], w: number, h: number, big: boolean, colour: string) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  cv.style.width = w + 'px'; cv.style.height = h + 'px';
  const g = cv.getContext('2d')!;
  g.scale(dpr, dpr);
  if (data.length < 2) return;
  const pad = big ? 14 : 3;
  let lo = Math.min(...data), hi = Math.max(...data);
  if (hi - lo < 1) { hi += 1; lo -= 1; }
  const X = (i: number) => pad + (i / (data.length - 1)) * (w - pad * 2);
  const Y = (v: number) => pad + (1 - (v - lo) / (hi - lo)) * (h - pad * 2);
  if (big) {
    g.strokeStyle = 'rgba(138,106,69,0.18)'; g.lineWidth = 1;
    for (let k = 0; k <= 3; k++) { const y = pad + (k / 3) * (h - pad * 2); g.beginPath(); g.moveTo(pad, y); g.lineTo(w - pad, y); g.stroke(); }
    // fill under the line
    g.beginPath(); g.moveTo(X(0), h - pad);
    data.forEach((v, i) => g.lineTo(X(i), Y(v)));
    g.lineTo(X(data.length - 1), h - pad); g.closePath();
    g.fillStyle = 'rgba(91,170,69,0.14)'; g.fill();
  }
  g.beginPath();
  data.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v))));
  g.strokeStyle = colour; g.lineWidth = big ? 2.5 : 1.6; g.lineJoin = 'round'; g.stroke();
  // today ●
  const lx = X(data.length - 1), ly = Y(data[data.length - 1]);
  g.fillStyle = '#3E2F22'; g.beginPath(); g.arc(lx, ly, big ? 4.5 : 2.4, 0, Math.PI * 2); g.fill();
  if (big) {
    g.fillStyle = '#3E2F22'; g.font = '700 11px -apple-system, "Segoe UI", Roboto, sans-serif'; g.textAlign = 'right';
    g.fillText('Today', lx - 7, ly - 7 < 12 ? ly + 16 : ly - 7);
  }
}

/** Silo goods worth a price row: the common grains plus whatever our fields grow (§1b — no level filter). */
function growing(s: GameState, g: GoodId): boolean {
  return GOODS[g].store === 'silo' && (g === 'wheat' || g === 'barley' || g === 'oats' || g === 'canola' || s.fields.some(f => f.owned && f.crop === g));
}

export class MarketSheet {
  root = h('div', 'sheet-backdrop open market');
  private sheet = h('div', 'sheet');
  private good: GoodId | null = null;
  private key = '';
  private amount = 0;

  constructor(private state: () => GameState, private me: string, private act: HudActions,
    private toast: (t: string) => void, private onClose: () => void) {
    this.root.append(this.sheet);
    this.root.addEventListener('click', e => { if (e.target === this.root) this.close(); });
    this.root.addEventListener('pointerdown', e => e.stopPropagation());
  }

  close() { this.root.remove(); this.onClose(); }

  show(good?: string) {
    this.good = good && good in GOODS ? good as GoodId : null;
    this.key = '';
    this.amount = 0;
    this.render();
  }

  /** Re-render when stock, prices or the day change. */
  refresh() {
    const s = this.state();
    const k = `${s.clock.day}|${JSON.stringify(s.storage)}|${s.trucks.length}`;
    if (k !== this.key) this.render();
  }

  private visibleGoods(s: GameState): GoodId[] {
    return GOOD_IDS.filter(g => (s.storage[g] ?? 0) > 0 || growing(s, g))
      .sort((a, b) => (s.storage[b] ?? 0) - (s.storage[a] ?? 0));
  }

  private render() {
    const s = this.state();
    this.key = `${s.clock.day}|${JSON.stringify(s.storage)}|${s.trucks.length}`;
    if (this.good) return this.renderGood(this.good);
    const silo = used(s, 'silo');
    const pct = Math.min(100, (silo / s.capacity.silo) * 100);
    const trucks = s.trucks.length ? `<p class="note">🚚 ${s.trucks.length} Valley Freight truck${s.trucks.length > 1 ? 's' : ''} on the way to town · ${fmt(s.trucks.reduce((n, t) => n + t.coins, 0))} coins coming</p>` : '';
    this.sheet.innerHTML = `
      <div class="card-head"><div><h2>🛒 Market</h2><p class="sub">Day ${s.clock.day} prices per 1 000 L · Valley Freight pays ${Math.round(QUICK_SELL * 100)}%</p></div>
        <button class="icon-btn close" aria-label="Close">✕</button></div>
      <div class="silo"><span>🏚️ Silo</span><span class="bar"><span style="width:${pct}%"></span></span><b>${fmt(silo)} / ${fmt(s.capacity.silo)} L</b></div>
      ${trucks}
      <div class="goods">${this.visibleGoods(s).map(g => {
        const hist = s.market.history[g] ?? [];
        const p = price(s, g), y = hist[hist.length - 2] ?? p;
        const arrow = p > y ? '<span class="up">▲</span>' : p < y ? '<span class="down">▼</span>' : '<span>·</span>';
        const stock = s.storage[g] ?? 0;
        return `<button class="good ${stock ? '' : 'empty'}" data-good="${g}">
          <span class="dot" style="background:${GOODS[g].colour}"></span>
          <span class="name"><span>${GOODS[g].name}</span><small>${stock ? fmt(stock) + ' L in the silo' : 'none stored'}</small></span>
          <canvas data-spark="${g}"></canvas>
          <span class="price"><i class="coin"></i>${fmt(p)} ${arrow}</span>
        </button>`;
      }).join('')}</div>`;
    this.sheet.querySelector('.close')!.addEventListener('click', () => this.close());
    this.sheet.querySelectorAll<HTMLCanvasElement>('[data-spark]').forEach(cv => chart(cv, s.market.history[cv.dataset.spark as GoodId] ?? [], 64, 24, false, '#5BAA45'));
    this.sheet.querySelectorAll<HTMLButtonElement>('[data-good]').forEach(b => b.addEventListener('click', () => this.show(b.dataset.good)));
  }

  private renderGood(g: GoodId) {
    const s = this.state();
    const stock = s.storage[g] ?? 0;
    if (this.amount > stock || this.amount <= 0) this.amount = stock;
    const p = price(s, g);
    const hist = s.market.history[g] ?? [];
    const best = hist.length && p >= Math.max(...hist);
    const great = p >= GOODS[g].base * 1.1;
    const coins = (l: number) => Math.round((l / 1000) * p * QUICK_SELL);
    this.sheet.innerHTML = `
      <div class="card-head"><div><h2><span class="dot big" style="background:${GOODS[g].colour}"></span>${GOODS[g].name}</h2>
        <p class="sub">Today <i class="coin"></i>${fmt(p)} per 1 000 L · base ${fmt(GOODS[g].base)}${best ? ' · <b class="badge">📈 Best in 24 days</b>' : great ? ' · <b class="badge">📈 Great price!</b>' : ''}</p></div>
        <button class="icon-btn close" aria-label="Close">✕</button></div>
      <canvas class="bigchart"></canvas>
      <p class="sub axis"><span>24 days ago</span><span>Today</span></p>
      ${stock ? `
        <label class="slider"><span>Sell <b data-amt>${fmt(this.amount)}</b> of ${fmt(stock)} L</span>
          <input type="range" min="0" max="${stock}" step="1" value="${this.amount}"></label>
        <div class="chips">${[25, 50, 100].map(q => `<button class="chip" data-q="${q}">${q}%</button>`).join('')}</div>`
        : `<p class="note">Nothing in storage yet — harvest a field first 🌾</p>`}
      <div class="actions"><button data-back>Back</button>
        <button class="primary" data-sell ${stock ? '' : 'disabled'}>🚚 Sell <i class="coin"></i><b data-coins>${fmt(coins(this.amount))}</b></button></div>`;
    const cv = this.sheet.querySelector<HTMLCanvasElement>('.bigchart')!;
    const w = Math.min(520, this.sheet.clientWidth - 32 || 300);
    chart(cv, hist, w, 140, true, GOODS[g].colour === '#E8C35A' ? '#C99A1E' : '#5BAA45');
    this.sheet.querySelector('.close')!.addEventListener('click', () => this.close());
    this.sheet.querySelector('[data-back]')!.addEventListener('click', () => this.show());
    const range = this.sheet.querySelector<HTMLInputElement>('input[type=range]');
    const upd = () => {
      this.sheet.querySelector('[data-amt]')!.textContent = fmt(this.amount);
      this.sheet.querySelector('[data-coins]')!.textContent = fmt(coins(this.amount));
      (this.sheet.querySelector('[data-sell]') as HTMLButtonElement).disabled = this.amount <= 0;
    };
    range?.addEventListener('input', () => { this.amount = Number(range.value); upd(); });
    this.sheet.querySelectorAll<HTMLButtonElement>('[data-q]').forEach(b => b.addEventListener('click', () => {
      this.amount = Math.round((stock * Number(b.dataset.q)) / 100);
      if (range) range.value = String(this.amount);
      upd();
    }));
    this.sheet.querySelector('[data-sell]')!.addEventListener('click', async () => {
      const amt = this.amount;
      const r = await this.act.command({ type: 'sell', by: this.me, good: g, litres: amt });
      if (r) { this.toast(r); return; }
      this.toast(`🚚 Valley Freight is taking ${fmt(amt)} L ${GOODS[g].name.toLowerCase()} to town`);
      this.amount = 0;
      this.show();
    });
  }
}
