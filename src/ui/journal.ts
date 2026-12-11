// The farm journal (§17.4) — the mailbox: who did what, hand-offs between friends,
// 🙏 thanks, the notice board (§17.5), gift crates (§17.3) and the shared weekly goal.
import { TITLE_BY_ID } from '../sim/titles';
import { TEAM_NAME, type TeamKind } from '../sim/team';
import type { GameState } from '../sim/state';
import { GOODS, type GoodId } from '../data/goods';
import { MILESTONE } from '../data/milestones';
import { BOOK_BY_ID } from '../data/book';
import { ANIMALS, PRODUCTS } from '../data/animals';
import { DROP_NAME } from '../sim/deliveries';
import { KEEPSAKE_NAME, NOTE_LEN, handoffs, weekProgress, type Keepsake, type PEntry } from '../sim/presence';
import { colourFor } from '../account/profiles';
import { fmt } from '../render/world';
import { Panel, head, type SheetActions } from './sheets';

const esc = (s: string) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const coin = '<i class="coin"></i>';
const DONE: Record<string, string> = { plough: 'ploughed', cultivate: 'cultivated', sow: 'sowed', harvest: 'harvested' };
const DOING: Record<string, string> = { plough: 'ploughing', cultivate: 'cultivating', sow: 'sowing', harvest: 'harvest' };
const good = (g?: GoodId) => g ? GOODS[g]?.name.toLowerCase() ?? g : '';

/** A farmer's name, in their colour; "you" for me. */
export const who = (id: string, me: string, cap = false) =>
  `<b class="who" style="color:${colourFor(id)}">${id === me ? (cap ? 'You' : 'you') : esc(id)}</b>`;

