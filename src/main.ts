import { watchViewport } from './viewport';
import { freshStart, tidyFreshParam } from './fresh';
import { UpdateWatcher } from './ui/update';
import { Chat, ChatLog } from './ui/chat';
import { Walkie } from './ui/walkie';
import { distText, machineName } from './ui/fleetinfo';
import { XRMode, type XRKind } from './render/xr';
import { NavHud } from './ui/navhud';
import { PorchLamp, Uncle, UNCLE_LINES } from './walk/uncle';
import { ZOOM_MAX } from './render/camera';
import './style.css';
import { GAME_NAME, TEST_MODE, TICK_MS, VERSION } from './config';
import { Accounts, colourFor, userId } from './account/profiles';
import { IndexedDbProvider, MemoryProvider, canAccess, makeBlob, type BackupRec, type SaveBlob, type SaveProvider } from './save/store';
import { Saver, encodeFarm, farmFileName, lineageOf, openFarm, readState, relation, restoreBackup } from './save/session';
import { Predictor } from './net/predict';
import { POIS, inRect } from './data/map';
import { BUILDINGS } from './data/scenery';
import { penRect } from './data/animals';
import { BOOK_BY_ID } from './data/book';
import { PLANTS, PLANT_SPOTS } from './data/production';
import { Cloud } from './net/cloud';
import { CloudPusher, dropFarmer, fetchByCode, newFarmers, PendingDrops, reconcile, removeFarm } from './save/cloudsync';
import { GuestSession, HostSession, MOVED, NET_VERSION, PULL, UPDATE, type Copy, type ChatMsg, type FootMsg, type GuestHooks, type Hello, type NetSim, type StateMsg } from './net/session';
import { emptyCabs } from './sim/manual';
import { cleanCode, codeForFarm, openTransport, TrysteroTransport, type Transport } from './net/transport';
const escHtml = (s: string) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
import { Coop, slotName, slotTime } from './ui/coop';
import { bestSlot, TEAM_NAME } from './sim/team';
import { ago } from './ui/files';
import { shareOrDownload } from './ui/files';
import { Replay, replayPlan, type ReplayPlan } from './ui/replay';
import { unseen } from './sim/presence';
import { notify } from './ui/notify';
import type { AwaySummary } from './sim/catchup';
import { createFarm, FORMAT_VERSION, type GameState } from './sim/state';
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
import { haptic, settings } from './audio/core';
import { sfx } from './audio/sfx';
import { setMusicMode } from './audio/music';
import { stopEngines } from './audio/engines';
import { Juice } from './juice';
import { showLoading } from './ui/loading';
import { playIntro } from './ui/intro3d';
import { MILESTONE } from './data/milestones';
import { addPhoto, makeAlbum, manualToday, MAX_MANUAL_PER_DAY, type Photo } from './album/store';
import { DriveUI } from './ui/drive';
import { WalkMode } from './walk';
import { RideUI } from './ui/ride';
import { TITLE_BY_ID } from './sim/titles';
import { Guide } from './ui/guide';
import { playStory } from './ui/story';
import { playCredits } from './ui/credits';
import { weatherOn } from './sim/weather';
import { STARTER_TICKS } from './ui/goals';

// ---- every button clicks (§23 "Every button: press-in spring + soft tick + haptic")
document.addEventListener('pointerdown', e => {
  const b = (e.target as Element | null)?.closest?.('button, .chip, [role=button]');
  if (!b || (b as HTMLButtonElement).disabled) return;
  sfx(b.closest('.tabs, nav') ? 'tab' : 'click');
  haptic(8);
}, { capture: true });

watchViewport();
tidyFreshParam();
// ---- device detection (§3.2): body.touch / body.portrait drive the layout
const touch = matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches);
document.body.classList.toggle('touch', touch);
const setOrientation = () => document.body.classList.toggle('portrait', window.innerHeight > window.innerWidth);
setOrientation();
window.addEventListener('resize', setOrientation);
// iOS Safari ignores user-scalable=no: block page pinch-zoom ourselves
document.addEventListener('gesturestart', e => e.preventDefault());

// ---- the opening shot, every start (about 8 s, tap to skip): a 3D sunrise fly-in over the farm.
// Skipped in tests and for people who ask their phone for reduced motion.
if (!TEST_MODE && !matchMedia('(prefers-reduced-motion: reduce)').matches) void playIntro(document.body);

const app = document.getElementById('app')!;
const accounts = new Accounts();
// IndexedDB where the browser allows it; otherwise (private mode, blocked storage) play from memory
const saves: SaveProvider = typeof indexedDB !== 'undefined' ? new IndexedDbProvider() : new MemoryProvider();
// ---------------------------------------------------------------- the farm in the cloud (M8.5)
// Off for tests and for ?local / ?nocloud. Any failure just means "play from this phone" — never a blocker.
const CLOUD_ON = !TEST_MODE && !['local', 'nocloud'].some(k => new URLSearchParams(location.search).has(k));
const cloud = new Cloud();
cloud.build = VERSION;
const drops = new PendingDrops();
/** "A new version is ready" (src/ui/update.ts): the open farm is saved before the update. */
const updates = new UpdateWatcher(VERSION);
const within = <T>(p: Promise<T>, ms: number) => Promise.race([p.catch(() => undefined), new Promise<undefined>(r => setTimeout(() => r(undefined), ms))]);
/** Bring this phone and the cloud level: download farms we lack or that moved on, upload ours that did. */
async function cloudSync(me: string) {
  if (!CLOUD_ON || !cloud.signedIn || cloud.user !== me) return;
  await reconcile(saves, cloud, me);
}
{ // signing in on this phone also signs in online (a new username becomes an online account); signing out does too
  const login = accounts.login.bind(accounts), logout = accounts.logout.bind(accounts);
  accounts.login = async (name, pin, create) => {
    const r = await login(name, pin, create);
    if (!r.ok || !CLOUD_ON) return r;
    const id = userId(name);
    const ld = showLoading(app, '☁️ Signing in', 'Signing in online…');
    try {
      const st = await within(cloud.signIn(id, pin), 8000);
      if (st === 'wrong' && r.created) { accounts.forget(id); return { ok: false, error: `The name ${name.trim()} is taken online — pick another, or use its PIN` }; }
      if (st === 'ok') { void cloud.seen(); ld.say('Fetching your farms from the cloud…'); await within(cloudSync(id), 8000); }
    } finally { ld.remove(); }
    return r;
  };
  accounts.logout = () => { logout(); cloud.signOut(); };
}
const randomHex = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0')).join('');

