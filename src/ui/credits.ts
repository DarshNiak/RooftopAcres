// Credits (§21.4, M13 step 4): a night sky over the old rooftop with one named star per
// farmer, the credits rolling up, then the sky turns to dawn over the farm's horizon:
// "From the rooftop to our own fields." Gamertags only. From My Farms and ☰ → About.

import { colourFor } from '../account/profiles';
import { STUDIO } from '../config';

const h = (tag: string, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const esc = (t: string) => t.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** A stable spot in the sky for a name (no randomness: the same friend shines in the same place). */
function spot(name: string, i: number): [number, number] {
  let x = 2166136261;
  for (let k = 0; k < name.length; k++) x = Math.imul(x ^ name.charCodeAt(k), 16777619) >>> 0;
  return [8 + ((x % 1000) / 1000) * 76, 6 + (((x >>> 10) % 1000) / 1000) * 34 + (i % 3) * 4];
}

const dust = (n: number) => {
  // a small fixed generator: the same sky every time, but no tidy rows
  let r = 1234567;
  const rnd = () => (r = (Math.imul(r, 1103515245) + 12345) >>> 0) / 4294967296;
  return Array.from({ length: n }, () =>
    `<i style="left:${(rnd() * 100).toFixed(1)}%;top:${(rnd() * 64).toFixed(1)}%;animation-delay:${(rnd() * 3).toFixed(1)}s;transform:scale(${(0.6 + rnd()).toFixed(2)})"></i>`).join('');
};

const ROLL: [string, string[]][] = [
  ['Built with', ['three.js — the 3D world', 'Vite & TypeScript', 'Trystero — playing together, phone to phone', 'Firebase — the farm in the cloud']],
  ['Sound', ['Every engine, bird and tune is made live in your browser — no recordings']],
  ['Willowbrook Valley', ['Old Rusty, the first tractor', 'Bill, the hired hand', 'The neighbour grandpa and his tips', 'Valley Freight & the Co-op']],
];

/** Roll the credits for these farmers (gamertags); resolves when closed. */
export function playCredits(parent: HTMLElement, farmers: string[]): Promise<void> {
  return new Promise(resolve => {
    const names = [...new Set(farmers.filter(Boolean))].slice(0, 40);
    const root = h('div', 'credits');
    const sky = h('div', 'csky', `<div class="cdust">${dust(60)}</div><div class="cmoon"></div><div class="csun"></div>`);
    names.forEach((n, i) => {
      const [x, y] = spot(n, i);
      sky.insertAdjacentHTML('beforeend', `<span class="cstar" style="left:${x}%;top:${y}%;--c:${colourFor(n)};animation-delay:${1.2 + i * 0.6}s"><i></i><b>${esc(n)}</b></span>`);
    });
    const roof = h('div', 'croof', '<div class="chimney"></div>');
    const land = h('div', 'cland', '<div class="hill a"></div><div class="hill b"></div><div class="rows"></div><span class="barn">🏚️</span><span class="trac">🚜</span><span class="sunf">🌻</span>');
    const roll = h('div', 'croll');
    roll.innerHTML = `<h1>Rooftop Acres</h1><p class="by">A game by ${esc(STUDIO)}</p>
      <h3>The farmers</h3>${names.length ? names.map(n => `<p class="fname" style="color:${colourFor(n)}">${esc(n)}</p>`).join('') : '<p>You</p>'}
      ${ROLL.map(([t, ls]) => `<h3>${t}</h3>${ls.map(l => `<p>${esc(l)}</p>`).join('')}`).join('')}
      <h3>And you</h3><p>Thanks for farming 🌻</p>`;
    const end = h('div', 'cend', `<p class="line">From the rooftop to our own fields.</p><p class="by">A Game by RTE.</p><button type="button" class="primary cback">Back to the farm</button>`);
    const close = h('button', 'cclose', '✕') as HTMLButtonElement;
    close.setAttribute('aria-label', 'Close');
    const hint = h('div', 'chint', 'Tap to speed up');
    root.append(sky, land, roof, roll, end, close, hint);
    parent.append(root);

    let y = 0, last = performance.now(), fast = false, raf = 0, done = false;
    const finish = () => {
      if (done) return; done = true;
      cancelAnimationFrame(raf);
      root.classList.add('out');
      setTimeout(() => { root.remove(); resolve(); }, 450);
    };
    const dawn = () => { root.classList.add('dawn'); hint.remove(); };
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      y += dt * (fast ? 150 : 38);
      roll.style.transform = `translateY(${-y}px)`;
      // the roll starts below the screen and is gone once it has passed the top
      if (y > roll.offsetHeight + root.clientHeight) { dawn(); return; }
      raf = requestAnimationFrame(tick);
    };
    root.addEventListener('pointerdown', e => e.stopPropagation());
    root.addEventListener('click', e => {
      if (e.target === close || (e.target as HTMLElement).classList.contains('cback')) { finish(); return; }
      if (!root.classList.contains('dawn')) fast = !fast;
    });
    raf = requestAnimationFrame(tick);
  });
}
