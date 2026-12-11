// Live co-op UI (§17.8, §18, §1a.7, M8): the online pill, "Open farm to friends" with its
// code, emotes, the team-job sheet (shares, roles, seed store, the farm-night vote) and
// the small dialogs a session needs (a friend has a newer copy, the host left…).
import type { Command } from '../sim/commands';
import type { GameState } from '../sim/state';
import { GOODS, GOOD_IDS, type GoodId } from '../data/goods';
import { OP_NAME } from '../data/machines';
import { fmt } from '../render/world';
import { Panel, head } from './sheets';
import { who } from './journal';
import { colourFor } from '../account/profiles';
import {
  GOLD_TROPHIES, OPEN_FROM_DOW, ROLE_NAME, TEAM_NAME, bestSlot, onlineCount, quorum, teamLive, teamOpen, type TeamJob,
} from '../sim/team';

const h = (tag: string, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const coin = '<i class="coin"></i>';
export const EMOTES = ['👋', '🎉', '👍', '❤️', '😂', '🚜'];
const DAY_MS = 86_400_000;

export interface NetInfo { role: 'host' | 'guest'; code: string; users: string[]; host: string }
export interface CoopActions {
  info(): NetInfo | null;
  /** Start hosting this farm; resolves with the code (or throws a friendly message). */
  open(): Promise<string>;
  /** Leave the farm (back to the menu): friends still here keep it running. */
  close(): void;
  /** Owner: stop the farm being online (it no longer connects when opened). */
  offline(): void;
  emote(e: string): void;
  command(c: Command): Promise<string | null>;
  toast(t: string): void;
  showField(num: number): void;
  follow(user: string): void;
}

/** When a vote slot is, in local time: Thursday of the team week + day, 10:00 or 19:00. */
export function slotTime(t: TeamJob, slot: number): Date {
  const monday = t.week * 7 - 3; // wall day number of that Monday
  const d = new Date((monday + OPEN_FROM_DOW + Math.floor(slot / 2)) * DAY_MS);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), slot % 2 ? 19 : 10, 0, 0);
}
export const slotName = (t: TeamJob, slot: number) =>
  `${slotTime(t, slot).toLocaleDateString(undefined, { weekday: 'long' })} ${slot % 2 ? 'evening' : 'morning'}`;

export class Coop {
  /** the 🌐 pill and the emote button (go in the HUD's tools) */
  readonly pill = h('button', 'icon-btn netpill') as HTMLButtonElement;
  readonly teamBtn = h('button', 'icon-btn teambtn', '🏆') as HTMLButtonElement;
  readonly emoteBtn = h('button', 'icon-btn emotebtn', '😊') as HTMLButtonElement;
  /** status pills (waiting for host / syncing) and the emote bar */
  readonly status = h('div', 'netstatus');
  private bar = h('div', 'emotebar');
  private panel: Panel | null = null;
  private key = '';

  constructor(private state: () => GameState, private me: string, private act: CoopActions, private parent: HTMLElement) {
    for (const b of [this.pill, this.teamBtn, this.emoteBtn]) { b.type = 'button'; b.addEventListener('pointerdown', e => e.stopPropagation()); }
    this.pill.addEventListener('click', e => { e.stopPropagation(); this.openOnline(); });
    this.teamBtn.setAttribute('aria-label', 'Team job');
    this.teamBtn.addEventListener('click', e => { e.stopPropagation(); this.openTeam(); });
    this.emoteBtn.setAttribute('aria-label', 'Emotes');
    this.emoteBtn.addEventListener('click', e => { e.stopPropagation(); this.bar.classList.toggle('open'); });
    this.bar.innerHTML = EMOTES.map(e => `<button type="button" data-e="${e}">${e}</button>`).join('');
    this.bar.addEventListener('pointerdown', e => e.stopPropagation());
    this.bar.querySelectorAll<HTMLButtonElement>('[data-e]').forEach(b => b.addEventListener('click', e => {
      e.stopPropagation(); this.act.emote(b.dataset.e!); this.bar.classList.remove('open');
    }));
    parent.append(this.status, this.bar);
    this.update();
  }