/** One journal line as { icon, html } (HTML-safe). */
export function lineOf(e: PEntry, me: string): { icon: string; html: string } {
  const W = who(e.who, me, true), d = e.d;
  const night = d.offline ? ' <small>· while the farm slept</small>' : '';
  switch (e.k) {
    case 'work':
      if (d.started) return { icon: '🤝', html: `${W} finished the ${DOING[d.op]} ${who(d.started, me)} started on Field ${d.field}${d.perfect ? ' ✨' : ''}` };
      return { icon: d.op === 'sow' ? '🌱' : '🚜', html: `${W} ${DONE[d.op] ?? d.op} Field ${d.field}${d.hand ? ' by hand' : ''}${d.perfect ? ' ✨ Perfect' : ''}${night}` };
    case 'harvest':
      return { icon: '🌾', html: `${W} harvested Field ${d.field} · ${fmt(d.litres)} L ${good(d.good)}${d.started ? ` <small>(started by ${who(d.started, me)})</small>` : ''}${d.perfect ? ' ✨' : ''}${night}` };
    case 'sale': return { icon: '🚚', html: `${W} sold ${fmt(d.litres)} L ${good(d.good)} · +${coin}${fmt(d.coins)}${night}` };
    case 'deliver': return { icon: '🛻', html: `${W} delivered ${fmt(d.litres)} L ${good(d.good)} to ${DROP_NAME[d.drop as 'mill'] ?? d.drop} ${'⭐'.repeat(d.stars ?? 0)} · +${coin}${fmt(d.coins)}` };
    case 'buy': return { icon: d.what === 'field' ? '🗺️' : '🛒', html: `${W} bought ${esc(d.name)}` };
    case 'sellMachine': return { icon: '💰', html: `${W} sold ${esc(d.name)} · +${coin}${fmt(d.coins)}` };
    case 'animal': {
      const a = ANIMALS[d.animal as 'cow'], pr = d.product ? PRODUCTS[d.product as 'egg'] : null;
      const txt = d.what === 'pen' ? `built the ${a?.penName.toLowerCase() ?? 'pen'}` : d.what === 'buy' ? `brought ${d.n} ${(d.n === 1 ? a?.name : a?.plural)?.toLowerCase()} to the farm`
        : d.what === 'collect' ? `collected ${fmt(d.n)} ${pr?.name.toLowerCase()} from the ${a?.plural.toLowerCase()}` : `named a ${a?.name.toLowerCase()} “${esc(d.name)}”`;
      return { icon: a?.icon ?? '🐾', html: `${W} ${txt}` };
    }
    case 'book': { const b = BOOK_BY_ID[d.id]; return { icon: b?.icon ?? '📖', html: `${W} stamped the Farm Book: <b>${esc(b?.name ?? d.id)}</b>` }; }
    case 'crew': {
      const n = `<b>${esc(d.worker)}</b>`;
      const DOING_C: Record<string, string> = { harvest: 'harvesting', plough: 'ploughing', cultivate: 'cultivating', sow: 'sowing' };
      const txt = d.what === 'hire' ? `${W} hired ${n} to help on the farm` : d.what === 'leave' ? `${n} left the farm` : d.what === 'animals' ? `${n} did the animal rounds${d.n ? ` · ${fmt(d.n)} collected` : ''}`
        : d.what === 'sell' ? `${n} sold ${fmt(d.n)} L ${good(d.good)} · +${coin}${fmt(d.coins)}` : d.what === 'goods' ? `${n} sold eggs, milk and made goods · +${coin}${fmt(d.coins)}`
        : `${n} started ${DOING_C[d.what] ?? d.what} Field ${d.field}`;
      return { icon: '🧑‍🌾', html: `${txt}${night}` };
    }
    case 'milestone': { const m = MILESTONE[d.id]; return { icon: m?.icon ?? '🏆', html: `Milestone: <b>${esc(m?.name ?? d.id)}</b> <small>(${who(e.who, me)})</small>` }; }
    case 'chest': return { icon: '🧰', html: `${W} opened the daily chest · +${coin}${fmt(d.coins)}` };
    case 'slept': return { icon: '🌙', html: `While the farm slept${d.ready?.length ? `: Field ${d.ready.join(', ')} ripened` : ''}${d.sold ? ` · trucks paid ${coin}${fmt(d.sold)}` : ''}` };
    case 'thanks': {
      const FOR: Record<string, string> = { sale: 'selling', deliver: 'the delivery', buy: 'the new buy', gift: 'the gift', milestone: 'the milestone', chest: 'the daily chest' };
      const why = d.what === 'noteDone' || d.what === 'note' ? ` for ${d.what === 'note' ? 'the note' : ''} “${esc(d.text)}”`
        : d.field ? ` for ${d.op ? DOING[d.op] : 'harvesting'} Field ${d.field}` : FOR[d.what] ? ` for ${FOR[d.what]}` : '';
      return { icon: '🙏', html: `${W} thanked ${who(d.to, me)}${why}` };
    }
    case 'note': return { icon: '📌', html: `${W} pinned a note: “${esc(d.text)}”${d.field ? ` <small>(Field ${d.field})</small>` : ''}` };
    case 'noteDone': return { icon: '✅', html: `${W} did “${esc(d.text)}”` };
    case 'gift': return { icon: d.flower ? '🌼' : '🎁', html: `${W} left ${d.flower ? 'a flower' : 'a gift'} for ${who(d.to, me)} on the porch` };
    case 'opened': return { icon: d.flower ? '🌼' : '🎁', html: `${W} opened ${who(d.from, me)}’s ${d.flower ? 'flower' : `gift: ${fmt(d.litres)} L ${good(d.good)}`}` };
    case 'keepsake': return { icon: '🏡', html: `${W} put ${e.who === me ? 'your' : 'their'} ${KEEPSAKE_NAME[d.item as Keepsake] ?? d.item} on the porch` };
    case 'join': return { icon: '🎉', html: `${W} joined the farm!` };
    case 'titles': {
      const got = d.got as Record<string, string>;
      const list = Object.keys(got).map(f => { const ti = TITLE_BY_ID[got[f]]; return `${who(f, me)} ${ti?.icon ?? '🌻'} <b>${esc(ti?.name ?? 'Thanks for farming')}</b>`; }).join(' · ');
      return { icon: '🏅', html: `This week’s fun titles: ${list}` };
    }
    case 'weekGoal': return { icon: '🏅', html: `Weekly farm goal reached! +${coin}${fmt(d.reward)} for everyone — thanks ${(d.farmers as string[]).map(f => who(f, me)).join(', ')}` };
    case 'team': {
      const name = TEAM_NAME[d.kind as TeamKind]?.name ?? 'The team job';
      if (d.done) return { icon: '🏆', html: `${name} done by ${(d.farmers as string[]).map(f => who(f, me)).join(', ')}! +${coin}${fmt(d.coins)} and a trophy for the porch` };
      if (d.missed) return { icon: '🍂', html: `${name} ended without the team this week — next week brings a new one` };
      return { icon: '📦', html: `${W} put ${fmt(d.stored)} L of ${esc(String(d.good))} in the co-op seed store for ${name}` };
    }
  }
}

