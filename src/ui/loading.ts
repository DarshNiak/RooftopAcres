// A calm loading screen for the moments the game waits on the network: fetching farms,
// looking for friends. Shows what is happening, never just a bare message and a button.
export interface Loading {
  /** change the line under the title (and the little step list) */
  say(text: string): void;
  /** offer a way out after `after` ms (e.g. "Play offline instead") */
  skip(label: string, after: number, fn: () => void): void;
  /** a big button above the way out (e.g. "Close the other window and play here") */
  action(label: string, fn: () => void): void;
  remove(): void;
  el: HTMLElement;
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function showLoading(parent: HTMLElement, title: string, text: string): Loading {
  const el = document.createElement('div');
  el.className = 'finder loading';
  el.innerHTML = `<div class="fcard">
    <h2>${esc(title)}</h2>
    <div class="road" aria-hidden="true"><span class="tractor">🚜</span><i class="dash"></i></div>
    <p class="msg" role="status" aria-live="polite">${esc(text)}</p>
    <div class="actbox"></div>
    <div class="skipbox"></div>
  </div>`;
  parent.append(el);
  const msg = el.querySelector('.msg')!, box = el.querySelector<HTMLElement>('.skipbox')!, act = el.querySelector<HTMLElement>('.actbox')!;
  let timer = 0;
  return {
    el,
    say: t => { msg.textContent = t; },
    skip: (label, after, fn) => {
      clearTimeout(timer);
      box.innerHTML = '';
      timer = setTimeout(() => {
        const b = document.createElement('button');
        b.className = 'linkbtn'; b.textContent = label;
        b.addEventListener('click', fn);
        box.append(b);
        box.classList.add('show');
      }, after) as unknown as number;
    },
    action: (label, fn) => {
      act.innerHTML = '';
      if (!label) return;
      const b = document.createElement('button');
      b.className = 'primary big'; b.textContent = label;
      b.addEventListener('click', fn);
      act.append(b);
    },
    remove: () => { clearTimeout(timer); el.remove(); },
  };
}
