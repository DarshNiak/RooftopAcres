import './style.css';
import { GAME_NAME, TICK_MS } from './config';
import { createFarm, type GameState } from './sim/state';
import { step } from './sim/tick';
import { WorldRenderer } from './render/world';
import { PointerInput } from './input/pointer';
import { Hud } from './ui/hud';

// ---- device detection (§3.2): body.touch / body.portrait drive the layout
const touch = matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches);
document.body.classList.toggle('touch', touch);
const setOrientation = () => document.body.classList.toggle('portrait', window.innerHeight > window.innerWidth);
setOrientation();
// iOS Safari ignores user-scalable=no: block page pinch-zoom ourselves
document.addEventListener('gesturestart', e => e.preventDefault());

// ---- splash: only on the first visit of the day (§16.1)
const today = new Date().toDateString();
if (localStorage.getItem('ra.splashDay') !== today) {
  localStorage.setItem('ra.splashDay', today);
  const sp = document.createElement('div');
  sp.className = 'splash';
  sp.innerHTML = `<div><h1>${GAME_NAME}</h1><p>A Game by RTE</p></div>`;
  document.body.append(sp);
  setTimeout(() => sp.classList.add('out'), 800);
  setTimeout(() => sp.remove(), 1300);
}

// ---- the farm (saves arrive in M6; for now a fresh farm each load)
const randomHex = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
let state: GameState = createFarm({ farmId: randomHex(16), name: 'Willowbrook Farm' });
const getState = () => state;

const canvas = document.createElement('canvas');
canvas.className = 'world';
document.getElementById('app')!.append(canvas);
const world = new WorldRenderer(canvas, getState);
// home view: farmyard + the two starter fields
const narrow = Math.min(window.innerWidth, window.innerHeight) < 600;
const HOME = narrow ? { x: 392, y: 772, zoom: 0.5 } : { x: 470, y: 745, zoom: 0.7 };
world.cam.x = HOME.x; world.cam.y = HOME.y; world.cam.zoom = HOME.zoom;

const hud = new Hud(getState, {
  recenter: () => { world.cam.x = HOME.x; world.cam.y = HOME.y; world.cam.zoom = HOME.zoom; world.dirty = true; },
  rotate: dir => { world.cam.rotate(dir); world.dirty = true; },
  zoom: f => { world.cam.zoomAt(f, world.cam.W / 2, world.cam.H / 2); world.dirty = true; },
  closeCard: () => select(null),
});
document.getElementById('app')!.append(hud.root);

function select(num: number | null) {
  world.selectedField = num;
  hud.showField(num == null ? null : state.fields.find(f => f.num === num) ?? null);
  world.dirty = true;
}

const input = new PointerInput(canvas, world.cam, {
  changed: () => { world.dirty = true; },
  tap: (sx, sy) => {
    const [x, y] = world.cam.toWorld(sx, sy);
    const num = world.fieldAt(x, y);
    select(num === world.selectedField ? null : num);
  },
  escape: () => select(null),
});

window.addEventListener('resize', () => { setOrientation(); world.resize(); });

// ---- loop: fixed 10 Hz sim, render only when something changed (§2 idle throttling)
let acc = 0, last = performance.now(), lastMinute = -1;
function frame(now: number) {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (!document.hidden) {
    acc += dt * 1000;
    while (acc >= TICK_MS) { step(state); acc -= TICK_MS; }
    const minute = Math.floor(state.clock.minute);
    if (minute !== lastMinute) { lastMinute = minute; hud.update(); }
    input.update(dt);
    if (world.dirty) world.render();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
document.addEventListener('visibilitychange', () => { last = performance.now(); acc = 0; });

// ---- PWA: offline cache (production builds only)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

// handy in the console while developing
(window as any).ra = { get state() { return state; }, set state(s: GameState) { state = s; world.invalidateFields(); }, world };
