import './style.css';
import { GAME_NAME, TEST_MODE, TICK_MS } from './config';
import { Accounts } from './account/profiles';
import { IndexedDbProvider, MemoryProvider, canAccess, makeBlob, type BackupRec, type SaveBlob, type SaveProvider } from './save/store';
import { Saver, encodeFarm, farmFileName, openFarm, restoreBackup } from './save/session';
import { shareOrDownload } from './ui/files';
import { Replay, replayPlan, type ReplayPlan } from './ui/replay';
import { unseen } from './sim/presence';
import { notify } from './ui/notify';
import type { AwaySummary } from './sim/catchup';
import { createFarm, type GameState } from './sim/state';
import { step } from './sim/tick';
import type { Command } from './sim/commands';
import { WorldRenderer } from './render/world';
import { PointerInput } from './input/pointer';
import { Hud } from './ui/hud';
import { Menu } from './ui/menu';
import { drainEvents } from './sim/events';
import { MACHINES } from './data/machines';
import { GOODS } from './data/goods';
import { fmt } from './render/world';
import { haptic } from './audio/core';
import { sfx } from './audio/sfx';
import { setMusicMode } from './audio/music';
import { stopEngines } from './audio/engines';
import { Juice } from './juice';
import { DriveUI } from './ui/drive';