  /** Cheap: called a few times a second. */
  update() {
    const n = this.act.info(), s = this.state();
    const t = s.team;
    const live = teamLive(s);
    const k = `${n?.role}|${n?.code}|${n?.users.join(',')}|${t?.kind}|${t?.done}|${live}|${teamOpen(s)}`;
    if (k !== this.key) {
      this.key = k;
      this.pill.innerHTML = n ? `🌐 <b>${n.users.length}</b>` : '🌐';
      this.pill.classList.toggle('on', !!n);
      this.pill.setAttribute('aria-label', n ? `Online: ${n.users.length} farmers` : 'Open farm to friends');
      this.emoteBtn.style.display = n ? '' : 'none';
      this.teamBtn.style.display = t ? '' : 'none';
      this.teamBtn.classList.toggle('live', live);
      this.teamBtn.classList.toggle('done', !!t?.done);
    }
    this.panel?.refresh();
  }

  setStatus(text: string | null) {
    this.status.textContent = text ?? '';
    this.status.classList.toggle('open', !!text);
  }

  // ---------------------------------------------------------------- online sheet
  openOnline() {
    this.panel?.close();
    const html = () => {
      const n = this.act.info(), s = this.state();
      const farmers = [s.owner, ...s.members];
      if (!n) return `${head('🌐 Play together', 'Friends on this farm can join you live')}
        <p>Put the farm online and it gets its own 5-letter code for good. Friends who are farmers on it join with the code
        (Rooftop Acres → <b>🤝 Join a friend</b>), and from then on the farm opens online for everyone: whoever comes along
        joins whoever is already there — with or without you. Everyone drives their own machines, live.</p>
        ${s.members.length ? `<p class="note">Farmers who can join: ${farmers.filter(f => f !== this.me).map(f => who(f, this.me)).join(', ')}</p>`
          : `<p class="note">Only farmers on this farm can join. ${s.owner === this.me ? 'Add your friends under ☰ → Farmers first.' : ''}</p>`}
        <div class="actions"><button class="primary big" data-open>🌐 Put the farm online</button></div>`;
      const on = new Set(n.users);
      return `${head(`🌐 ${esc(s.name)} is online`, 'The farm’s code — it stays the same')}
        <p class="netcode">${n.code.split('').map(c => `<b>${c}</b>`).join('')}</p>
        <p class="note">Farmers join with this code (Rooftop Acres → <b>🤝 Join a friend</b>), or just open the farm. The farm stays up
        while anyone is on it: when someone leaves, the next farmer’s phone keeps it running. When nobody is on it, it opens
        with whoever comes next — and catches up on the time it sat.</p>
        <ul class="online">${farmers.map(f => `<li class="${on.has(f) ? 'on' : ''}"><span class="dot" style="background:${on.has(f) ? '#3FAF5A' : '#bbb'}"></span>${who(f, this.me, true)}${f === n.host && on.size > 1 ? ' <small>· runs the farm</small>' : ''}${on.has(f) ? (f !== this.me ? ` <button data-follow="${esc(f)}">🎥</button>` : '') : ' <small>· away</small>'}</li>`).join('')}</ul>
        <div class="actions"><button data-share>📤 Share code</button><button data-close>🚪 Leave farm</button></div>
        ${s.owner === this.me ? '<p class="note"><button class="small ghost" data-offline>Take the farm offline…</button></p>' : ''}`;
    };
    this.panel = new Panel(html, el => {
      el.querySelector('[data-open]')?.addEventListener('click', async () => {
        try { await this.act.open(); this.update(); this.panel?.refresh(true); }
        catch (e) { this.act.toast(String((e as Error).message ?? e)); }
      });
      el.querySelector('[data-close]')?.addEventListener('click', () => { this.act.close(); this.panel?.close(); });
      el.querySelector('[data-offline]')?.addEventListener('click', async () => {
        const yes = await this.ask('Take the farm offline?', 'It will no longer open online, and friends can’t join with the code. Friends on it now finish their visit on their own copy. You can put it online again later (with a new code).', 'Take offline', 'Keep online');
        if (yes) { this.act.offline(); this.panel?.close(); }
      });
      el.querySelector('[data-share]')?.addEventListener('click', () => {
        const n = this.act.info(); if (!n) return;
        const text = `Join me on ${this.state().name} in Rooftop Acres: open the game → 🤝 Join a friend → code ${n.code}`;
        if (navigator.share) void navigator.share({ text }).catch(() => {});
        else void navigator.clipboard?.writeText(text).then(() => this.act.toast('Code copied 📋'), () => this.act.toast(`Code: ${n.code}`));
      });
      el.querySelectorAll<HTMLButtonElement>('[data-follow]').forEach(b => b.addEventListener('click', () => { this.panel?.close(); this.act.follow(b.dataset.follow!); }));
    }, () => { this.panel = null; });
    this.parent.append(this.panel.root);
  }