// ---------------------------------------------------------------- menus
const menu = new Menu(accounts, saves, {
  play: async farmId => {
    const me = accounts.session()?.profileId;
    if (!me || !(await openGame(farmId, me))) void menu.careers('That farm could not be opened on this device.');
  },
  remove: async farmId => {
    const me = accounts.session()?.profileId ?? '';
    const useCloud = CLOUD_ON && cloud.signedIn && cloud.user === me;
    const r = await removeFarm(saves, useCloud ? cloud : null, farmId, me);
    if (!r.ok) return { ok: false, msg: `Could not delete: ${r.error ?? 'no connection'}. Try again when you are online.` };
    return { ok: true, msg: r.online ? 'Farm deleted, here and online' : 'Farm removed from this phone' };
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
  join: (code, status) => void joinFarm(code, status),
  cancelJoin: () => { joining?.close(); joining = null; },
});

// ---------------------------------------------------------------- joining a friend (§18.1, M8)
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
/** The key a host remembers for this farmer (trust on first use, §18.2a): derived from the PIN hash, never the PIN. */
async function netKeyOf(me: string): Promise<string> {
  const p = accounts.get(me);
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`rooftop-acres-net|${me}|${p?.pinHash ?? ''}`))).slice(0, 32);
}
/** The farms this device already has, to compare with the host's copy (§19.3). */
async function myCopies(): Promise<Copy[]> {
  const out: Copy[] = [];
  for (const m of await saves.list().catch(() => [])) {
    const b = await saves.load(m.farmId).catch(() => null);
    if (b) out.push({ farmId: b.farmId, rev: b.rev, revBy: b.revBy, lineage: lineageOf(b), savedAt: b.wallClockSavedAt });
  }
  return out;
}
let joining: GuestSession | null = null;
async function joinFarm(raw: string, status: (text: string, err?: boolean) => void) {
  const me = accounts.session()?.profileId;
  if (!me) return;
  const code = cleanCode(raw);
  if (code.length !== 5) { status('A farm code has 5 letters', true); return; }
  joining?.close();
  // a farm we already have with this code: open it (join whoever runs it, or run it ourselves)
  for (const m of await saves.list().catch(() => [])) {
    const b = await saves.load(m.farmId).catch(() => null);
    if (b?.state?.netCode === code && canAccess(b.state, me)) { menu.root.remove(); if (await openGame(b.farmId, me)) return; app.append(menu.root); }
  }
  let online = false, refused = '';
  if (CLOUD_ON && cloud.signedIn && cloud.user === me) { // no copy on this phone: fetch it from the cloud
    online = true;
    status('☁️ Looking for the farm online…');
    const id = await within(fetchByCode(saves, cloud, code, me).catch(e => {
      // the farm exists but would not take us: full, or the online rules are older than this game
      refused = (e as { status?: number }).status === 403 ? 'The farm is full (16 farmers) or its online rules need updating.' : 'Couldn’t reach the online farm.';
      return null;
    }), 12000);
    if (id) { status('☁️ Joined! Opening the farm…'); menu.root.remove(); if (await openGame(id, me)) return; app.append(menu.root); }
  }
  status(refused ? `${refused} Looking for a friend who has it open… (up to 30 s)`
    : online ? '🔎 No farm online with that code — looking for a friend who has it open… (up to 30 s)'
    : '🔎 Looking for the farm… one of its farmers has to have it open (up to 30 s)');
  const hello: Hello = { k: 'hello', v: NET_VERSION, game: String(FORMAT_VERSION), user: me, key: await netKeyOf(me), copies: await myCopies(), build: VERSION };
  let timer = 0;
  const hooks: GuestHooks = {
    start: (s, m) => { clearTimeout(timer); void startGuest(g, hooks, s, m, me); },
    denied: r => {
      clearTimeout(timer); g.close(); joining = null;
      // this phone runs an older version than the farm: update now (the newest version loads), then join again
      if (r.startsWith(UPDATE)) { status(`${r.slice(UPDATE.length)} Updating…`, true); setTimeout(() => void freshStart(false), 2500); return; }
      status(r, true);
    },
    hostLost: () => {},
    // the host chose our newer copy: send it (from this device's save)
    pull: farmId => void saves.load(farmId).then(b => {
      const st = b && readState(b);
      if (b && st) { status('📤 Sending your copy of the farm…'); g.sendMirror(JSON.stringify(st), b.rev, lineageOf(b)); }
    }),
  };
  const g = new GuestSession(openTransport(code), null, me, hello, hooks, code);
  joining = g;
  timer = window.setTimeout(() => {
    if (joining !== g) return;
    g.close(); joining = null;
    status(`Nobody is on the farm with code ${code} right now. It opens when one of its farmers opens it — check the code, or try again when a friend is playing.`, true);
  }, 30000);
}
async function startGuest(g: GuestSession, hooks: GuestHooks, s: GameState, m: StateMsg, me: string) {
  joining = null;
  // our own copy that went its own way is kept as a backup, never silently lost (§19.3)
  const local = await saves.load(s.farmId).catch(() => null);
  const hostBy = m.lineage[m.lineage.length - 1]?.[1] ?? m.host;
  if (local) {
    const rel = relation(local, { rev: m.rev, revBy: hostBy, lineage: m.lineage } as SaveBlob);
    if (rel === 'older' || rel === 'forked') await saves.saveBackup(s.farmId, 'replaced', local).catch(() => {});
  }
  const blob = makeBlob(s, { rev: m.rev - 1, lineage: m.lineage.slice(0, -1) }, hostBy, Date.now());
  await saves.save(s.farmId, blob).catch(() => {});
  accounts.setLastFarm(s.farmId);
  startGame(s, blob, me, [], { guest: { session: g, hooks, msg: m } });
}

/** Open a saved farm (falling back to a backup if the save is damaged) and start playing. */
async function openGame(farmId: string, me: string): Promise<boolean> {
  const opened = await openFarm(saves, farmId).catch(() => null);
  if (!opened || !canAccess(opened.state, me)) return false;
  const bks = await saves.backups(farmId).catch(() => [] as BackupRec[]);
  accounts.setLastFarm(farmId);
  // a farm shared with friends always opens live (its own code if it never had one: every phone works out the same)
  if (opened.state.members.length) {
    if (!opened.state.netCode) opened.state.netCode = codeForFarm(farmId);
    void openOnline(opened, me, bks); return true;
  }
  startGame(opened.state, opened.blob, me, bks, { restored: opened.restored });
  return true;
}

/**
 * An online farm (M8): it lives at its code. Opening it joins whoever is running it right now;
 * if nobody is, this phone runs it (after the offline catch-up, as if it had kept going).
 */
/** deny reason when you open a farm that's already open in another window of yours */
const ALREADY_HERE = 'You are already on this farm in another window';

async function openOnline(opened: { state: GameState; blob: SaveBlob; restored?: string }, me: string, bks: BackupRec[]) {
  const st = opened.state, code = st.netCode!;
  const ld = showLoading(app, `🌐 ${st.name}`, 'Connecting to the farm network…');
  const msg = (t: string) => ld.say(t);
  let done = false;
  let g: GuestSession | null = null;
  const solo = (host?: { transport: Transport; code: string }) => {
    if (done) return;
    done = true; ld.remove();
    startGame(opened.state, opened.blob, me, bks, { restored: opened.restored, host });
  };
  ld.skip('Play offline instead', 7000, () => { g?.close(); solo(); });
  const t = openTransport(code);
  if (t instanceof TrysteroTransport) {
    const ok = await Promise.race([t.ready.then(() => true, () => false), new Promise<boolean>(r => setTimeout(() => r(false), 8000))]);
    if (!ok) { t.leave(); solo(); return; }
  }
  if (done) { t.leave(); return; }
  msg('Looking for farmers on the farm…');
  // after handing the farm to another host we look a little longer (they are there)
  const yielded = sessionStorage.getItem('ra.yielded') === st.farmId;
  sessionStorage.removeItem('ra.yielded');
  const hello: Hello = { k: 'hello', v: NET_VERSION, game: String(FORMAT_VERSION), user: me, key: await netKeyOf(me), copies: await myCopies(), build: VERSION };
  const hooks: GuestHooks = {
    start: (s, m) => { if (done) return; done = true; ld.remove(); void startGuest(g!, hooks, s, m, me); },
    denied: r => {
      if (done) return;
      g?.close();
      // the other window saved and stepped aside: open the farm afresh (its newest copy) and carry on here
      if (r === MOVED) { ld.action('', () => {}); msg('✅ The other window saved and closed — opening the farm here…'); setTimeout(() => location.reload(), 900); return; }
      // this phone runs an older version than the farm: update (the newest version loads) and join again
      if (r.startsWith(UPDATE)) {
        msg(r.slice(UPDATE.length));
        ld.action('Update now', () => { ld.action('', () => {}); msg('Updating the game…'); void freshStart(false); });
        ld.skip('Play my copy offline', 0, () => { g?.close(); solo(); });
        return;
      }
      msg(r);
      if (r === ALREADY_HERE) ld.action('Close the other window and play here', () => {
        ld.action('', () => {}); msg('Asking the other window to save and close…');
        g = new GuestSession(openTransport(code), null, me, { ...hello, kick: true }, hooks, code);
      });
      ld.skip('Play my copy offline', 0, () => { g?.close(); solo(); });
    },
    hostLost: () => {},
    pull: farmId => void saves.load(farmId).then(b => {
      const s = b && readState(b);
      if (b && s) { msg('📤 Sending your copy of the farm…'); g!.sendMirror(JSON.stringify(s), b.rev, lineageOf(b)); }
    }),
    // nobody is on the farm: run it here
    alone: () => { if (!done) solo({ transport: g!.retire(), code }); },
  };
  g = new GuestSession(t, null, me, hello, hooks, code, { probe: yielded ? 12000 : 5000 });
}

