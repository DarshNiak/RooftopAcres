// The crew sheet (§14, M11): hire hands, give each up to three routine cards, see what they are doing.
import { CROPS, PLANTER_CROPS, SEEDER_CROPS, type CropId } from '../data/crops';
import { GOODS, GOOD_IDS, type GoodId } from '../data/goods';
import { KEEP_LITRES, MAX_ROUTINES, MAX_WORKERS, PER_WORKER, RULES, RULE_KINDS, SELL_PCTS, WORKER_WAGE, type RuleKind, type RuleSpec } from '../data/workers';
import { crewOf, routineCount, type Routine, type Worker } from '../sim/workers';
import type { GameState } from '../sim/state';
import { fmt } from '../render/world';
import { Panel, head, type SheetActions } from './sheets';

const coin = '<i class="coin"></i>';
const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const SOW: CropId[] = [...SEEDER_CROPS, ...PLANTER_CROPS].filter(c => c !== 'grass');

export function crewSheet(state: () => GameState, me: string, act: SheetActions, onClose = () => {}): Panel {
  let confirm = '';
  /** the routine being put together on one worker's card */
  let adding: { w: number; kind?: RuleKind; field?: number; crop?: CropId; good?: GoodId; pct?: number; keep?: number } | null = null;
  const panel: Panel = new Panel(() => {
    const s = state();
    const hands = crewOf(s), full = hands.length >= MAX_WORKERS;
    const poor = s.money < WORKER_WAGE * 3;
    const cards = hands.map(w => card(s, w)).join('');
    return `${head('🧑‍🌾 Crew', `${coin}${fmt(s.money)} · ${hands.length} / ${MAX_WORKERS} hands · ${routineCount(s)} / ${MAX_ROUTINES} routines`)}
      ${cards || '<p class="note">No one works here yet — it is all you. A hired hand costs a small wage each morning and can be given routines so the farm looks after itself.</p>'}
      <div class="good shopitem pen ${poor ? 'saving' : ''}"><span class="mico">🧑‍🌾</span>
        <span class="name">Hire a hand<small>${coin}${fmt(WORKER_WAGE)} a day each, paid every morning · keeps working while the game is closed</small></span>
        <button class="${full ? 'muted' : 'primary'}" data-act="hire" ${full ? 'disabled' : ''}>Hire</button></div>
      <p class="note">Hands use your own machines (or a contractor to harvest if you have none) and the usual fuel, seed and driver costs. Everything here is optional.</p>`;
  }, el => {
    const run = async (c: Parameters<SheetActions['command']>[0], ok = '') => {
      const r = await act.command(c);
      confirm = '';
      if (r) { act.toast(r); act.sound('error'); } else { if (ok) act.toast(ok); act.sound('coin'); }
      panel.refresh(true);
    };
    const redraw = () => panel.refresh(true);
    el.querySelectorAll<HTMLElement>('[data-act]').forEach(b => b.addEventListener('click', () => {
      const a = b.dataset.act, w = Number(b.dataset.w);
      if (a === 'hire') return void run({ type: 'hireWorker', by: me }, '🧑‍🌾 Welcome aboard!');
      if (a === 'fire') { if (confirm !== `fire:${w}`) { confirm = `fire:${w}`; return redraw(); } return void run({ type: 'fireWorker', by: me, worker: w }, 'Wished them well 👋'); }
      if (a === 'drop') return void run({ type: 'removeRoutine', by: me, worker: w, routine: Number(b.dataset.r) });
      if (a === 'new') { adding = adding?.w === w ? null : { w }; return redraw(); }
      if (!adding) return;
      if (a === 'kind') {
        const kind = b.dataset.k as RuleKind;
        if (kind === 'animals' || kind === 'goods') { adding = null; return void run({ type: 'addRoutine', by: me, worker: w, rule: { kind } }, '🔁 Routine added'); }
        adding.kind = kind; return redraw();
      }
      if (a === 'pickfield') { adding.field = Number(b.dataset.v); return redraw(); }
      if (a === 'pickcrop') { adding.crop = b.dataset.v as CropId; return redraw(); }
      if (a === 'pickgood') { adding.good = b.dataset.v as GoodId; return redraw(); }
      if (a === 'pickpct') { adding.pct = Number(b.dataset.v); return redraw(); }
      if (a === 'pickkeep') { adding.keep = Number(b.dataset.v); return redraw(); }
      if (a === 'save') {
        const ad = adding; adding = null;
        const rule: RuleSpec = { kind: ad.kind!, field: ad.field, crop: ad.crop, good: ad.good, pct: ad.pct, keep: ad.keep };
        return void run({ type: 'addRoutine', by: me, worker: ad.w, rule }, '🔁 Routine added');
      }
    }));
  }, onClose);

  function card(s: GameState, w: Worker): string {
    const job = w.job !== undefined ? s.jobs.find(j => j.id === w.job) : undefined;
    const f = job ? s.fields.find(x => x.id === job.fieldId) : undefined;
    const status = job && f ? `🚜 ${job.kind === 'harvest' ? 'Harvesting' : job.kind === 'plough' ? 'Ploughing' : job.kind === 'sow' ? 'Sowing' : job.kind === 'fertilise' ? 'Fertilising' : 'Cultivating'} Field ${f.num}` : w.routines.length ? '☕ Waiting for the next thing to do' : '💤 No routines yet';
    const rows = w.routines.map(r => `<div class="routine"><span>${describe(s, r)}${r.note ? `<small>⏳ ${esc(r.note)}</small>` : ''}</span><button class="icon" data-act="drop" data-w="${w.id}" data-r="${r.id}" aria-label="Remove">✕</button></div>`).join('');
    const room = w.routines.length < PER_WORKER && routineCount(s) < MAX_ROUTINES;
    return `<div class="pen card2">
      <div class="penhead"><span class="mico">${w.face}</span><b>${esc(w.name)}</b> <span class="cnt">${w.tasks} tasks</span></div>
      <div class="penstats"><span>${status}</span><span>${coin}${WORKER_WAGE}/day</span></div>
      ${rows}
      ${adding?.w === w.id ? builder(s) : ''}
      <div class="penbtns">
        <button data-act="new" data-w="${w.id}" ${room ? '' : 'disabled'} class="${adding?.w === w.id ? 'on' : ''}">＋ Routine</button>
        <button data-act="fire" data-w="${w.id}">${confirm === `fire:${w.id}` ? 'Sure? Tap again' : 'Let go'}</button></div></div>`;
  }

  function describe(s: GameState, r: Routine): string {
    const d = RULES[r.kind];
    if (r.kind === 'field') { const f = s.fields.find(x => x.id === r.field); return `${d.icon} <b>Field ${f?.num ?? '?'}</b> · ${CROPS[r.crop!].name} · plough → sow → harvest`; }
    if (r.kind === 'sell') return `${d.icon} Sell <b>${GOODS[r.good as GoodId].name}</b> at ${r.pct}% of normal${r.keep ? ` · keep ${fmt(r.keep)} L` : ''}`;
    return `${d.icon} ${d.name}`;
  }

  function builder(s: GameState): string {
    const a = adding!;
    const chip = (act2: string, v: string | number, label: string, on: boolean) => `<button class="chip ${on ? 'on' : ''}" data-act="${act2}" data-w="${a.w}" data-v="${v}">${label}</button>`;
    if (!a.kind) {
      const taken = new Set(crewOf(s).flatMap(w => w.routines.map(r => r.kind)));
      return `<div class="builder"><small>What should they do?</small><div class="chips">${RULE_KINDS.map(k =>
        `<button class="chip" data-act="kind" data-w="${a.w}" data-k="${k}" ${(k === 'animals' || k === 'goods') && taken.has(k) ? 'disabled' : ''} title="${RULES[k].text}">${RULES[k].icon} ${RULES[k].name}</button>`).join('')}</div></div>`;
    }
    if (a.kind === 'field') {
      const used = new Set(crewOf(s).flatMap(w => w.routines.filter(r => r.kind === 'field').map(r => r.field)));
      const fields = s.fields.filter(f => f.owned && !used.has(f.id));
      return `<div class="builder"><small>${RULES.field.text}</small>
        <div class="chips">${fields.map(f => chip('pickfield', f.id, `Field ${f.num}`, a.field === f.id)).join('') || '<small>Every field already has someone</small>'}</div>
        <div class="chips">${SOW.map(c => chip('pickcrop', c, CROPS[c].name, a.crop === c)).join('')}</div>
        <button class="primary" data-act="save" data-w="${a.w}" ${a.field && a.crop ? '' : 'disabled'}>Add routine</button></div>`;
    }
    return `<div class="builder"><small>${RULES.sell.text}</small>
      <div class="chips">${GOOD_IDS.map(g => chip('pickgood', g, GOODS[g].name, a.good === g)).join('')}</div>
      <small>Sell when the price is at least…</small><div class="chips">${SELL_PCTS.map(p => chip('pickpct', p, `${p}%`, a.pct === p)).join('')}</div>
      <small>Keep in the silo…</small><div class="chips">${KEEP_LITRES.map(k => chip('pickkeep', k, k ? `${fmt(k)} L` : 'nothing', a.keep === k)).join('')}</div>
      <button class="primary" data-act="save" data-w="${a.w}" ${a.good && a.pct && a.keep !== undefined ? '' : 'disabled'}>Add routine</button></div>`;
  }
  return panel;
}