  // ---------------------------------------------------------------- team job sheet
  openTeam() {
    this.panel?.close();
    const html = () => {
      const s = this.state(), t = s.team;
      if (!t) return `${head('🏆 Team jobs', 'One a week, done together')}<p>Team jobs start with the week. Open the farm and they appear here.</p>`;
      const info = TEAM_NAME[t.kind];
      const need = quorum(s), on = onlineCount(s), open = teamOpen(s), live = teamLive(s);
      const farmers = [s.owner, ...s.members];
      const status = t.done ? `🏆 Done! +${coin}${fmt(t.paid ?? 0)} for the farm`
        : live ? `🟢 <b>Live now</b> — ${on} of ${farmers.length} farmers here`
        : open ? `⏳ Open until Sunday · needs ${need} farmers online together (${on} now)`
        : `🗓️ Prep this week · the finale opens on Thursday`;
      const parcels = t.parcels.map(id => s.fields.find(f => f.id === id)!).filter(Boolean);
      const total = Object.values(t.share).reduce((a, b) => a + b, 0) || 1;
      const shares = Object.entries(t.share).sort((a, b) => b[1] - a[1]);
      const mult = 1 + 0.1 * Math.max(0, Math.max(t.live.length, on) - 2);
      const best = bestSlot(t);
      const goods = GOOD_IDS.filter(g => GOODS[g].store === 'silo' && (s.storage[g] ?? 0) >= 1);
      const storeLeft = Math.max(0, t.store - t.stored) + (t.kind === 'contract' ? Math.max(0, t.target - t.got) : 0);
      return `${head(`${info.icon} ${info.name}`, status)}
        <p>${info.blurb}</p>
        ${farmers.length < 2 ? '<p class="note">Team jobs need friends: add them under ☰ → Farmers, then open the farm to them.</p>' : ''}
        ${parcels.length ? `<h3>Team fields</h3><ul class="teamfields">${parcels.map(f => `<li><button data-field="${f.num}">🤝 Field ${f.num}</button> <span>${(f.rect.w * f.rect.h / 10000).toFixed(2)} ha · ${f.state.toLowerCase().replace('_', ' ')}${f.crop ? ' · ' + esc(f.crop) : ''}</span></li>`).join('')}</ul>
          <p class="note">${t.prep.length ? `<b>Prep (any time, alone is fine):</b> ${t.prep.map(k => OP_NAME[k].toLowerCase()).join(', ')}. ` : ''}${t.finale ? `<b>Finale (together, Thu–Sun):</b> ${OP_NAME[t.finale].toLowerCase()} — by hand, each farmer on a machine. The co-op pays fuel and seed.` : ''}</p>` : ''}
        ${t.kind === 'contract' ? `<h3>Mill contract</h3><div class="weekgoal"><span class="bar"><span style="width:${Math.min(100, t.got / t.target * 100)}%"></span></span><small>${fmt(t.got)} / ${fmt(t.target)} L to Riverside Mill · trailer deliveries count while the team is online together</small></div>` : ''}
        <h3>📦 Co-op seed store <small>(prep)</small></h3>
        <div class="weekgoal"><span class="bar"><span style="width:${Math.min(100, t.stored / t.store * 100)}%"></span></span><small>${fmt(t.stored)} / ${fmt(t.store)} L · each litre adds to your share and the reward</small></div>
        ${!t.done && storeLeft > 0 ? (goods.length ? `<div class="storeform">${goods.map(g => `<button data-store="${g}">+ ${fmt(Math.min(storeLeft, Math.floor(s.storage[g] ?? 0), 1000))} L ${esc(GOODS[g].name.toLowerCase())}</button>`).join('')}</div>` : '<p class="note">Harvest some grain to fill the store.</p>') : ''}
        <h3>Who did what</h3>
        ${shares.length ? `<div class="sharebar">${shares.map(([f, n]) => `<span style="width:${n / total * 100}%;background:${colourFor(f)}" title="${esc(f)}"></span>`).join('')}</div>
          <ul class="shares">${shares.map(([f, n]) => `<li>${who(f, this.me, true)} ${Math.round(n / total * 100)}% <small>${(t.roles[f] ?? []).map(r => ROLE_NAME[r]).join(' · ')}${t.prepShare[f] ? ' · prep ✓' : ''}</small></li>`).join('')}</ul>`
          : '<p class="note">Nobody has started yet — prep counts for whoever does it.</p>'}
        <h3>Reward</h3>
        <p>${coin}${fmt(t.reward)} ${mult > 1 ? `× ${mult.toFixed(1)} (bigger team)` : ''} + the seed store bonus, a 🏆 trophy for the porch${(s.trophies?.length ?? 0) + 1 >= GOLD_TROPHIES ? ' and the <b>Co-op Gold</b> machines in the shop' : ''}. Each farmer beyond two adds +10%.</p>
        ${!t.done ? `<h3>🌙 Plan a farm night</h3>
          <p class="note">Tick when you can make it${best !== null ? ` · most can do <b>${slotName(t, best)}</b> (${t.votes[best].length})` : ''}.</p>
          <div class="votes">${[0, 1, 2, 3, 4, 5, 6, 7].map(i => { const v = t.votes[i] ?? []; const mine = v.includes(this.me); return `<button class="chip ${mine ? 'on' : ''}" data-vote="${i}">${slotName(t, i)}${v.length ? ` <b>${v.length}</b>` : ''}</button>`; }).join('')}</div>` : ''}
        ${s.trophies?.length ? `<h3>Trophies</h3><ul class="journal">${s.trophies.slice().reverse().map(tr => `<li><span class="ico">🏆</span><span>${esc(tr.name)} · Day ${tr.day}<small>${tr.farmers.map(f => who(f, this.me)).join(', ')}</small></span></li>`).join('')}</ul>` : ''}`;
    };
    this.panel = new Panel(html, el => {
      el.querySelectorAll<HTMLButtonElement>('[data-field]').forEach(b => b.addEventListener('click', () => { this.panel?.close(); this.act.showField(Number(b.dataset.field)); }));
      el.querySelectorAll<HTMLButtonElement>('[data-store]').forEach(b => b.addEventListener('click', async () => {
        const g = b.dataset.store as GoodId;
        const r = await this.act.command({ type: 'teamStore', by: this.me, good: g, litres: 1000 });
        this.act.toast(r ?? `📦 Into the co-op seed store — thank you!`);
        this.panel?.refresh(true);
      }));
      el.querySelectorAll<HTMLButtonElement>('[data-vote]').forEach(b => b.addEventListener('click', async () => {
        const slot = Number(b.dataset.vote), t = this.state().team;
        const on = !(t?.votes[slot] ?? []).includes(this.me);
        const r = await this.act.command({ type: 'teamVote', by: this.me, slot, on });
        if (r) this.act.toast(r);
        this.panel?.refresh(true);
      }));
    }, () => { this.panel = null; });
    this.parent.append(this.panel.root);
  }