async function boot() {
  if (import.meta.env.PROD && !TEST_MODE) updates.start();
  const s = accounts.session();
  if (s && CLOUD_ON && cloud.signedIn && cloud.user === s.profileId) {
    void cloud.seen();
    const ld = showLoading(app, '☁️ Your farms', 'Fetching your farms from the cloud…');
    ld.skip('Continue without waiting', 3500, () => ld.remove());
    await within(cloudSync(s.profileId), 4000);
    ld.remove();
  }
  // an invite link (?join=CODE) goes to the menu's Join a friend, not back into the last farm
  if (s?.lastFarmId && !new URLSearchParams(location.search).has('join')) {
    // already logged in with a career open last time: go straight to the farm
    try { if (await openGame(s.lastFarmId, s.profileId)) return; } catch { /* fall through to the menu */ }
    accounts.setLastFarm(null);
  }
  app.append(menu.root);
  menu.show();
  setMusicMode('menu');
}

// ---------------------------------------------------------------- game
function startGame(initial: GameState, from: SaveBlob, me: string, backups: BackupRec[],
  opts: { fresh?: boolean; restored?: string; guest?: { session: GuestSession; hooks: GuestHooks; msg: StateMsg }; host?: { transport: Transport; code: string } } = {}) {
  menu.root.remove();
  let state = initial;
  // nobody is still sitting in a cab from a previous visit (not when joining a friend: their farm is live, the cabs really are taken)
  if (!opts.guest) emptyCabs(state);
  // a guest drives its own machine on its own phone (net/predict.ts); everything shows that copy
  let pred: Predictor | null = opts.guest ? new Predictor(me, c => { if (net) void net.submit(c); }) : null;
  // a crash we drive into shows at once on this phone; the farm confirms it a round trip later (render + juice carry on)
  const crashNow = (hits: { id: number; nx: number; ny: number }[]) => {
    const mineId = state.vehicles.find(v => v.drive?.by === me)?.id;
    for (const h of hits) { world.predictWreck(h.id, h); juice.predictWreck(h.id, h.id === mineId); }
  };
  if (pred) pred.onCrash = hits => crashNow(hits);
  const getState = () => pred ? pred.view(state) : state;
  const pending: { c: Command; done: (r: string | null) => void }[] = [];

  const canvas = document.createElement('canvas');
  canvas.className = 'world';
  app.append(canvas);
  const world = new WorldRenderer(canvas, getState);
  world.me = me;
  const narrow = Math.min(window.innerWidth, window.innerHeight) < 600;
  // home view: the two starter fields (narrow phones) or farmyard + fields
  const HOME = narrow ? { x: 392, y: 772, zoom: 0.5 } : { x: 470, y: 745, zoom: 0.7 };
  world.cam.x = HOME.x; world.cam.y = HOME.y; world.cam.zoom = HOME.zoom;

  // ---- saving (§19.4): every 10 s, when hidden, before leaving; rolling backups; nothing after a restore
  let saveErrShown = false, stopped = false, lastSaved = from.wallClockSavedAt;
  const saver = new Saver(saves, state.farmId, me, from, backups, () => { if (!saveErrShown) { saveErrShown = true; hud.toast('Could not save in this browser'); } });
  if (!opts.fresh && !opts.guest) void saver.sessionBackup(from);
  // whoever runs the farm keeps the online copy fresh (a guest's phone only mirrors it)
  const pusher = CLOUD_ON && cloud.signedIn && cloud.user === me
    ? new CloudPusher(cloud, ok => hud.toast(ok ? '☁️ Farm saved online again' : '☁️ Can’t reach the online farm — saving on this phone'))
    : null;
  saver.onSaved = b => pusher?.push(b);
  const save = () => {
    if (stopped) return saver.flush();
    lastSaved = Date.now();
    // a guest keeps a mirror of the host's save (§19.3); the host tells guests each save's rev
    if (net?.role === 'guest') return saver.mirror(state, lastSaved, hostRev, hostLineage);
    const p = saver.save(state, lastSaved);
    if (net?.role === 'host') net.saved(saver.rev, saver.lineage);
    return p;
  };
  const saveTimer = setInterval(save, 10_000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) void save().then(() => pusher?.flush()); });
  window.addEventListener('pagehide', () => void save().then(() => pusher?.flush()));
  let movingOut = false;
  /** This window gave the farm to another one (MOVED): stop and say so. */
  const showMoved = () => {
    const ld = showLoading(document.body, `🌐 ${state.name}`, 'You opened this farm in another window, so it carries on there. Everything here is saved.');
    ld.el.style.zIndex = '9999';
    ld.action('Play here instead', () => location.reload());
  };
  const stopSaving = async () => { clearInterval(saveTimer); clearInterval(helloTimer); await save(); stopped = true; net?.close(); net = null; await saver.flush(); await within(pusher?.flush() ?? Promise.resolve(), 4000); };
  updates.beforeUpdate = stopSaving;
  window.addEventListener('pagehide', () => { net?.close(); });
  const leave = async (logout: boolean) => {
    await stopSaving();
    stopEngines(); setMusicMode('off');
    if (logout) accounts.logout(); else accounts.setLastFarm(null);
    location.reload();
  };

  // ---- the farm album (§17.7, M13): photos live on this device, not in the save
  const albumStore = makeAlbum();
  let lastAuto = 0;
  const snap = async (why: string, caption: string): Promise<Photo | null> => {
    try {
      const day = state.clock.day, who = [...new Set([me, ...state.online])].slice(0, 3).join(', ');
      const p: Photo = {
        id: randomHex(8), farmId: state.farmId, at: Date.now(), day, why, by: me, starred: false,
        caption: `Day ${day} · ${caption}${who ? ` · ${who}` : ''}`.slice(0, 60), img: world.photo(`Day ${day} · ${caption}`),
      };
      await addPhoto(albumStore, p);
      return p;
    } catch (err) { console.warn('photo', err); return null; }
  };
  /** an automatic photo for a big moment — at most one every two real minutes */
  const autoPhoto = (caption: string) => {
    if (TEST_MODE || Date.now() - lastAuto < 120_000) return;
    lastAuto = Date.now();
    void snap('auto', caption).then(p => { if (p) hud.toast('📸 A photo for the album'); });
  };
  // 🧭 Fleet's "Guide": the machine the arrow points to (ui/fleet.ts, drawn by render/world.ts)
  let navTarget: number | null = null;
  /** Where the farmer is: their cab, or their farmer on foot; null when they're only looking at the map. */
  const herePos = (): { x: number; y: number } | null => {
    if (drive.active) { const v = state.vehicles.find(v => v.id === drive.vehicleId); if (v) return { x: v.pos.x, y: v.pos.y }; }
    if (walk.on && !ride.active) return { x: walk.walker.x, y: walk.walker.y };
    return null;
  };
  const hud: Hud = new Hud(getState, me, {
    here: () => herePos(),
    navTo: id => {
      navTarget = id;
      world.nav = null; world.dirty = true;
      const v = id === null ? null : state.vehicles.find(v => v.id === id);
      if (v) hud.toast(`🧭 Follow the orange arrow to ${machineName(state, v)}`);
    },
    navigating: () => navTarget,
    arrangeDrive: () => drive.arrange(),
    redraw: () => { world.dirty = true; },
    album: {
      store: albumStore,
      take: async () => {
        if (manualToday(await albumStore.list(state.farmId), me) >= MAX_MANUAL_PER_DAY) return null;
        return snap('manual', 'Our farm');
      },
    },
    recenter: () => { world.follow = null; world.cam.x = HOME.x; world.cam.y = HOME.y; world.cam.zoom = HOME.zoom; world.dirty = true; },
    rotate: dir => { world.cam.rotate(dir); world.dirty = true; },
    headset: () => {
      if (!xrKind || world.xr.on) return;
      // straight from the tap: the browser only opens the headset view from a user gesture
      world.xr.start(xrKind, { x: world.cam.x, y: world.cam.y }).catch((e: Error) => hud.toast(`🥽 Couldn’t open the headset view${e?.message ? ': ' + e.message : ''}`));
    },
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
    command: c => command(c).then(r => { if (r) { sfx('error'); haptic(30); } return r; }),
    team: () => coop.openTeam(),
    farmers: () => coop.openOnline(),
    fresh: async erase => {
      if (!erase) await stopSaving();
      else { clearInterval(saveTimer); clearInterval(helloTimer); stopped = true; net?.close(); net = null; }
      await freshStart(erase);
    },
    guide: () => guide.restart(),
    story: () => void playStory(document.body, state.name),
    credits: () => void playCredits(document.body, [state.owner, ...state.members]),
    follow: id => { world.follow = id; world.dirty = true; if (id !== null && world.cam.zoom < 0.9) world.cam.zoom = 1.1; },
    drive: id => void enterDrive(id),
    ride: id => void enterRide(id),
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
  const navHud = new NavHud(hud.root, () => { navTarget = null; world.nav = null; world.dirty = true; });

  // ---- live co-op (§18, M8): solo, hosting, or a guest on a friend's farm
  const guest = opts.guest;
  let net: HostSession | GuestSession | null = guest?.session ?? null;
  /** a guest's mirror keeps the host's save rev (§19.3) */
  let hostRev = guest?.msg.rev ?? 0, hostLineage: [number, string][] = guest?.msg.lineage ?? [];
  let hostName = guest?.msg.host ?? me;
  const sim: NetSim = {
    state: () => state,
    setState: s => { state = s; world.invalidateFields(); hud.update(); hud.updateFarmers(); hud.refresh(true); },
    step: cmds => { world.snapshot(); const r = step(state, cmds); handleEvents(); return r; },
  };
  const command = (c: Command): Promise<string | null> => {
    if (pred && net) {
      // a guest's wheel and pedals stay on this phone; the machine's moves go out as poses
      if (c.type === 'drive') { pred.setInput(c.steer, c.throttle); return Promise.resolve(null); }
      if (c.type === 'lowerTool') pred.flagTool(state, c.vehicle, { lowered: c.down });
      if (c.type === 'toolPower') pred.flagTool(state, c.vehicle, { on: c.on });
      if (c.type === 'exitDrive') pred.stop();
      if (c.type === 'gear') pred.setGear(c.gear);
    }
    return net ? net.submit(c) : new Promise<string | null>(done => pending.push({ c, done }));
  };
  // in-game chat (ui/chat.ts): through whoever runs the farm, kept on this phone per farm
  // walkie-talkie (ui/walkie.ts): hold 📻 to talk to everyone on the farm
  const walkie = new Walkie(me, hud.root, t => hud.toast(t), (user, on) => { if (on) world.emote(user, '📻'); });
  const chat = new Chat(me, new ChatLog(state.farmId), text => net?.chat(text), hud.root, t => hud.toast(t), () => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'ghost small walkiemute';
    const label = () => { b.textContent = walkie.muted ? '🔇 Walkie-talkie muted — tap to hear it' : '🔊 Walkie-talkie on — tap to mute'; };
    label();
    b.addEventListener('click', () => { walkie.setMuted(!walkie.muted); label(); });
    return b;
  });
  const onChat = (m: ChatMsg, old?: boolean) => chat.receive(m, old);
  const onEmote = (by: string, e: string) => { world.emote(by, e); if (by !== me) hud.toast(`${by} ${e}`); };
  /** friends' farmers on foot (src/walk): set once walk mode exists */
  let onFoot: (m: FootMsg) => void = () => {};
  let onlineKey = '';
  /** online list the farmers strip last showed */
  let stripKey = '';
  /** Run the farm from this phone (opening it, putting it online, or taking over from a host who left). */
  function startHosting(t: Transport, code: string, expect: string[] = []): HostSession {
    const host: HostSession = new HostSession(t, sim, me, {
      admit: async h => {
        const s = state;
        if (h.user === me) {
          if (!h.kick) return ALREADY_HERE;
          // you, opening it in another window, asked this one to step aside: save everything (here and in
          // the cloud) first, then let that window in and close this one
          if (!movingOut) {
            movingOut = true;
            await save(); await saver.flush(); await within(pusher?.flush() ?? Promise.resolve(), 4000);
            setTimeout(() => void stopSaving().then(showMoved), 400);         // after the answer has gone out
          }
          return MOVED;
        }
        // joined with the farm's code: that's the invitation — they're one of its farmers from now on
        if (!canAccess(s, h.user)) {
          if (s.members.length >= 15) return 'This farm already has 16 farmers';
          void command({ type: 'codeJoin', by: me, user: h.user });
        }
        const known = s.netKeys?.[h.user];
        if (known && known !== h.key) return `That isn’t the PIN ${h.user} used on this farm before`;
        if (host.users.length >= 6) return 'This farm already has 6 farmers online';
        if (!known) void command({ type: 'netKey', by: me, user: h.user, key: h.key });
        const theirs = h.copies.find(c => c.farmId === s.farmId);
        if (theirs && relation({ rev: saver.rev, revBy: me, lineage: saver.lineage } as SaveBlob, { rev: theirs.rev, revBy: theirs.revBy, lineage: theirs.lineage } as SaveBlob) === 'newer') {
          const yes = await coop.ask(`🌾 ${h.user} has a newer copy`, `${h.user} played this farm on their own (saved ${ago(theirs.savedAt)}). Carry on from their copy? Yours is kept in 🗂️ Backups.`, 'Use theirs', 'Keep mine');
          if (yes) return PULL;
        }
        return null;
      },
      saveInfo: () => ({ rev: saver.rev, lineage: saver.lineage }),
      online: users => {
        const was = onlineKey.split(',').filter(Boolean);
        for (const u of users) if (!was.includes(u) && u !== me) hud.toast(`👋 ${u} joined the farm`);
        for (const u of was) if (!users.includes(u) && u !== me) hud.toast(`${u} left the farm 👋`);
        onlineKey = users.join(',');
        coop.update(); hud.updateFarmers();
      },
      emote: onEmote,
      chat: onChat,
      chatLog: () => chat.log.msgs,
      foot: m => onFoot(m),
      mirror: (json, rev, lineage) => {
        const s = readState({ farmId: state.farmId, state: JSON.parse(json) });
        if (!s) { hud.toast('Their copy could not be opened — carrying on with yours'); return; }
        void saves.saveBackup(state.farmId, 'replaced', makeBlob(state, saver, me, Date.now())).catch(() => {});
        emptyCabs(s);
        sim.setState(s);
        saver.adopt(rev, lineage);
        void save();
        hud.toast('🌾 Carrying on from their copy of the farm');
      },
      // another phone already runs this farm: hand over and join it
      yield: to => {
        if (stopped) return;
        hud.toast(`🤝 ${to} is already running the farm — joining them`);
        sessionStorage.setItem('ra.yielded', state.farmId);
        void rejoin();
      },
    }, code, { expect, build: VERSION });
    for (const p of pending.splice(0)) void host.submit(p.c).then(p.done);
    net = host;
    hostName = me;
    onlineKey = host.users.join(',');
    void command({ type: 'online', by: me, users: host.users });
    coop.update();
    return host;
  }
  /** Leave and open the farm again (joins whoever runs it now). */
  const rejoin = async () => { await stopSaving(); location.reload(); };
  let takeoverTimer = 0;
  /** The host left: this phone runs the farm now, with the copy it has. */
  function takeOver(old: string) {
    if (net?.role !== 'guest' || net.connected || stopped) return;
    const g = net;
    const expect = (state.online ?? []).filter(u => u !== me && u !== old);
    const mine = state.vehicles.find(v => v.drive?.by === me);
    const inputs = pred?.inputs;
    pred = null; world.local = null;
    // carry on from the last save the old host announced, so their copy and ours stay one line
    saver.adopt(hostRev, hostLineage);
    startHosting(g.retire(), g.code, expect);
    void save();
    // we drive our machine through the farm itself again
    if (mine && inputs) void command({ type: 'drive', by: me, vehicle: mine.id, steer: inputs.steer, throttle: inputs.throttle });
    coop.setStatus(null);
    hud.toast(`🏠 ${old} left — the farm runs on your phone now`);
  }
  const coop = new Coop(getState, me, {
    info: () => net ? { role: net.role, code: net.code, users: net.role === 'host' ? net.users : (state.online?.length ? state.online : [hostName, me]), host: net.role === 'host' ? me : hostName } : null,
    open: async () => {
      if (net) return net.code;
      const code = state.netCode ?? codeForFarm(state.farmId);
      const t = openTransport(code);
      if (t instanceof TrysteroTransport) await t.ready.catch(() => { throw new Error('Could not go online — check the internet connection'); });
      startHosting(t, code);
      if (!state.netCode) void command({ type: 'netCode', by: me, code });
      return code;
    },
    // leaving: friends still here keep the farm running (the next one takes it over)
    close: () => { if (net) void leave(false); },
    offline: () => {
      void command({ type: 'netCode', by: me, code: null }).then(r => {
        if (r) { hud.toast(r); return; }
        net?.close(); net = null; pred = null; world.local = null;
        void command({ type: 'online', by: me, users: [me] });
        hud.toast('The farm is offline now — playing on alone');
        coop.update(); hud.updateFarmers();
      });
    },
    emote: e => net?.emote(e),
    command: c => command(c),
    toast: t => hud.toast(t),
    showField: num => { const f = state.fields.find(f => f.num === num); if (f) { world.follow = null; world.cam.x = f.rect.x + f.rect.w / 2; world.cam.y = f.rect.y + f.rect.h / 2; world.cam.zoom = Math.max(world.cam.zoom, 0.8); select(num); } },
    farmersChanged: removed => {
      hud.updateFarmers();
      // off the online list too, or the farm would still show up on their phone
      if (removed && CLOUD_ON && cloud.signedIn && cloud.user === state.owner) void dropFarmer(cloud, drops, state.farmId, removed).then(ok => { if (!ok) hud.toast('☁️ Offline — they come off the online list when you’re back online'); });
    },
    follow: user => {
      const v = state.vehicles.find(v => v.drive?.by === user) ?? state.vehicles.find(v => v.user === user);
      if (!v) { hud.toast(`${user} isn’t driving anything right now`); return; }
      world.follow = v.id; world.dirty = true; if (world.cam.zoom < 0.9) world.cam.zoom = 1.1;
    },
  }, hud.root);
  hud.tools.prepend(coop.pill, coop.teamBtn, coop.emoteBtn, chat.btn);
  // opened an online farm nobody was on: this phone runs it
  if (opts.host) startHosting(opts.host.transport, opts.host.code);
  if (guest) {
    const hk = guest.hooks;
    // the phone running the farm left: the next farmer online takes it over (same code, same farm)
    hk.hostLost = old => {
      if (stopped) return;
      void save();
      const others = (state.online ?? []).filter(u => u !== old);
      const rank = Math.max(0, others.indexOf(me));
      // another phone already runs the farm (two settled on one): we're joining it, so only take over if that fails
      const nearby = guest.session.hostNearby;
      coop.setStatus(rank === 0 && !nearby ? `🔄 ${old} left — taking the farm over…` : `🔄 ${old} left — reconnecting…`);
      clearTimeout(takeoverTimer);
      takeoverTimer = window.setTimeout(() => takeOver(old), (nearby ? 6000 : 400) + rank * 5000);
    };
    hk.hostFound = user => {
      clearTimeout(takeoverTimer);
      hostName = user;
      coop.setStatus(null);
      hud.toast(`🤝 ${user}’s phone runs the farm now`);
    };
    hk.saved = (rev, lineage) => { hostRev = rev; hostLineage = lineage; };
    hk.emote = onEmote;
    hk.chat = onChat;
    hk.foot = m => onFoot(m);
    hk.waiting = on => coop.setStatus(on ? `⏳ Waiting for ${hostName}…` : null);
    hk.syncing = () => { coop.setStatus('🔄 Syncing…'); setTimeout(() => coop.setStatus(null), 2500); };
    guest.session.attach(sim);
    setTimeout(() => hud.toast(`🤝 You’re on ${state.name} with ${hostName} — live!`), 600);
  }
  // ---- offline catch-up (§4.4): the farm moves on by the real time it sat closed
  // presence (§17): tell the farm who is here and what time it is, now and every minute
  void command({ type: 'hello', by: me, now: Date.now(), tz: new Date().getTimezoneOffset() });
  // friends who joined by code while nobody was online are on the online list only: the phone that runs the farm adds them
  const syncFarmers = () => {
    if (stopped || net?.role === 'guest' || !CLOUD_ON || !cloud.signedIn || cloud.user !== me) return;
    void newFarmers(cloud, drops, state, me).then(names => {
      for (const user of names) if (!stopped && net?.role !== 'guest') void command({ type: 'codeJoin', by: me, user }).then(r => { if (!r) { hud.toast(`🤝 ${user} joined the farm with its code`); hud.updateFarmers(); } });
    });
  };
  syncFarmers();
  const helloTimer = setInterval(() => {
    if (stopped) return;
    void command({ type: 'hello', by: me, now: Date.now(), tz: new Date().getTimezoneOffset() });
    syncFarmers();
  }, 60_000);
  // idle on an online farm for 5 minutes: leave the session (saved), so friends or another window carry on
  const IDLE_MS = Number(new URLSearchParams(location.search).get('idle')) || 5 * 60_000;
  let lastInput = Date.now();
  for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, () => { lastInput = Date.now(); }, { passive: true, capture: true });
  const idleTimer = setInterval(() => {
    if (stopped || movingOut || !net || Date.now() - lastInput < IDLE_MS) return;
    clearInterval(idleTimer);
    const mins = Math.round(IDLE_MS / 60_000);
    void stopSaving().then(() => {
      stopEngines(); setMusicMode('off');
      const ld = showLoading(document.body, `💤 ${state.name}`, `You were idle for ${mins >= 1 ? `${mins} minute${mins === 1 ? '' : 's'}` : 'a while'}, so you left the farm. Everything is saved.`);
      ld.el.style.zIndex = '9999';
      ld.action('Back to the farm', () => location.reload());
    });
  }, Math.min(5000, IDLE_MS / 4));
  if (!opts.fresh && !guest) void command({ type: 'catchUp', by: me, awayMs: Math.max(0, Date.now() - from.wallClockSavedAt) });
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
      if (world.xr.on) return; // the headset's table has no chase view
      // each view keeps the zoom you last chose for it (the chase view keeps its own distance)
      if (world.chase !== null) { world.chase = null; world.cam.chaseAz = null; world.follow = drive.vehicleId; world.cam.zoom = topZoom; }
      else { topZoom = world.cam.zoom; world.follow = null; world.chase = drive.vehicleId; }
      world.dirty = true;
    },
    toast: t => hud.toast(t),
  });
  app.append(drive.root);
  // ---- ride along (M8.6): sit beside the driver and work the tool
  const ride = new RideUI(getState, me, {
    command: c => command(c),
    exit: () => void exitRide(),
    toggleCamera: () => {
      if (world.chase !== null) { world.chase = null; world.cam.chaseAz = null; world.follow = ride.vehicleId; world.cam.zoom = topZoom; }
      else { topZoom = world.cam.zoom; world.follow = null; world.chase = ride.vehicleId; }
      world.dirty = true;
    },
  });
  app.append(ride.root);
  // ---- walk mode: your farmer on foot with a joystick (src/walk; Settings → Walk around turns it off)
  const walk = new WalkMode(world, getState, me, colourFor(me), { enterDrive: id => void enterDrive(id), busy: () => drive.active || ride.active, send: m => net?.foot(m), repair: id => void command({ type: 'repair', by: me, vehicle: id }).then(r => { if (r) hud.toast(r); }) });
  // Easter egg: the uncle on the porch step talks when you come up to him (walk/uncle.ts)
  const uncle = new Uncle(world.scene, Math.floor(Math.random() * UNCLE_LINES.length));
  const porchLamp = new PorchLamp(world.scene);
  let uncleZoom = false;
  onFoot = m => walk.heard(m);
  app.append(walk.stick.root);
  async function enterRide(id: number) {
    const r = await command({ type: 'ride', by: me, vehicle: id });
    if (r) { hud.toast(r); sfx('error'); return; }
    select(null);
    world.chase = null; world.cam.chaseAz = null;
    world.follow = id;
    world.cam.zoom = topZoom;
    world.cam.chaseLook = 0;
    ride.open(id);
    sfx('clank');
    hud.toast('You’re riding along! 🧑‍🤝‍🧑');
  }
  async function exitRide() {
    const id = ride.vehicleId;
    ride.close();
    world.chase = null; world.cam.chaseAz = null; world.follow = null;
    world.dirty = true;
    if (id < 0) return;
    const v = state.vehicles.find(v => v.id === id);
    if (v) { world.cam.x = v.pos.x; world.cam.y = v.pos.y; world.cam.zoom = Math.max(world.cam.zoom, 1.4); }
    walk.leftVehicle(v);
    if (v?.rider === me) await command({ type: 'unride', by: me, vehicle: id });
  }
  async function enterDrive(id: number) {
    const r = await command({ type: 'enterDrive', by: me, vehicle: id });
    if (r) { hud.toast(r); sfx('error'); return; }
    select(null);
    // default view is the normal top-down one (it follows the machine); the camera button switches to the chase view
    world.chase = null; world.cam.chaseAz = null;
    world.follow = id;
    world.cam.zoom = topZoom;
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
    walk.leftVehicle(v);
    if (v?.drive?.by === me) await command({ type: 'exitDrive', by: me, vehicle: id });
  }
  // ---- the neighbour grandpa's guide + the story (M13 step 3): new farms (or a friend's farm in its first minutes)
  const guideOn = TEST_MODE ? new URLSearchParams(location.search).has('guide') : true;
  const guide = new Guide(getState, () => world.cam, state.farmId, me, hud.root, guideOn && (!!opts.fresh || state.tick < STARTER_TICKS), (x, y) => { world.follow = null; world.cam.x = x; world.cam.y = y; world.dirty = true; });
  coop.pill.addEventListener('click', () => guide.flag('friends'));
  if (opts.fresh && !TEST_MODE && guide.active) void playStory(document.body, state.name).then(() => guide.resume());
  else setTimeout(() => guide.resume(), 1200);
  const juice = new Juice(world, hud, getState, me);
  world.onVehicleClonk = (_id, x, y, st) => juice.clonk(x, y, st);

  function select(num: number | null) {
    world.selectedField = num;
    world.selectedVehicle = null;
    hud.showField(num == null ? null : state.fields.find(f => f.num === num) ?? null);
    world.dirty = true;
  }
  function selectVehicle(id: number) {
    world.selectedField = null;
    world.selectedVehicle = id;
    guide.flag('tractor');
    hud.showVehicle(state.vehicles.find(v => v.id === id) ?? null);
    world.dirty = true;
  }

  /** a tap on the farm at map point (x, y): a pen, a plant, the silo, else a field */
  function tapAt(x: number, y: number) {
      // a built pen: tap it to look after the animals
      if (state.animals?.pens.some(p => inRect(x, y, penRect(p.animal)))) { hud.openPanel('animals'); return; }
      // a built plant: tap it to see what it is making
      if (state.production?.plants.some(p => inRect(x, y, PLANT_SPOTS[PLANTS[p.id].spot]))) { hud.openPanel('production'); return; }
      // the farmyard silo: tap it to see what grain we have
      if (BUILDINGS.some(b => b.kind === 'silo' && inRect(x, y, b.rect, 6) && inRect(b.rect.x, b.rect.y, POIS[0].rect))) { select(null); hud.openPanel('silo'); return; }
      const num = world.fieldAt(x, y);
      select(num === world.selectedField ? null : num);
  }
  const input = new PointerInput(canvas, world.cam, {
    changed: () => { world.dirty = true; },
    tap: (sx, sy) => {
      if (drive.active || ride.active) return;
      const vid = world.vehicleAt(sx, sy);
      if (vid !== null) { selectVehicle(vid); return; }
      const [x, y] = world.cam.toWorld(sx, sy);
      tapAt(x, y);
    },
    escape: () => { if (drive.active) void exitDrive(); else if (ride.active) void exitRide(); else select(null); },
    keysBlocked: () => drive.active || ride.active || walk.ownsKeys,
    userMoved: () => { if (!drive.active && !ride.active) { world.follow = null; walk.detach(); } }, // while driving the camera always follows
  });
  // 🥽 headset (render/xr.ts): a tap on the table picks the same things, with a name card over it
  // (the cards and menus come into the headset in step 2)
  world.onXrTap = (vid, x, y) => {
    if (vid !== null) {
      selectVehicle(vid);
      const v = state.vehicles.find(v => v.id === vid);
      world.xr.setLabel(v ? machineName(state, v) : null, v ? { x: v.pos.x, y: v.pos.y, z: 4 } : undefined);
      return;
    }
    const before = world.selectedField;
    tapAt(x, y);
    // a pen, plant or silo opens its own panel (step 2 in the headset): no stale field card then
    const f = world.selectedField != null && (world.selectedField !== before || world.fieldAt(x, y) === before) ? state.fields.find(f => f.num === world.selectedField) : null;
    world.xr.setLabel(f ? `Field ${f.num}${f.owned ? '' : ' · for sale'}` : null, f ? { x: f.rect.x + f.rect.w / 2, y: f.rect.y + f.rect.h / 2, z: 2 } : undefined);
  };
  world.onXr = on => {
    document.body.classList.toggle('in-headset', on);
    if (on) {
      // the table shows the farm from above: driving goes on (the table follows the machine), no chase view
      if (ride.active) void exitRide();
      world.chase = null; world.cam.chaseAz = null;
      world.follow = drive.active ? drive.vehicleId : null; walk.detach();
    } else { world.xr.setLabel(null); hud.refresh(true); }
  };
  // driving from the headset: triggers are the pedals, the left stick steers, the rest is on the table's edge
  world.xr.cab = {
    view: () => drive.xrView(),
    pad: (steer, gas, brake) => { drive.pad.steer = steer; drive.pad.gas = gas; drive.pad.brake = brake; },
    canDrive: () => {
      const v = world.selectedVehicle !== null ? state.vehicles.find(v => v.id === world.selectedVehicle) : undefined;
      return v && !drive.active && (v.kind === 'tractor' || v.kind === 'harvester' || v.kind === 'pickup') && !MACHINES[v.model].npc && (!v.drive || v.drive.by === me) ? machineName(state, v) : null;
    },
    drive: () => { const id = world.selectedVehicle; if (id !== null) { world.xr.setLabel(null); void enterDrive(id); } },
  };
  let xrKind: XRKind | null = null;
  if (!TEST_MODE) void XRMode.supported().then(k => { xrKind = k; hud.showHeadset(!!k); });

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
      else if (e.k === 'wreck') {
        // crashed into bits (sim/wreck.ts): the driver hops out, walks up to the bits and repairs it
        const v = state.vehicles.find(v => v.id === e.vehicle), name = v ? MACHINES[v.model].name : 'A machine';
        if (drive.active && drive.vehicleId === e.vehicle) void exitDrive();
        if (ride.active && ride.vehicleId === e.vehicle) void exitRide();
        const fixHint = walk.on ? ' — walk up to the bits and repair it 🔧' : '';
        if (e.driver === me) hud.toast(`💥 ${name} fell apart!${walk.on ? ' Walk up to the bits and repair it 🔧' : ' Putting it back together…'}`);
        else if (e.by === me) hud.toast(`💥 You smashed ${name} to bits${fixHint}`);
        else hud.toast(`💥 ${name} fell apart${e.by ? ` — ${e.by} rammed it` : ''}`);
        // with walking off nobody can get to the bits: whoever did it (or drove it) puts it back after a few seconds
        if (!walk.on && (e.driver === me || (!e.driver && e.by === me))) setTimeout(() => void command({ type: 'repair', by: me, vehicle: e.vehicle }), 6000);
        void save();
      } else if (e.k === 'strain') {
        // the engine lugs (sim/engine.ts): a plough in D — shift down before it blows
        if (e.by === me) hud.toast('🔥 The engine is struggling! Shift to L 🐢 or ease off');
      } else if (e.k === 'engineOut') {
        // the engine blew out (sim/engine.ts): the driver is thrown out coughing, walks over and fixes it
        const v = state.vehicles.find(v => v.id === e.vehicle), name = v ? MACHINES[v.model].name : 'A machine';
        if (drive.active && drive.vehicleId === e.vehicle) void exitDrive();
        if (ride.active && ride.vehicleId === e.vehicle) void exitRide();
        if (e.driver === me) hud.toast(`💨 *cough cough* ${name}'s engine blew out!${walk.on ? ' Walk up to it and fix it 🔧 — and plough in L next time 🐢' : ' Fixing it… plough in L next time 🐢'}`);
        else hud.toast(`💨 ${name}'s engine blew out${e.driver ? ` — ${e.driver} ploughed in D` : ''}`);
        if (!walk.on && e.driver === me) setTimeout(() => void command({ type: 'repair', by: me, vehicle: e.vehicle }), 6000);
        void save();
      } else if (e.k === 'repaired') { world.dirty = true; void save(); }
      else if (e.k === 'stage') {
        const f = state.fields.find(f => f.id === e.fieldId);
        if (f) world.invalidateFields(f.rect);
        if (f && e.state === 'READY') { hud.toast(`Field ${f.num} is ready to harvest ✨`); notify('🌾 Ready to harvest', `Field ${f.num} on ${state.name} is ripe`, `ready${f.num}`); }
        hud.refresh(true);
      } else if (e.k === 'harvested') {
        const f = state.fields.find(f => f.id === e.fieldId);
        hud.toast(`🌾 ${fmt(e.litres)} L ${GOODS[e.good].name.toLowerCase()} from Field ${f?.num ?? ''}${e.perfect ? ' · Perfect Yield ✨' : ''}`);
        if (e.fee) hud.toast(`Bill kept ${fmt(e.fee)} L as his fee 🤝`);
      } else if (e.k === 'full') hud.toast('Tank full! Unload into a trailer or at the silo 🌾');
      else if (e.k === 'stuck') {
        const v = state.vehicles.find(x => x.id === e.vehicle);
        hud.toast(e.by === me ? '🪢 Stuck in the mud! Bring another tractor to tow it out' : `🪢 ${e.by}’s ${v ? MACHINES[v.model].name : 'machine'} is stuck in the mud — go and tow it out!`);
        if (e.by !== me) notify('🪢 Stuck in the mud', `${e.by} needs a tow on ${state.name}`, 'stuck');
        sfx('full'); void save();
      } else if (e.k === 'towedOut') {
        const v = state.vehicles.find(x => x.id === e.vehicle);
        hud.toast(e.coins ? `🚜 A neighbour pulled the ${v ? MACHINES[v.model].name : 'machine'} out of the mud · −${fmt(e.coins)}` : `🎉 ${e.by === me ? 'You' : e.by} pulled the ${v ? MACHINES[v.model].name : 'machine'} out of the mud!`);
        sfx('chime'); hud.update(); void save();
      }
      else if (e.k === 'stored' && e.litres > 0) hud.toast(`🏚️ ${fmt(e.litres)} L ${GOODS[e.good].name.toLowerCase()} into the silo`);
      else if (e.k === 'refilled' && e.by === me) {
        const t = state.vehicles.find(v => v.id === e.vehicle);
        hud.toast(t && MACHINES[t.model].tool === 'spreader' ? `🧪 Spreader filled: ${fmt(e.litres)} L for ${fmt(e.coins)} coins` : `🌱 ${t ? MACHINES[t.model].name : 'Hopper'} filled with ${fmt(e.litres)} L of seed`);
        hud.update();
      }
      else if (e.k === 'overflow') hud.toast(`Silo full — sold ${fmt(e.litres)} L extra for ${fmt(e.coins)} coins`);
      else if (e.k === 'sold') { notify('🚚 Valley Freight paid', `+${fmt(e.coins)} for ${fmt(e.litres)} L ${GOODS[e.good].name.toLowerCase()}`, 'sold'); hud.toast(`+${fmt(e.coins)} 🪙 Valley Freight sold ${fmt(e.litres)} L ${GOODS[e.good].name.toLowerCase()}`); hud.update(); void save(); }
      else if (e.k === 'truck') hud.update();
      else if (e.k === 'reputation' || e.k === 'goal') hud.update();
      else if (e.k === 'away') { world.invalidateFields(); hud.update(); hud.refresh(true); if (e.by === me) { if (welcoming) awaySum = e.summary; else showWelcome(e.summary); } void save(); }
      else if (e.k === 'weekGoal') { notify('🏅 Weekly farm goal reached!', `+${fmt(e.reward)} for everyone on ${state.name}`, 'week'); hud.toast(`🏅 Weekly farm goal reached! +${fmt(e.reward)} for everyone`); hud.update(); void save(); }
      else if (e.k === 'milestone') { hud.update(); hud.refresh(true); void save(); if (e.by === me) autoPhoto(MILESTONE[e.id]?.title ?? 'A big day'); }
      else if (e.k === 'book') { if (e.by === me) hud.toast(`📖 Farm Book: ${BOOK_BY_ID[e.id]?.name ?? 'a new stamp'}${e.coins ? ` +${fmt(e.coins)} 🪙` : ''}`); hud.update(); }
      else if (e.k === 'teamDone') {
        const name = TEAM_NAME[e.kind as keyof typeof TEAM_NAME]?.name ?? 'Team job';
        hud.toast(`🏆 ${name} done together! +${fmt(e.coins)} and a trophy`);
        notify('🏆 Team job done!', `${name}: +${fmt(e.coins)} for ${state.name}`, 'team');
        sfx('kaching'); hud.update(); void save();
      } else if (e.k === 'team') hud.refresh(true);
      else if (e.k === 'titles') {
        const ti = TITLE_BY_ID[e.got[me]];
        if (ti) hud.toast(`🏅 Your title for last week: ${ti.icon} ${ti.name} — ${ti.why}!`);
        hud.updateFarmers(); hud.update();
      }
      else if (e.k === 'welcomeTractor') { hud.toast('🚜 A second Old Rusty rolled into the yard — one each!'); sfx('kaching'); hud.refresh(true); void save(); }
      else if (e.k === 'newDay') { hud.update(); hud.refresh(true); }
      else if (e.k === 'daily' && e.by === me) { hud.update(); setTimeout(() => { if (!drive.active && !ride.active && !replay && !document.querySelector('.away')) hud.openPanel('farm'); }, 900); }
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
  // (or ⚙️ Settings → Show frame rate); the step is the graphics quality ladder's (render/quality.ts)
  {
    const urlFps = new URLSearchParams(location.search).has('fps');
    const el = document.createElement('div');
    el.className = 'fps-meter';
    setInterval(() => {
      const on = urlFps || settings.showFps;
      if (on !== el.isConnected) { if (on) document.body.append(el); else el.remove(); }
      if (!on) return;
      const st = world.stats;
      el.textContent = `${st.fps} fps · ${st.mode} ${st.level + 1}/6 · ×${st.pr.toFixed(2)} · ${st.calls} calls · ${Math.round(st.tris / 1000)}k tris`;
    }, 500);
  }

  // ---- loop: fixed 10 Hz sim, render only when something changed (§2 idle throttling)
  let acc = 0, last = performance.now(), lastMinute = -1, lastRefresh = 0, lastAmbient = 0;
  function frame(now: number) {
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    if (!document.hidden || world.xr.on) {
      if (net) {
        // live: the host runs ticks and sends them out; a guest runs the ticks it has received
        net.pump(dt * 1000);
        world.alpha = net.alpha;
        if (pred && net.role === 'guest' && net.connected) { pred.update(state, dt * 1000); world.local = pred.active ? id => pred!.local(id) : null; }
      } else {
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
      }
      juice.update(dt);
      if (state.jobs.length || world.animating) { world.dirty = true; }
      // wind over ripe crops / waves: keep it alive at ~20 fps when nothing else moves
      else if (world.ambientMotion && now - lastAmbient > 50) { lastAmbient = now; world.dirty = true; }
      walk.update(dt);
      {
        const dv = drive.active ? state.vehicles.find(v => v.id === drive.vehicleId) : undefined;
        const who = dv ? dv.pos : walk.on && !drive.active && !ride.active ? { x: walk.walker.x, y: walk.walker.y } : null;
        if (uncle.update(dt, who) || uncle.bubble || world.bubble) world.dirty = true;
    // he's started on you: whatever the zoom, swing right in so you see him up close
    if (uncle.approached && world.cam.chaseAz === null) uncleZoom = true;
    if (uncleZoom) {
      const cam = world.cam;
      cam.zoom += (ZOOM_MAX - cam.zoom) * Math.min(1, dt * 3.5);
      if (ZOOM_MAX - cam.zoom < 0.02 || cam.chaseAz !== null) { if (cam.chaseAz === null) cam.zoom = ZOOM_MAX; uncleZoom = false; }
      world.dirty = true;
    }
        if (porchLamp.update(world.night)) world.dirty = true;
        world.bubble = uncle.bubble;
      }
      // 🧭 the way to a machine: keep the arrow pointing, and stop once you're there
      if (navTarget !== null) {
        const v = state.vehicles.find(v => v.id === navTarget);
        const from = herePos();
        const dv = drive.active ? state.vehicles.find(x => x.id === drive.vehicleId) : undefined;
        const d = v && from ? Math.hypot(v.pos.x - from.x, v.pos.y - from.y) : Infinity;
        // there: on foot beside it, in its cab, pulling it, or driving right up to it
        const there = !!v && (dv?.id === v.id || dv?.implement === v.id || d < (dv ? 9 : 5));
        if (!v || there) {
          if (v) { hud.toast(`📍 Here’s ${machineName(state, v)}!`); sfx('coin'); }
          navTarget = null; world.nav = null; world.dirty = true;
          navHud.update(dt, null);
        } else {
          // the compass points from the farmer (or the middle of the map when just looking) to the machine
          const o = from ?? { x: world.cam.x, y: world.cam.y };
          const angle = world.screenAngle(o.x, o.y, v.pos.x, v.pos.y);
          const dd = Math.hypot(v.pos.x - o.x, v.pos.y - o.y);
          navHud.update(dt, angle === null ? null : { angle, name: machineName(state, v), dist: distText(from ? d : dd) });
          world.nav = { x: v.pos.x, y: v.pos.y };
          world.dirty = true;
        }
      } else navHud.update(dt, null);
      world.updateFollow(dt);
      if (now - lastRefresh > 250) {
        lastRefresh = now; hud.refresh(); coop.update(); chat.show(!!net); walkie.use(net?.transport ?? null);
        // the farmers strip follows the farm's own online list (on the phone running the farm it changes a tick after the hook)
        const k = (state.online ?? []).join(',');
        if (k !== stripKey) { stripKey = k; if (net?.role === 'guest') onlineKey = k; hud.updateFarmers(); }
      }
      const minute = Math.floor(state.clock.minute);
      if (minute !== lastMinute) { lastMinute = minute; hud.update(); world.dirty = true; }
      input.update(dt);
      drive.update(dt);
      world.guide = drive.active ? drive.row : null;
      ride.update();
      guide.update();
      replay?.update(dt);
      world.frame(now);
    }
  }
  // three's loop: the page's own frames normally, the headset's frames while in the headset view
  world.renderer.setAnimationLoop(frame);
  // a phone that kept the game in the background for a while catches up on return, like a reopen (§4.4)
  let hiddenAt = 0, handedOff = false;
  /** The farm can't wait for a phone in a pocket: leaving the app hands it to the friends here at once.
   *  (A phone stops the page the moment it's hidden — iPhones do — so no timer would ever fire: the goodbye goes now.) */
  const handOver = () => {
    if (net?.role !== 'host' || !net.peerCount || stopped) return;
    void save();
    net.close(); net = null; handedOff = true;
  };
  window.addEventListener('pagehide', handOver);
  document.addEventListener('visibilitychange', () => {
    // in the headset the page may count as hidden, but the farm runs on (and the player is right here)
    if (world.xr.on) return;
    last = performance.now(); acc = 0;
    if (document.hidden) {
      hiddenAt = Date.now();
      handOver();
      return;
    }
    // back after a while on a live farm: open it again (it may be running on a friend's phone now)
    if (!stopped && (handedOff || (net && hiddenAt && Date.now() - hiddenAt > 8000 && (net.role === 'guest' || net.peerCount)))) { void rejoin(); return; }
    if (hiddenAt && !stopped) {
      void command({ type: 'hello', by: me, now: Date.now(), tz: new Date().getTimezoneOffset() });
      // live, the farm waited for everyone (it doesn't jump ahead under friends' feet)
      if (!net) void command({ type: 'catchUp', by: me, awayMs: Math.max(0, Date.now() - hiddenAt) });
    }
    hiddenAt = 0;
  });

  // handy in the console while developing
  // plan a farm night (§1a.7): a reminder when the most-voted time comes up (while the game is open)
  const reminded = new Set<string>();
  setInterval(() => {
    const t = state.team;
    const best = t && !t.done ? bestSlot(t) : null;
    if (!t || best === null) return;
    const at = slotTime(t, best).getTime(), k = `${t.week}:${best}`, now = Date.now();
    if (now >= at - 15 * 60000 && now < at + 60 * 60000 && !reminded.has(k)) {
      reminded.add(k);
      hud.toast(`🌙 Farm night: ${slotName(t, best)} — ${TEAM_NAME[t.kind].name}!`);
      notify('🌙 Farm night!', `${TEAM_NAME[t.kind].name} on ${state.name} — friends planned to play now`, 'night');
    }
  }, 30_000);

  (window as any).ra = { me, settingsObj: settings, uncle, walkie, chat, get navTarget() { return navTarget; }, command, weatherOn, coop, get net() { return net; }, drive, ride, walk, enterDrive, exitDrive, enterRide, exitRide, get state() { return state; }, set state(s: GameState) { state = s; world.invalidateFields(); }, world, save, hud, juice, step: (n = 1) => { for (let i = 0; i < n; i++) { world.snapshot(); step(state); handleEvents(); } world.dirty = true; } };
}

// ---- PWA: offline cache (production builds only)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

void boot();
