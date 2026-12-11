// The farm album (§17.7, M13): a scrapbook of polaroids. Take one, star the good ones, add a caption.
import { CAPTION_LEN, MAX_MANUAL_PER_DAY, MAX_PHOTOS, manualToday, type AlbumStore, type Photo } from '../album/store';
import type { GameState } from '../sim/state';
import { Panel, head, type SheetActions } from './sheets';

const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export interface AlbumActions {
  store: AlbumStore;
  /** take a manual photo now (the sheet is hidden meanwhile); null = daily limit or failure */
  take(): Promise<Photo | null>;
}

export function albumSheet(state: () => GameState, me: string, act: SheetActions, alb: AlbumActions, onClose = () => {}): Panel {
  let photos: Photo[] = [];
  let loaded = false;
  let open: string | null = null;
  const load = async () => { photos = await alb.store.list(state().farmId); loaded = true; panel.refresh(true); };
  const panel: Panel = new Panel(() => {
    const left = Math.max(0, MAX_MANUAL_PER_DAY - manualToday(photos, me));
    const p = open ? photos.find(x => x.id === open) : null;
    if (p) {
      return `${head('📷 Album', `${esc(p.caption)}`)}
        <img class="polaroid big" src="${p.img}" alt="${esc(p.caption)}">
        <label class="note">Caption <input class="capin" maxlength="${CAPTION_LEN}" value="${esc(p.caption)}"></label>
        <div class="actions"><button data-a="star">${p.starred ? '⭐ Starred — kept forever' : '☆ Star it'}</button><button data-a="save">⬇️ Save</button><button data-a="del">🗑️ Delete</button><button data-a="back">← Back</button></div>`;
    }
    const grid = photos.map(x => `<button class="pol" data-id="${x.id}"><img class="polaroid" src="${x.img}" alt="">${x.starred ? '<i>⭐</i>' : ''}</button>`).join('');
    return `${head('📷 Album', `${photos.length} / ${MAX_PHOTOS} photos`)}
      <div class="actions"><button class="primary" data-a="take" ${left ? '' : 'disabled'}>📸 Take a photo (${left} left today)</button></div>
      ${grid ? `<div class="polgrid">${grid}</div>` : `<p class="note">${loaded ? 'No photos yet. Big moments on the farm are snapped automatically, or take one yourself.' : 'Opening the album…'}</p>`}
      <p class="note">Starred photos are kept forever; the oldest others make room after ${MAX_PHOTOS}. Photos stay on this device.</p>`;
  }, el => {
    el.querySelectorAll<HTMLElement>('[data-id]').forEach(b => b.addEventListener('click', () => { open = b.dataset.id!; panel.refresh(true); }));
    el.querySelectorAll<HTMLElement>('[data-a]').forEach(b => b.addEventListener('click', async () => {
      const a = b.dataset.a, p = open ? photos.find(x => x.id === open) : null;
      if (a === 'take') {
        const r = await alb.take();
        if (r) { act.sound('coin'); act.toast('📸 Click!'); } else act.toast('That was your last photo for today');
        return void load();
      }
      if (a === 'back') { open = null; return panel.refresh(true); }
      if (!p) return;
      if (a === 'star') { p.starred = !p.starred; await alb.store.put(p); return panel.refresh(true); }
      if (a === 'del') { await alb.store.remove(p.id); open = null; return void load(); }
      if (a === 'save') { const l = document.createElement('a'); l.href = p.img; l.download = `rooftop-acres-day${p.day}.jpg`; l.click(); }
    }));
    el.querySelector<HTMLInputElement>('.capin')?.addEventListener('change', async e => {
      const p = open ? photos.find(x => x.id === open) : null;
      if (p) { p.caption = (e.target as HTMLInputElement).value.slice(0, CAPTION_LEN); await alb.store.put(p); }
    });
  }, onClose);
  void load();
  return panel;
}