const THANKABLE = new Set(['work', 'harvest', 'sale', 'deliver', 'buy', 'gift', 'noteDone', 'milestone', 'chest']);
export const canThank = (s: GameState, e: PEntry, me: string) =>
  THANKABLE.has(e.k) && e.who !== me && (e.who === s.owner || s.members.includes(e.who));
const thanked = (s: GameState, e: PEntry, me: string) => s.presence.log.some(x => x.k === 'thanks' && x.who === me && x.d.ref === e.id);

export function ago(w: number, now = Date.now()): string {
  if (!w) return '';
  const m = Math.round((now - w) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}
function dayLabel(e: PEntry, now: number): string {
  if (!e.w) return `Day ${e.day}`;
  const d0 = new Date(now); d0.setHours(0, 0, 0, 0);
  const d = new Date(e.w); d.setHours(0, 0, 0, 0);
  const diff = Math.round((d0.getTime() - d.getTime()) / 86400000);
  return diff <= 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
}

/** The shared weekly goal card (§1a.6): a bar split by who contributed. */
export function weekGoalHtml(s: GameState, me: string): string {
  const g = s.presence.week;
  if (!g) return '';
  const got = weekProgress(g), pct = (got / g.target) * 100;
  const unit = g.kind === 'sell' ? ' L' : ' ha';
  const name = g.kind === 'sell' ? `Sell or deliver ${fmt(g.target)} L of crops` : `Work ${g.target} ha of field (plough, sow, harvest…)`;
  const parts = Object.entries(g.got).sort((a, b) => b[1] - a[1]);
  const segs = parts.map(([f, n]) => `<span style="width:${Math.min(100, (n / g.target) * 100).toFixed(1)}%;background:${colourFor(f)}" title="${esc(f)}"></span>`).join('');
  const show = (n: number) => g.kind === 'sell' ? fmt(n) : n.toFixed(n < 10 ? 1 : 0);
  return `<div class="weekgoal${g.done ? ' done' : ''}">
    <div class="wg-head"><b>🏅 This week together</b><span>${g.done ? 'Done! 🎉' : `+${coin}${fmt(g.reward)} for everyone`}</span></div>
    <p>${name}</p>
    <div class="wg-bar">${segs}</div>
    <p class="wg-who">${parts.length ? parts.map(([f, n]) => `${who(f, me, true)} ${show(n)}${unit}`).join(' · ') : 'Nobody yet — every bit anyone does counts'} <small>· ${show(got)} / ${show(g.target)}${unit} (${pct.toFixed(0)}%)</small></p>
  </div>`;
}

type Tab = 'journal' | 'notes' | 'gifts';

export function journalSheet(state: () => GameState, me: string, act: SheetActions, onClose = () => {}, start: Tab = 'journal'): Panel {
  let tab: Tab = start, filter = '';
  const panel: Panel = new Panel(() => {
    const s = state(), p = s.presence, now = Date.now();
    const farmers = [s.owner, ...s.members];
    const mine = p.gifts.filter(g => g.to === me);
    const tabs = `<div class="tabs">${(['journal', 'notes', 'gifts'] as Tab[]).map(t => `<button class="tab ${t === tab ? 'on' : ''}" data-tab="${t}">${t === 'journal' ? '📖 Journal' : t === 'notes' ? `📌 Notice board${p.notes.some(n => !n.done) ? ` (${p.notes.filter(n => !n.done).length})` : ''}` : `🎁 Gifts${mine.length ? ` (${mine.length})` : ''}`}</button>`).join('')}</div>`;
    let body = '';
    if (tab === 'journal') {
      const hand = handoffs(p.log);
      const list = p.log.filter(e => !filter || e.who === filter || e.d.to === filter).slice(-150).reverse();
      let last = '';
      const rows = list.map(e => {
        const l = lineOf(e, me);
        const lab = dayLabel(e, now);
        const sep = lab !== last ? `<li class="day">${lab}</li>` : '';
        last = lab;
        const ho = hand.get(e.id);
        const chain = ho ? `<li class="handoff">🔗 Field ${ho.field}: ${ho.steps.map(x => `${who(x.who, me, true)} ${DONE[x.op] ?? x.op}`).join(' → ')} 🤝</li>` : '';
        const ty = canThank(s, e, me) ? (thanked(s, e, me) ? '<span class="thx done">🙏</span>' : `<button class="thx" data-thanks="${e.id}" aria-label="Thanks">🙏</button>`) : '';
        return `${sep}<li class="jl${e.id > (p.seen[me] ?? 0) && e.who !== me ? ' new' : ''}"><span class="ji">${l.icon}</span><span class="jt">${l.html}<small>${e.w ? ago(e.w, now) : `Day ${e.day}`}</small></span>${ty}</li>${chain}`;
      }).join('');
      const pins = (mine.length ? `<button class="pinned" data-tab="gifts">🎁 ${mine.length} gift${mine.length > 1 ? 's' : ''} waiting for you on the porch</button>` : '')
        + p.notes.filter(n => !n.done && n.by !== me && !n.claimedBy).slice(0, 2).map(n => `<button class="pinned" data-tab="notes">📌 ${who(n.by, me, true)}: “${esc(n.text)}”</button>`).join('');
      body = `${weekGoalHtml(s, me)}${pins}
        <div class="chips">${['', ...farmers].map(f => `<button class="chip ${f === filter ? 'on' : ''}" data-filter="${esc(f)}">${f ? who(f, me, true) : 'Everyone'}</button>`).join('')}</div>
        ${rows ? `<ul class="journal">${rows}</ul>` : '<p class="note">Nothing yet — the journal fills as anyone works the farm 🌱</p>'}`;
    } else if (tab === 'notes') {
      const open = p.notes.filter(n => !n.done), done = p.notes.filter(n => n.done).slice(-5).reverse();
      const fieldOpts = s.fields.filter(f => f.owned).map(f => `<option value="${f.num}">Field ${f.num}</option>`).join('');
      const presets = ['Field needs fertiliser', 'Please sell wheat if the price is good', 'Saving for the harvester!', 'Harvest me when ripe 🌾', 'Back on the weekend 👋'];
      const card = (n: typeof p.notes[number]) => `<li class="notecard${n.done ? ' done' : ''}"><span class="jt">“${esc(n.text)}”<small>${who(n.by, me, true)}${n.field ? ` · Field ${n.field}` : ''} · ${n.w ? ago(n.w, now) : `Day ${n.day}`}${n.claimedBy ? ` · ${n.done ? '✅ done by' : '🙋 taken by'} ${who(n.claimedBy, me)}` : ''}</small></span>
        ${n.done ? '' : `<span class="nbtn">${!n.claimedBy || n.claimedBy === me ? `<button data-note="${n.id}" data-act="claim">${n.claimedBy === me ? 'Let go' : 'I’ll do it'}</button>` : ''}<button data-note="${n.id}" data-act="done">✓ Done</button></span>`}
        ${n.by === me || me === s.owner ? `<button class="x" data-note="${n.id}" data-act="remove" aria-label="Take down">✕</button>` : ''}</li>`;
      body = `<form class="noteform"><input name="text" maxlength="${NOTE_LEN}" placeholder="Leave a note for the farm (${NOTE_LEN} letters)" required>
          <select name="field"><option value="">No field</option>${fieldOpts}</select><button class="primary" type="submit">📌 Pin</button></form>
        <div class="chips">${presets.map(t => `<button class="chip" data-preset="${esc(t)}">${esc(t)}</button>`).join('')}</div>
        ${open.length ? `<ul class="journal notes">${open.map(card).join('')}</ul>` : '<p class="note">The notice board is empty. Notes are how farmers who play at different times plan together.</p>'}
        ${done.length ? `<h3>Done lately</h3><ul class="journal notes">${done.map(card).join('')}</ul>` : ''}`;
    } else {
      const others = farmers.filter(f => f !== me);
      const goods = (Object.keys(s.storage) as GoodId[]).filter(g => (s.storage[g] ?? 0) >= 1);
      const crate = (g: typeof p.gifts[number], forMe: boolean) => `<li class="giftcard"><span class="ji">${g.flower ? '🌼' : '🎁'}</span><span class="jt">${forMe ? `From ${who(g.from, me, true)}` : `For ${who(g.to, me, true)}`}<small>${g.flower ? 'a flower' : `${fmt(g.litres ?? 0)} L ${good(g.good)}`} · ${g.w ? ago(g.w, now) : `Day ${g.day}`}</small></span>${forMe ? `<button class="primary" data-open="${g.id}">Unwrap</button>` : '<small>waiting…</small>'}</li>`;
      const left = p.gifts.filter(g => g.from === me);
      body = `${mine.length ? `<h3>For you</h3><ul class="journal">${mine.map(g => crate(g, true)).join('')}</ul>` : ''}
        ${others.length ? `<h3>Leave a gift on the porch</h3>
        <form class="giftform"><label>For <select name="to">${others.map(f => `<option value="${esc(f)}">${esc(f)}</option>`).join('')}</select></label>
          <button type="button" data-flower>🌼 A flower (free, one a day)</button>
          ${goods.length ? `<label>or <select name="good">${goods.map(g => `<option value="${g}">${GOODS[g].name} (${fmt(Math.floor(s.storage[g]!))} L)</option>`).join('')}</select></label>
          <label><input name="litres" type="number" min="1" step="100" value="500" inputmode="numeric"> L</label><button class="primary" type="submit">🎁 Wrap it</button>` : '<p class="hint">Goods in storage can be gifted too.</p>'}</form>`
        : '<p class="note">Gifts are for the friends on this farm — add one under ☰ → Farmers.</p>'}
        ${left.length ? `<h3>Waiting on the porch</h3><ul class="journal">${left.map(g => crate(g, false)).join('')}</ul>` : ''}`;
    }
    return `${head('📖 Farm journal', `${farmers.length} farmer${farmers.length > 1 ? 's' : ''} · who did what, notes and gifts`)}${tabs}${body}`;
  }, el => {
    const run = async (c: Parameters<SheetActions['command']>[0], ok?: string) => {
      const r = await act.command(c);
      if (r) act.toast(r); else if (ok) act.toast(ok);
      panel.refresh(true);
    };
    el.querySelectorAll<HTMLElement>('[data-tab]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab as Tab; panel.refresh(true); }));
    el.querySelectorAll<HTMLElement>('[data-filter]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.filter!; panel.refresh(true); }));
    el.querySelectorAll<HTMLElement>('[data-thanks]').forEach(b => b.addEventListener('click', () => { act.sound('coin'); void run({ type: 'thanks', by: me, ref: +b.dataset.thanks! }, '🙏 Thanks left — they’ll see it next time'); }));
    el.querySelectorAll<HTMLElement>('[data-note]').forEach(b => b.addEventListener('click', () => void run({ type: 'noteAct', by: me, id: +b.dataset.note!, act: b.dataset.act as 'claim' })));
    el.querySelectorAll<HTMLElement>('[data-open]').forEach(b => b.addEventListener('click', () => { act.sound('kaching'); void run({ type: 'openGift', by: me, id: +b.dataset.open! }, '🎁 Unwrapped!'); }));
    const nf = el.querySelector<HTMLFormElement>('.noteform');
    if (nf) {
      el.querySelectorAll<HTMLElement>('[data-preset]').forEach(b => b.addEventListener('click', () => { (nf.elements.namedItem('text') as HTMLInputElement).value = b.dataset.preset!; }));
      nf.addEventListener('submit', e => {
        e.preventDefault();
        const text = (nf.elements.namedItem('text') as HTMLInputElement).value;
        const fv = (nf.elements.namedItem('field') as HTMLSelectElement).value;
        void run({ type: 'note', by: me, text, field: fv ? +fv : undefined }, '📌 Pinned to the notice board');
      });
    }
    const gf = el.querySelector<HTMLFormElement>('.giftform');
    if (gf) {
      const to = () => (gf.elements.namedItem('to') as HTMLSelectElement).value;
      gf.querySelector('[data-flower]')!.addEventListener('click', () => void run({ type: 'gift', by: me, to: to() }, `🌼 A flower waits for ${to()} on the porch`));
      gf.addEventListener('submit', e => {
        e.preventDefault();
        const g = (gf.elements.namedItem('good') as HTMLSelectElement | null)?.value as GoodId | undefined;
        const n = +((gf.elements.namedItem('litres') as HTMLInputElement | null)?.value ?? 0);
        if (g) void run({ type: 'gift', by: me, to: to(), good: g, litres: n }, `🎁 A gift waits for ${to()} on the porch`);
      });
    }
  }, onClose);
  return panel;
}
