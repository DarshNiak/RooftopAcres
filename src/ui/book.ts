// The Farm Book sheet (§15.4–15.5, M12): collection pages with stamps, and the Valley Legend checklist.
import { BOOK, PAGES, type PageId } from '../data/book';
import { bookDone, hasEntry, legendDone, legendProgress } from '../sim/book';
import type { GameState } from '../sim/state';
import { fmt } from '../render/world';
import { Panel, head, type SheetActions } from './sheets';

const coin = '<i class="coin"></i>';
const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export function bookSheet(state: () => GameState, me: string, _act: SheetActions, onClose = () => {}): Panel {
  let open: PageId | '' = '';
  const panel: Panel = new Panel(() => {
    const s = state();
    const rec = (id: string) => s.book?.find(r => r.id === id);
    const total = BOOK.length, done = bookDone(s);
    const legend = legendProgress(s), legendOk = legendDone(s);
    if (!open) open = (PAGES.find(p => BOOK.some(e => e.page === p.id && !hasEntry(s, e.id)))?.id ?? 'crops');
    const lines = legend.map(l => {
      const pct = Math.min(100, Math.round(100 * l.got / l.want));
      return `<div class="legrow ${l.got >= l.want ? 'ok' : ''}"><span>${l.icon} ${l.text}</span><b>${l.id === 'earned' ? `${fmt(l.got)} / ${fmt(l.want)}` : `${l.got} / ${l.want}`}</b><span class="bar"><i style="width:${pct}%"></i></span></div>`;
    }).join('');
    const pages = PAGES.map(p => {
      const list = BOOK.filter(e => e.page === p.id), n = list.filter(e => hasEntry(s, e.id)).length;
      const body = open === p.id ? list.map(e => {
        const r = rec(e.id);
        return r
          ? `<div class="entry got"><span class="mico">${e.icon}</span><span class="name">${esc(e.name)}<small>${esc(e.text)} · Day ${r.day}${r.by !== me ? ` · ${esc(r.by)}` : ''}${e.coins ? ` · +${fmt(e.coins)}` : ''}</small></span><span class="stamp">✔</span></div>`
          : `<div class="entry"><span class="mico">🔒</span><span class="name">${esc(e.name)}<small>${esc(e.text)}${e.coins ? ` · ${coin}${fmt(e.coins)}` : ''}</small></span></div>`;
      }).join('') : '';
      return `<button class="bookpage ${open === p.id ? 'on' : ''}" data-page="${p.id}"><span>${p.icon} ${p.name}</span><b>${n} / ${list.length}</b></button>${body}`;
    }).join('');
    return `${head('📖 Farm Book', `${done} / ${total} stamps${s.title ? ` · 🏷️ ${esc(s.title)}` : ''}`)}
      <div class="legend ${legendOk ? 'done' : ''}"><h3>${legendOk ? '👑 Valley Legend!' : '👑 Valley Legend'}</h3>
        ${legendOk ? `<p class="note">Everything is done — the golden sign by the gate carries every farmer's name. Play on as long as you like.</p>` : '<p class="note">The endgame: finish these and the farm becomes a legend. Play carries on forever after.</p>'}
        ${lines}</div>
      <h3>Pages</h3>${pages}
      <p class="note">Stamps fill in by themselves as the farm does things. Each one shows who earned it and on which day.</p>`;
  }, el => {
    el.querySelectorAll<HTMLElement>('[data-page]').forEach(b => b.addEventListener('click', () => {
      const id = b.dataset.page as PageId;
      open = open === id ? '' : id;
      if (!open) open = id === 'crops' ? 'animals' : 'crops';
      panel.refresh(true);
    }));
  }, onClose);
  return panel;
}