  // ---------------------------------------------------------------- dialogs
  /** A yes / no question as a small card; resolves true for yes. */
  ask(title: string, text: string, yes: string, no: string): Promise<boolean> {
    return new Promise(done => {
      const el = h('div', 'sheet-backdrop open away');
      el.innerHTML = `<div class="sheet"><h2>${title}</h2><p>${text}</p><div class="actions"><button data-no>${no}</button><button class="primary" data-yes>${yes}</button></div></div>`;
      el.addEventListener('pointerdown', e => e.stopPropagation());
      el.querySelector('[data-yes]')!.addEventListener('click', () => { el.remove(); done(true); });
      el.querySelector('[data-no]')!.addEventListener('click', () => { el.remove(); done(false); });
      this.parent.append(el);
    });
  }
  /** A message with one button. */
  tell(title: string, text: string, ok: string, then: () => void) {
    const el = h('div', 'sheet-backdrop open away');
    el.innerHTML = `<div class="sheet"><h2>${title}</h2><p>${text}</p><button class="primary big" data-ok>${ok}</button></div>`;
    el.addEventListener('pointerdown', e => e.stopPropagation());
    el.querySelector('[data-ok]')!.addEventListener('click', () => { el.remove(); then(); });
    this.parent.append(el);
  }
}
