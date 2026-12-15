// Live co-op UI (§17.8, §18, §1a.7, M8): the online pill, "Open farm to friends" with its
// code, emotes, the team-job sheet (shares, roles, seed store, the farm-night vote) and
// the small dialogs a session needs (a friend has a newer copy, the host left…).
import type { Command } from '../sim/commands';
import type { GameState } from '../sim/state';
import { GOODS, GOOD_IDS, type GoodId } from '../data/goods';
import { OP_NAME } from '../data/machines';
import { fmt } from '../render/world';
import { Panel, head } from './sheets';
import { who, ago } from './journal';
import { avatar, inviteLink } from './menu';
import { titleOf } from '../sim/titles';
import { KEEPSAKES, KEEPSAKE_NAME, type Keepsake } from '../sim/presence';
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
  /** the farmer list changed (refresh the top strip) */
  /** The farmers list changed (`removed`: the owner took this farmer off). */
  farmersChanged(removed?: string): void;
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

  // ---------------------------------------------------------------- farmers & online sheet
  /** What's typed in "add a friend" (kept when the sheet redraws because someone came online). */
  private draft = ''; private err = '';
  /** One place for the farm's people: who's on it (add / remove), who's online, the farm code, keepsakes. */
  openOnline() {
    this.panel?.close();
    this.err = '';
    const html = () => {
      const n = this.act.info(), s = this.state(), p = s.presence;
      const farmers = [s.owner, ...s.members];
      const owner = s.owner === this.me;
      const on = new Set(n?.users ?? []);
      const row = (f: string) => {
        const ti = titleOf(s, f), k = p?.keepsakes[f], played = p?.played[f];
        const here = on.has(f);
        const when = here ? (f === n?.host && on.size > 1 ? 'online · runs the farm' : 'online now')
          : played ? (Date.now() - played < DAY_MS ? 'played today' : `played ${ago(played)}`) : f === this.me ? '' : 'not played yet';
        return `<li class="${here ? 'on' : ''}">
          <span class="who2">${n ? `<span class="dot" style="background:${here ? '#3FAF5A' : '#bbb'}"></span>` : ''}${avatar(f, f === this.me ? 'You' : f)}${f === s.owner ? ' <span class="tag">👑</span>' : ''}</span>
          <span class="minfo">${ti ? `<span class="ftitle">${ti.icon} ${ti.name}</span> ` : ''}${k ? KEEPSAKE_NAME[k].split(' ')[0] : ''}${when ? ` <small>${when}</small>` : ''}</span>
          <span class="macts">${here && f !== this.me ? `<button type="button" class="small" data-follow="${esc(f)}" aria-label="Follow ${esc(f)}">🎥</button>` : ''}${owner && f !== s.owner ? `<button type="button" class="ghost small" data-remove="${esc(f)}">Remove</button>` : ''}</span>
        </li>`;
      };
      const mine = p?.keepsakes[this.me];
      return `${head(n ? `🌐 ${esc(s.name)} is online` : '👥 Farmers & playing together', n ? `${on.size} of ${farmers.length} farmers here now` : 'Who can open this farm, and how to play live')}
        <h3>👥 Farmers on this farm</h3>
        <ul class="members farmlist">${farmers.map(row).join('')}</ul>
        ${owner ? `<form class="form inline addfarmer" autocomplete="off">
          <input name="user" maxlength="16" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Friend's username" value="${esc(this.draft)}">
          <button class="primary" type="submit">Add</button>
        </form><p class="err">${esc(this.err)}</p>` : `<p class="hint">Only the owner (${esc(s.owner)}) can add farmers.</p>`}
        ${n ? `<h3>🔑 The farm’s code</h3>
          <p class="netcode">${n.code.split('').map(c => `<b>${c}</b>`).join('')}</p>
          <p class="note">Farmers join with this code (Rooftop Acres → <b>🤝 Join a friend</b>), or just open the farm. It stays up while anyone is on it; when nobody is, it opens with whoever comes next and catches up on the time it sat.</p>
          <div class="actions"><button data-share>📤 Share code</button><button data-close>🚪 Leave farm</button></div>
          ${owner ? '<p class="note"><button class="small ghost" data-offline>Take the farm offline…</button></p>' : ''}`
        : `<h3>🌐 Play together live</h3>
          <p class="note">Put the farm online and it gets its own 5-letter code for good. ${farmers.length > 1 ? 'The farmers above' : 'Farmers you add above'} join with it (Rooftop Acres → <b>🤝 Join a friend</b>); from then on the farm opens online for everyone, with or without you. Everyone drives their own machines, live.</p>
          <div class="actions"><button class="primary big" data-open>🌐 Put the farm online</button></div>`}
        <p class="hint">🏅 Every Monday the journal hands out fun titles for last week — one each, never a ranking. Everyone who played gets at least a 🌻.</p>
        <h3>🏡 Your keepsake on the porch</h3><p class="hint">Something of yours by the farmhouse door — it glows on days you play.</p>
        <div class="keeps">${KEEPSAKES.map(k => `<button type="button" class="chip ${mine === k ? 'on' : ''}" data-keep="${k}">${KEEPSAKE_NAME[k]}</button>`).join('')}</div>`;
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
        const text = `Join me on ${this.state().name} in Rooftop Acres! Tap ${inviteLink(n.code)} — or open the game → 🤝 Join a friend → code ${n.code}`;
        if (navigator.share) void navigator.share({ text }).catch(() => {});
        else void navigator.clipboard?.writeText(text).then(() => this.act.toast('Code copied 📋'), () => this.act.toast(`Code: ${n.code}`));
      });
      el.querySelectorAll<HTMLButtonElement>('[data-follow]').forEach(b => b.addEventListener('click', () => { this.panel?.close(); this.act.follow(b.dataset.follow!); }));
      el.querySelectorAll<HTMLButtonElement>('[data-remove]').forEach(b => b.addEventListener('click', async () => {
        const user = b.dataset.remove!;
        if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = `Remove ${user}?`; b.classList.add('warn'); return; }
        const r = await this.act.command({ type: 'removeMember', by: this.me, user });
        this.err = r ?? '';
        if (!r) this.act.toast(`${user} can no longer open this farm`);
        this.act.farmersChanged(r ? undefined : user); this.panel?.refresh(true);
      }));
      const form = el.querySelector<HTMLFormElement>('form.addfarmer');
      const input = form?.querySelector('input');
      input?.addEventListener('input', () => { this.draft = input.value; });
      form?.addEventListener('submit', async ev => {
        ev.preventDefault();
        const user = (input?.value ?? '').trim().toLowerCase();
        const r = await this.act.command({ type: 'addMember', by: this.me, user });
        this.err = r ?? '';
        if (!r) {
          this.draft = '';
          // a farm with friends on it is a live farm: put it online now, so when they open it they join you
          if (!this.act.info()) {
            try { await this.act.open(); this.act.toast(`${user} can now join — the farm is online 🌐`); this.update(); }
            catch { this.act.toast(`${user} is on the farm 🤝 — it goes online when there's a connection`); }
          } else this.act.toast(`${user} can now join this farm 🤝`);
        }
        this.act.farmersChanged(); this.panel?.refresh(true);
      });
      el.querySelectorAll<HTMLButtonElement>('[data-keep]').forEach(b => b.addEventListener('click', async () => {
        const r = await this.act.command({ type: 'keepsake', by: this.me, item: b.dataset.keep! });
        if (r) this.act.toast(r); else this.act.toast(`${KEEPSAKE_NAME[b.dataset.keep as Keepsake]} is on the porch 🏡`);
        this.panel?.refresh(true);
      }));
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
        ${farmers.length < 2 ? '<p class="note">Team jobs need friends: add them under 🌐, then put the farm online.</p>' : ''}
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