// ---- every button clicks (§23 "Every button: press-in spring + soft tick + haptic")
document.addEventListener('pointerdown', e => {
  const b = (e.target as Element | null)?.closest?.('button, .chip, [role=button]');
  if (!b || (b as HTMLButtonElement).disabled) return;
  sfx(b.closest('.tabs, nav') ? 'tab' : 'click');
  haptic(8);
}, { capture: true });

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
if (!TEST_MODE && localStorage.getItem('ra.splashDay') !== today) {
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
// IndexedDB where the browser allows it; otherwise (private mode, blocked storage) play from memory
const saves: SaveProvider = typeof indexedDB !== 'undefined' ? new IndexedDbProvider() : new MemoryProvider();
const randomHex = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0')).join('');

// ---------------------------------------------------------------- menus
const menu = new Menu(accounts, saves, {
  play: async farmId => {
    const me = accounts.session()?.profileId;
    if (!me || !(await openGame(farmId, me))) void menu.careers('That farm could not be opened on this device.');
  },
  create: async (name, difficulty) => {
    const me = accounts.session()!.profileId;
    const state = createFarm({ farmId: randomHex(16), name, owner: me, difficulty });
    const blob = makeBlob(state, { rev: 0 }, me, Date.now());
    await saves.save(state.farmId, blob);
    accounts.setLastFarm(state.farmId);
    // ask the browser to keep our saves (less risk of eviction, §19.4)
    void navigator.storage?.persist?.().catch(() => false);
    startGame(state, blob, me, [], { fresh: true });
  },
});

/** Open a saved farm (falling back to a backup if the save is damaged) and start playing. */
async function openGame(farmId: string, me: string): Promise<boolean> {
  const opened = await openFarm(saves, farmId).catch(() => null);
  if (!opened || !canAccess(opened.state, me)) return false;
  const bks = await saves.backups(farmId).catch(() => [] as BackupRec[]);
  accounts.setLastFarm(farmId);
  startGame(opened.state, opened.blob, me, bks, { restored: opened.restored });
  return true;
}

async function boot() {
  const s = accounts.session();
  if (s?.lastFarmId) {
    // already logged in with a career open last time: go straight to the farm
    try { if (await openGame(s.lastFarmId, s.profileId)) return; } catch { /* fall through to the menu */ }
    accounts.setLastFarm(null);
  }
  app.append(menu.root);
  menu.show();
  setMusicMode('menu');
}

// ---------------------------------------------------------------- game
function startGame(initial: GameState, from: SaveBlob, me: string, backups: BackupRec[], opts: { fresh?: boolean; restored?: string } = {}) {
  menu.root.remove();
  let state = initial;
  // nobody is still sitting in a cab from a previous visit
  for (const v of state.vehicles) if (v.drive) { v.drive = undefined; v.speed = 0; v.mode = 'parked'; v.steerA = 0; }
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

  // ---- saving (§19.4): every 10 s, when hidden, before leaving; rolling backups; nothing after a restore
  let saveErrShown = false, stopped = false, lastSaved = from.wallClockSavedAt;
  const saver = new Saver(saves, state.farmId, me, from, backups, () => { if (!saveErrShown) { saveErrShown = true; hud.toast('Could not save in this browser'); } });
  if (!opts.fresh) void saver.sessionBackup(from);
  const save = () => {
    if (stopped) return saver.flush();
    lastSaved = Date.now();
    return saver.save(state, lastSaved);
  };
  const saveTimer = setInterval(save, 10_000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) void save(); });
  window.addEventListener('pagehide', () => void save());
  const stopSaving = async () => { clearInterval(saveTimer); clearInterval(helloTimer); await save(); stopped = true; await saver.flush(); };
  const leave = async (logout: boolean) => {
    await stopSaving();
    stopEngines(); setMusicMode('off');
    if (logout) accounts.logout(); else accounts.setLastFarm(null);
    location.reload();
  };

  const hud = new Hud(getState, me, {
    recenter: () => { world.follow = null; world.cam.x = HOME.x; world.cam.y = HOME.y; world.cam.zoom = HOME.zoom; world.dirty = true; },
    rotate: dir => { world.cam.rotate(dir); world.dirty = true; },
    zoom: f => { world.cam.zoomAt(f, world.cam.W / 2, world.cam.H / 2); world.dirty = true; },
    closeCard: () => select(null),
    home: () => void leave(false),
    logout: () => void leave(true),
    saves: {
      lastSaved: () => lastSaved,
      exportFarm: async () => {
        await save();
        const blob = makeBlob(state, saver, me, Date.now());
        await shareOrDownload(await encodeFarm(blob), farmFileName(blob));
      },
      backups: async () => (await saves.backups(state.farmId).catch(() => [] as BackupRec[]))
        .map(b => ({ slot: b.slot, savedAt: b.blob.wallClockSavedAt, day: b.blob.state?.clock?.day ?? 0, money: b.blob.state?.money ?? 0 })),
      restore: async slot => {
        await stopSaving();
        const err = await restoreBackup(saves, state.farmId, slot as BackupRec['slot'], Date.now());
        if (err) { hud.toast(err); return; }
        location.reload();
      },
    },
    command: c => new Promise(done => pending.push({ c, done: r => { if (r) { sfx('error'); haptic(30); } done(r); } })),
    follow: id => { world.follow = id; world.dirty = true; if (id !== null && world.cam.zoom < 0.9) world.cam.zoom = 1.1; },
    drive: id => void enterDrive(id),
    showField: num => {
      const f = state.fields.find(f => f.num === num);
      if (!f) return;
      world.follow = null;
      world.cam.x = f.rect.x + f.rect.w / 2; world.cam.y = f.rect.y + f.rect.h / 2;
      world.cam.zoom = Math.max(world.cam.zoom, 0.8);
      select(num);
    },
    showPlace: (x, y) => {
      world.follow = null; select(null);
      world.cam.x = x; world.cam.y = y; world.cam.zoom = Math.max(world.cam.zoom, 0.8); world.dirty = true;
    },
    showVehicle: id => {
      const v = state.vehicles.find(v => v.id === id);
      if (!v) return;
      world.follow = null;
      world.cam.x = v.pos.x; world.cam.y = v.pos.y; world.cam.zoom = Math.max(world.cam.zoom, 1.4);
      selectVehicle(id);
    },
  });
  app.append(hud.root);
  const command = (c: Command) => new Promise<string | null>(done => pending.push({ c, done }));
  // ---- offline catch-up (§4.4): the farm moves on by the real time it sat closed
  // presence (§17): tell the farm who is here and what time it is, now and every minute
  void command({ type: 'hello', by: me, now: Date.now() });
  const helloTimer = setInterval(() => { if (!stopped) void command({ type: 'hello', by: me, now: Date.now() }); }, 60_000);
  if (!opts.fresh) void command({ type: 'catchUp', by: me, awayMs: Math.max(0, Date.now() - from.wallClockSavedAt) });
  // ---- "While you were away…" (§17.1): the farm's own catch-up plus friends' news, with a
  // ghost replay of their driving when there is some. Shown once just after opening.
  let welcoming = !opts.fresh;
  let awaySum: AwaySummary | undefined;
  let replay: Replay | null = null;
  const play = (plan: ReplayPlan, then: () => void) => {
    replay = new Replay(world, plan, me, () => { replay = null; then(); });
    hud.root.append(replay.root);
  };
  const showWelcome = (sum?: AwaySummary) => {
    const news = unseen(state, me);
    if (!sum && !news.length) return;
    const plan = replayPlan(state, me, news);
    const friends = [...new Set(news.map(e => e.who))];
    if (friends.length) notify(`🌻 ${state.name}`, `${friends.slice(0, 3).join(', ')} ${friends.length > 1 ? 'were' : 'was'} on the farm while you were away`, 'news');
    const card = () => hud.welcome({ summary: sum, news, replay: plan ? () => play(plan, card) : undefined, onClose: () => void hud.markSeen().then(read => { if (read) void save(); }) });
    if (plan) play(plan, card); else card();
  };
  if (welcoming) setTimeout(() => { welcoming = false; if (!stopped) showWelcome(awaySum); }, 500);
  if (opts.restored) {
    setTimeout(() => hud.toast('💾 The last save was damaged — your farm was restored from its latest backup'), 1200);
    void save();
  }

  // ---- hand driving (§1a.2): chase camera + wheel/pedals; exit drops back to the farm view
  /** zoom of the top-down view while driving (kept between camera switches) */
  let topZoom = 1.6;
  const drive = new DriveUI(getState, me, {
    command: c => command(c),
    exit: () => void exitDrive(),
    toggleCamera: () => {
      // each view keeps the zoom you last chose for it (the chase view keeps its own distance)
      if (world.chase !== null) { world.chase = null; world.cam.chaseAz = null; world.follow = drive.vehicleId; world.cam.zoom = topZoom; }
      else { topZoom = world.cam.zoom; world.follow = null; world.chase = drive.vehicleId; }
      world.dirty = true;
    },
    toast: t => hud.toast(t),
  });
  app.append(drive.root);
  async function enterDrive(id: number) {
    const r = await command({ type: 'enterDrive', by: me, vehicle: id });
    if (r) { hud.toast(r); sfx('error'); return; }
    select(null);
    world.follow = null;
    world.chase = id;
    world.cam.chaseLook = 0;
    drive.open(id);
    sfx('clank');
    hud.toast('You’re in the cab! 🎮');
  }
  async function exitDrive() {
    const id = drive.vehicleId;
    drive.close();
    world.chase = null; world.cam.chaseAz = null;
    if (id < 0) return;
    const v = state.vehicles.find(v => v.id === id);
    if (v) { world.cam.x = v.pos.x; world.cam.y = v.pos.y; world.cam.zoom = Math.max(world.cam.zoom, 1.4); }
    world.dirty = true;
    if (v?.drive?.by === me) await command({ type: 'exitDrive', by: me, vehicle: id });
  }
  const juice = new Juice(world, hud, getState, me);

  function select(num: number | null) {
    world.selectedField = num;
    world.selectedVehicle = null;
    hud.showField(num == null ? null : state.fields.find(f => f.num === num) ?? null);
    world.dirty = true;
  }
  function selectVehicle(id: number) {
    world.selectedField = null;
    world.selectedVehicle = id;
    hud.showVehicle(state.vehicles.find(v => v.id === id) ?? null);
    world.dirty = true;
  }

  const input = new PointerInput(canvas, world.cam, {
    changed: () => { world.dirty = true; },
    tap: (sx, sy) => {
      if (drive.active) return;
      const vid = world.vehicleAt(sx, sy);
      if (vid !== null) { selectVehicle(vid); return; }
      const [x, y] = world.cam.toWorld(sx, sy);
      const num = world.fieldAt(x, y);
      select(num === world.selectedField ? null : num);
    },
    escape: () => { if (drive.active) void exitDrive(); else select(null); },
    keysBlocked: () => drive.active,
    userMoved: () => { if (!drive.active) world.follow = null; }, // while driving the camera always follows
  });

  // ---- sim events → paint, toasts (§21.6 juice)
  const handleEvents = () => {
    for (const e of drainEvents()) {
      try { juice.onEvent(e); } catch (err) { console.warn('juice', err); }
      if (e.k === 'cells') world.paintCells(e.fieldId, e.cells);
      else if (e.k === 'jobStart') world.dirty = true;
      else if (e.k === 'fieldDone') {
        const f = state.fields.find(f => f.id === e.fieldId);
        if (!f) continue;
        world.invalidateFields(f.rect);
        const who = e.by === me ? '' : ` by ${e.by}`;
        const did = e.kind === 'plough' ? 'ploughed' : e.kind === 'cultivate' ? 'cultivated' : e.kind === 'sow' ? 'sown' : 'harvested';
        if (e.kind !== 'harvest') hud.toast(`Field ${f.num} ${did}${who} ${e.perfect ? '✨ Perfect!' : '✅'}`);
        if (!e.hand) notify('🚜 Hired work done', `Field ${f.num} ${did}${who}`, `done${f.num}`);
        hud.refresh(true);
      } else if (e.k === 'jobDone') {
        const t = state.vehicles.find(v => v.id === e.tractor);
        if (t && !MACHINES[t.model].npc) hud.toast(`${MACHINES[t.model].name} ${t.kind === 'harvester' ? 'is done' : 'parked at the field gate'} 🅿️`);
        hud.update();
        hud.refresh(true);
        void save();
      } else if (e.k === 'error' && e.by === me) hud.toast(e.text);
      else if (e.k === 'stage') {
        const f = state.fields.find(f => f.id === e.fieldId);
        if (f) world.invalidateFields(f.rect);
        if (f && e.state === 'READY') { hud.toast(`Field ${f.num} is ready to harvest ✨`); notify('🌾 Ready to harvest', `Field ${f.num} on ${state.name} is ripe`, `ready${f.num}`); }
        hud.refresh(true);
      } else if (e.k === 'harvested') {
        const f = state.fields.find(f => f.id === e.fieldId);
        hud.toast(`🌾 ${fmt(e.litres)} L ${GOODS[e.good].name.toLowerCase()} from Field ${f?.num ?? ''}${e.perfect ? ' · Perfect Yield ✨' : ''}`);
        if (e.fee) hud.toast(`Bill kept ${fmt(e.fee)} L as his fee 🤝`);
      } else if (e.k === 'full') hud.toast('Tank full! Off to the silo 🏚️');
      else if (e.k === 'overflow') hud.toast(`Silo full — sold ${fmt(e.litres)} L extra for ${fmt(e.coins)} coins`);
      else if (e.k === 'sold') { notify('🚚 Valley Freight paid', `+${fmt(e.coins)} for ${fmt(e.litres)} L ${GOODS[e.good].name.toLowerCase()}`, 'sold'); hud.toast(`+${fmt(e.coins)} 🪙 Valley Freight sold ${fmt(e.litres)} L ${GOODS[e.good].name.toLowerCase()}`); hud.update(); void save(); }
      else if (e.k === 'truck') hud.update();
      else if (e.k === 'reputation' || e.k === 'goal') hud.update();
      else if (e.k === 'away') { world.invalidateFields(); hud.update(); hud.refresh(true); if (e.by === me) { if (welcoming) awaySum = e.summary; else showWelcome(e.summary); } void save(); }
      else if (e.k === 'weekGoal') { notify('🏅 Weekly farm goal reached!', `+${fmt(e.reward)} for everyone on ${state.name}`, 'week'); hud.toast(`🏅 Weekly farm goal reached! +${fmt(e.reward)} for everyone`); hud.update(); void save(); }
      else if (e.k === 'milestone') { hud.update(); hud.refresh(true); void save(); }
      else if (e.k === 'newDay') { hud.update(); hud.refresh(true); }
      else if (e.k === 'daily' && e.by === me) { hud.update(); setTimeout(() => { if (!drive.active && !replay && !document.querySelector('.away')) hud.openPanel('farm'); }, 900); }
      else if ((e.k === 'taskDone' || e.k === 'chestReady' || e.k === 'chest' || e.k === 'bills' || e.k === 'bought' || e.k === 'soldMachine')) { hud.update(); hud.refresh(true); if (e.k !== 'bills') void save(); }
    }
  };

  // ---- daily hooks (§1a.5): today's tasks / streak use the player's local date
  const localDay = () => { const d = new Date(); return Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000); };
  let sentDay = -1;
  const checkDay = () => {
    const day = localDay();
    if (day === sentDay) return;
    sentDay = day;
    void command({ type: 'newDay', by: me, date: day, week: Math.floor((day + 3) / 7) });
  };
  checkDay();
  setInterval(checkDay, 30_000);

  window.addEventListener('resize', () => world.resize());
  // ?fps shows frame rate, resolution scale and draw calls (for checking phones)
  if (new URLSearchParams(location.search).has('fps')) {
    const el = document.createElement('div');
    el.className = 'fps-meter';
    document.body.append(el);
    setInterval(() => { const st = world.stats; el.textContent = `${st.fps} fps · ×${st.pr.toFixed(2)} · ${st.calls} calls · ${Math.round(st.tris / 1000)}k tris`; }, 500);
  }

  // ---- loop: fixed 10 Hz sim, render only when something changed (§2 idle throttling)
  let acc = 0, last = performance.now(), lastMinute = -1, lastRefresh = 0, lastAmbient = 0;
  function frame(now: number) {
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    if (!document.hidden) {
      acc += dt * 1000;
      while (acc >= TICK_MS) {
        const batch = pending.splice(0);
        world.snapshot();
        const results = step(state, batch.map(p => p.c));
        batch.forEach((p, i) => p.done(results[i]));
        if (batch.length) void save();
        acc -= TICK_MS;
        handleEvents();
      }
      world.alpha = acc / TICK_MS;
      juice.update(dt);
      if (state.jobs.length || world.animating) { world.dirty = true; }
      // wind over ripe crops / waves: keep it alive at ~20 fps when nothing else moves
      else if (world.ambientMotion && now - lastAmbient > 50) { lastAmbient = now; world.dirty = true; }
      world.updateFollow(dt);
      if (now - lastRefresh > 250) { lastRefresh = now; hud.refresh(); }
      const minute = Math.floor(state.clock.minute);
      if (minute !== lastMinute) { lastMinute = minute; hud.update(); world.dirty = true; }
      input.update(dt);
      drive.update(dt);
      replay?.update(dt);
      if (world.dirty) world.render();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  // a phone that kept the game in the background for a while catches up on return, like a reopen (§4.4)
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    last = performance.now(); acc = 0;
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (hiddenAt && !stopped) {
      void command({ type: 'hello', by: me, now: Date.now() });
      void command({ type: 'catchUp', by: me, awayMs: Math.max(0, Date.now() - hiddenAt) });
    }
    hiddenAt = 0;
  });

  // handy in the console while developing
  (window as any).ra = { me, command, drive, enterDrive, exitDrive, get state() { return state; }, set state(s: GameState) { state = s; world.invalidateFields(); }, world, save, hud, juice, step: (n = 1) => { for (let i = 0; i < n; i++) { world.snapshot(); step(state); handleEvents(); } world.dirty = true; } };
}

// ---- PWA: offline cache (production builds only)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

void boot();
