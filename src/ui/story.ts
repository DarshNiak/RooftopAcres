// Story intro (§25.1, M13 step 3): four short cards — the rooftop, scattered friends, the old
// farm, let's go — shown once when a new farm is made (and again from ☰ → About). Tap to go on,
// Skip to leave. Plain DOM + CSS scenes, about 20 s if you just watch.

const h = (tag: string, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };

const stars = (n: number) => Array.from({ length: n }, (_, i) => {
  // fixed spots (no randomness needed): a soft spread over the sky
  const x = (i * 37 + 11) % 100, y = (i * 23 + 7) % 55, d = (i % 5) * 0.6;
  return `<i style="left:${x}%;top:${y}%;animation-delay:${d}s"></i>`;
}).join('');

const CARDS: { cls: string; scene: string; text: string }[] = [
  {
    cls: 'night',
    scene: `<div class="stars">${stars(40)}</div><div class="moon"></div>
      <div class="roof"><span class="pal">🧑</span><span class="pal">👩</span><span class="pal">🧑‍🦱</span><span class="pal">👧</span></div>`,
    text: 'We always said we’d do something together one day.',
  },
  {
    cls: 'dusk',
    scene: `<div class="towns"><span>🏙️</span><span>🌆</span><span>🏘️</span><span>🌃</span></div><div class="dots"><i></i><i></i><i></i></div>`,
    text: 'Years later, scattered across towns and time zones…',
  },
  {
    cls: 'dawn',
    scene: `<div class="sun"></div><div class="hills"></div><div class="farm"><span class="barn">🏚️</span><span class="rusty">🚜<b class="puff"></b></span></div>`,
    text: '…we pooled our savings and bought an old farm in Willowbrook Valley.',
  },
  {
    cls: 'day',
    scene: `<div class="sun big"></div><div class="fields"><span>🌾</span><span>🌱</span><span>🌻</span></div><div class="flag">🚩</div>`,
    text: 'Now any one of us can open it, anytime, and keep it growing. Let’s go!',
  },
];

/** Play the four cards; resolves when done or skipped. */
export function playStory(parent: HTMLElement, farmName = ''): Promise<void> {
  return new Promise(resolve => {
    const root = h('div', 'story');
    const card = h('div', 'scard');
    const dots = h('div', 'sdots', CARDS.map(() => '<i></i>').join(''));
    const skip = h('button', 'sskip', 'Skip ⏭') as HTMLButtonElement;
    const tap = h('div', 'stap', 'Tap to continue');
    root.append(card, dots, skip, tap);
    parent.append(root);
    let i = -1, timer = 0;
    const end = () => { clearTimeout(timer); root.classList.add('out'); setTimeout(() => { root.remove(); resolve(); }, 450); };
    const show = (n: number) => {
      if (n >= CARDS.length) { end(); return; }
      i = n;
      const c = CARDS[n];
      const text = n === CARDS.length - 1 && farmName ? `${c.text.replace('Let’s go!', '')}<br><b>Welcome to ${farmName.replace(/[&<>"']/g, '')}!</b>` : c.text;
      card.className = `scard ${c.cls}`;
      card.innerHTML = `<div class="scene">${c.scene}</div><p class="stext">${text}</p>`;
      dots.querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', k === n));
      clearTimeout(timer);
      timer = window.setTimeout(() => show(i + 1), 5200);
    };
    root.addEventListener('pointerdown', e => e.stopPropagation());
    root.addEventListener('click', e => { if (e.target === skip) return; show(i + 1); });
    skip.addEventListener('click', e => { e.stopPropagation(); end(); });
    show(0);
  });
}
