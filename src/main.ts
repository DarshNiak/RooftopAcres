import './style.css';
import { GAME_NAME, TICK_MS } from './config';
import { Accounts } from './account/profiles';
import { IndexedDbProvider, canAccess, makeBlob, type SaveProvider } from './save/store';
import { createFarm, type GameState } from './sim/state';
import { step } from './sim/tick';
import type { Command } from './sim/commands';
import { WorldRenderer } from './render/world';
import { PointerInput } from './input/pointer';
import { Hud } from './ui/hud';
import { Menu } from './ui/menu';

// ---- device detection (§3.2): body.touch / body.portrait drive the layout
const touch = matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches);
document.body.classList.toggle('touch', touch);
const setOrientation = () => document.body.classList.toggle('portrait', window.innerHeight > window.innerWidth);
setOrientation();
window.addEventListener('resize', setOrientation);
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

const app = document.getElementById('app')!;
const accounts = new Accounts();
const saves: SaveProvider = new IndexedDbProvider();
const randomHex = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0')).join('');

// ---------------------------------------------------------------- menus
const menu = new Menu(accounts, saves, {
  play: async farmId => {
    const me = accounts.session()?.profileId;
    const blob = await saves.load(farmId);
    if (!me || !blob || !canAccess(blob.meta, me)) { void menu.careers('That career is not available for this user.'); return; }
    accounts.setLastFarm(farmId);
    startGame(blob.state, blob.rev, me);
  },
  create: async (name, difficulty) => {
    const me = accounts.session()!.profileId;
    const state = createFarm({ farmId: randomHex(16), name, owner: me, difficulty });
    await saves.save(state.farmId, makeBlob(state, 0, me, Date.now()));
    accounts.setLastFarm(state.farmId);
    startGame(state, 1, me);
  },
});

async function boot() {
  const s = accounts.session();
  if (s?.lastFarmId) {
    // already logged in with a career open last time: go straight to the farm
    try {
      const blob = await saves.load(s.lastFarmId);
      if (blob && canAccess(blob.meta, s.profileId)) { startGame(blob.state, blob.rev, s.profileId); return; }
    } catch { /* fall through to the menu */ }
    accounts.setLastFarm(null);
  }
  app.append(menu.root);
  menu.show();
}

// ---------------------------------------------------------------- game
function startGame(initial: GameState, rev: number, me: string) {
  menu.root.remove();
  let state = initial;
  const getState = () => state;
  const pending: { c: Command; done: (r: string | null) => void }[] = [];

  const canvas = document.createElement('canvas');
  canvas.className = 'world';
  app.append(canvas);
  const world = new WorldRenderer(canvas, getState);
  const narrow = Math.min(window.innerWidth, window.innerHeight) < 600;
  // home view: the two starter fields (narrow phones) or farmyard + fields
  const HOME = narrow ? { x: 392, y: 772, zoom: 0.5 } : { x: 470, y: 745, zoom: 0.7 };
  world.cam.x = HOME.x; world.cam.y = HOME.y; world.cam.zoom = HOME.zoom;

  // ---- saving: every 10 s, when hidden, and before leaving
  let saving: Promise<void> = Promise.resolve();
  const save = () => {
    const blob = makeBlob(state, rev, me, Date.now());
    rev = blob.rev;
    saving = saving.then(() => saves.save(state.farmId, blob)).catch(() => hud.toast('Could not save in this browser'));
    return saving;
  };
  const saveTimer = setInterval(save, 10_000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) void save(); });
  window.addEventListener('pagehide', () => void save());
  const leave = async (logout: boolean) => {
    clearInterval(saveTimer);
    await save();
    if (logout) accounts.logout(); else accounts.setLastFarm(null);
    location.reload();
  };

  const hud = new Hud(getState, me, {
    recenter: () => { world.cam.x = HOME.x; world.cam.y = HOME.y; world.cam.zoom = HOME.zoom; world.dirty = true; },
    rotate: dir => { world.cam.rotate(dir); world.dirty = true; },
    zoom: f => { world.cam.zoomAt(f, world.cam.W / 2, world.cam.H / 2); world.dirty = true; },
    closeCard: () => select(null),
    home: () => void leave(false),
    logout: () => void leave(true),
    command: c => new Promise(done => pending.push({ c, done })),
  });
  app.append(hud.root);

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
  window.addEventListener('resize', () => world.resize());

  // ---- loop: fixed 10 Hz sim, render only when something changed (§2 idle throttling)
  let acc = 0, last = performance.now(), lastMinute = -1;
  function frame(now: number) {
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    if (!document.hidden) {
      acc += dt * 1000;
      while (acc >= TICK_MS) {
        const batch = pending.splice(0);
        const results = step(state, batch.map(p => p.c));
        batch.forEach((p, i) => p.done(results[i]));
        if (batch.length) void save();
        acc -= TICK_MS;
      }
      const minute = Math.floor(state.clock.minute);
      if (minute !== lastMinute) { lastMinute = minute; hud.update(); }
      input.update(dt);
      if (world.dirty) world.render();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  document.addEventListener('visibilitychange', () => { last = performance.now(); acc = 0; });

  // handy in the console while developing
  (window as any).ra = { get state() { return state; }, set state(s: GameState) { state = s; world.invalidateFields(); }, world, save };
}

// ---- PWA: offline cache (production builds only)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

void boot();
