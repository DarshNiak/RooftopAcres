// Browser smoke test: UI checks only (game rules live in the Vitest unit tests).
// Login → careers → farm → field card + confirm sheet → every sheet → drive mode
// (wheel, pedals, cruise, hide, exit) → settings → members → reload restores the
// career → other users → zero console errors. Phone portrait, phone landscape and
// desktop run in parallel, each in its own browser context.
//
// The game runs in ?test mode (minimal 3D, ≤ 2 fps) unless TEST=0. Anything that
// takes game time is fast-forwarded with window.ra.step(n) instead of waited for.
// SHOTS=1 saves screenshots (deviceScaleFactor 1) to the out dir.
//
// Usage: npm run e2e  (builds, serves and runs this — see tests/e2e/run.cjs)
//        URL=http://localhost:4173/ node tests/e2e/smoke.cjs [outDir]
const { chromium, devices } = require('playwright');
const path = require('path');
const fs = require('fs');

const BASE = process.env.URL || 'http://localhost:4173/';
const TEST = process.env.TEST !== '0';
const SHOTS = process.env.SHOTS === '1';
// ?local: a farm with a friend added goes online between tabs of this browser, not over the internet (a test box may have none)
const URL = BASE + (TEST ? '?test&local' : '?local');
const out = process.argv[2] || 'test-results';
if (SHOTS) fs.mkdirSync(out, { recursive: true });

const RUNS = [
  { name: 'phone-portrait', ctx: { ...devices['iPhone 13'], deviceScaleFactor: 1 } },
  { name: 'phone-landscape', ctx: { ...devices['iPhone 13 landscape'], deviceScaleFactor: 1 } },
  { name: 'desktop', ctx: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 } },
];

const rustyOf = () => { const t = window.ra.state.vehicles.find(v => v.model === 't_rusty'); return { x: t.pos.x, y: t.pos.y, speed: t.speed, steer: t.drive?.steer ?? 0, throttle: t.drive?.throttle ?? 0, driving: !!t.drive }; };

async function run(browser, r) {
  const t0 = Date.now();
  const fails = [];
  const check = (ok, msg) => { if (!ok) fails.push(msg); };
  const ctx = await browser.newContext(r.ctx);
  const page = await ctx.newPage();
  page.setDefaultTimeout(TEST ? 15000 : 60000); // real rendering on a CPU-only GPU is slow
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async name => { if (SHOTS) await page.screenshot({ path: path.join(out, `${r.name}-${name}.png`) }); };
  const touch = !!r.ctx.hasTouch;
  const tap = async (x, y) => { if (touch) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y); };
  /** point the camera at a world spot and tap it */
  const tapWorld = async (x, y, h = 0) => {
    const p = await page.evaluate(([x, y, h]) => { const w = window.ra.world; w.follow = null; w.cam.x = x; w.cam.y = y; w.cam.zoom = Math.max(w.cam.zoom, 1.4); w.cam.sync(); w.dirty = true; return w.cam.toScreen(x, y, h); }, [x, y, h]);
    await tap(p[0], p[1]);
  };
  const rusty = () => page.evaluate(rustyOf);
  const login = async (user, pin) => {
    await page.fill('input[name=user]', user);
    await page.fill('input[name=pin]', pin);
    await page.click('button[type=submit]');
    await page.waitForSelector('.careers');
  };
  const openMenu = async () => { await page.click('.topbar .icon-btn'); await page.waitForSelector('.sheet'); };
  // the 🏠 Farm sheet (daily tasks) opens by itself just after the farm loads
  const closeDaily = async () => {
    const p = await page.waitForSelector('.panel', { timeout: 4000 }).catch(() => null);
    if (p) await page.click('.panel .close');
  };

  try {
    // ---- login + new career
    await page.goto(URL);
    await page.waitForSelector('input[name=user]');
    await shot('login');
    await login('Yumpri', '1234');
    await page.click('[data-k=new]');
    await page.fill('input[name=name]', 'Sunny Acres');
    await page.click('button[type=submit]');
    await page.waitForSelector('canvas.world');
    check(await page.evaluate(() => typeof window.ra?.step === 'function'), 'game loaded');
    await closeDaily();
    check(await page.evaluate(() => Object.values(window.ra.state.daily)[0]?.tasks.length) === 3, 'daily tasks');
    await shot('farm');

    // ---- field card: status only (v0.44) — the field is worked from the machines
    await tapWorld(404, 776);
    await page.waitForSelector('.card.open h2');
    check(await page.textContent('.card.open h2') === 'Field 1', 'field card');
    check(await page.$('.card ul.parts li') !== null, 'field card shows the field\'s parts');
    check(await page.$('.card [data-op]') === null, 'no plough/sow buttons on the field card');
    await shot('fieldcard');
    // a hired driver from the cab's Auto: Old Rusty + plough, parked on Field 1
    await page.evaluate(() => {
      const s = window.ra.state, f = s.fields.find(f => f.num === 1);
      const t = s.vehicles.find(v => v.model === 't_rusty'), p = s.vehicles.find(v => v.kind === 'implement' && v.model.includes('plough'));
      window.ra.command({ type: 'startJob', by: window.ra.me, kind: 'plough', fieldId: f.id, tractor: t.id, implement: p?.id });
    });
    await page.waitForFunction(() => window.ra.state.jobs.length === 1);
    await page.waitForSelector('.jobchip');
    // fast-forward the hired driver to the end of the job
    await page.evaluate(() => { for (let i = 0; i < 8000 && window.ra.state.jobs.length; i++) window.ra.step(1); });
    check(await page.evaluate(() => window.ra.state.fields.find(f => f.num === 1).state) === 'PLOUGHED', 'F1 ploughed (fast-forward)');
    await page.click('.card.open .close', { timeout: 2000 }).catch(() => {});

    // ---- every sheet opens and closes
    for (const [sel, inside, name] of [
      ['.tabbar [data-tab=farm]', '.panel .task', 'farm'],
      ['.tabbar [data-tab=market]', '.market .good', 'market'],
      ['.tabbar [data-tab=shop]', '.panel .fscard', 'shop'],
      ['.tabbar [data-tab=orders]', '.panel .shopitem', 'orders'],
      ['.tabbar [data-tab=land]', '.panel [data-askf]', 'land'],
      ['.topbar .money', '.panel .fin-top', 'finance'],
      ['.tabbar [data-tab=animals]', '.panel .shopitem.pen', 'animals'],
      ['.tabbar [data-tab=plants]', '.panel .shopitem.pen', 'plants'],
      ['.tabbar [data-tab=crew]', '.panel .shopitem.pen', 'crew'],
    ]) {
      await page.click(sel);
      check(await page.waitForSelector(inside, { timeout: 5000 }).then(() => true, () => false), `${name} sheet opens`);
      await shot(name);
      if (name === 'shop') {
        for (const k of ['implement', 'harvester', 'trailer']) {
          await page.click(`.panel [data-tab=${k}]`);
          check(await page.waitForSelector('.panel .pv-canvas', { timeout: 5000 }).then(() => true, () => false), `shop: 3D preview for ${k}s`);
          await page.waitForTimeout(300);
          await shot(`shop-${k}`);
        }
        await page.click('.panel [data-tab=tractor]');
        if (SHOTS && r.name === 'desktop') {
          for (const id of await page.$$eval('.panel .fscard', cs => cs.map(c => c.dataset.sel))) {
            await page.click(`.panel .fscard[data-sel=${id}]`);
            await page.waitForTimeout(700);
            await shot(`shop-tractor-${id}`);
          }
        }
      }
      if (name === 'orders') check((await page.$$('.panel .shopitem')).length === 3, 'three orders');
      if (name === 'shop' || name === 'land') {
        check(await page.$$eval('.panel button', bs => !bs.some(b => /🔒|Lv \d/.test(b.textContent))), `${name}: no level locks`);
        check(await page.$('.panel .ok, .panel .saving') !== null, `${name}: affordable / saving-for marks`);
      }
      await page.click(name === 'market' ? '.market .close' : '.panel .close');
    }
    // ---- animals (M9): build a coop, add chickens, feed, let a day pass, collect
    await page.evaluate(() => { window.ra.state.money += 50000; window.ra.state.storage.wheat = 500; });
    await page.click('.tabbar [data-tab=animals]');
    const ok = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 5000 }).then(() => true, () => false);
    await page.click('.panel [data-act=ask]');
    await page.click('.panel [data-act=build]');
    await page.waitForSelector('.panel .pen.card2');
    await page.click('.panel [data-act=buy][data-n="5"]');
    check(await ok(() => window.ra.state.animals?.pens[0]?.count === 5), 'animals: coop built, 5 chickens');
    await page.waitForSelector('.panel [data-act=feed]:not([disabled])');
    await page.click('.panel [data-act=feed]');
    check(await ok(() => window.ra.state.animals.pens[0].trough > 0), 'animals: fed');
    await page.waitForSelector('.panel [data-pet="0"]');
    await page.click('.panel [data-pet="0"]');
    check(await ok(() => window.ra.state.animals.pens[0].petted[0] === window.ra.state.clock.day), 'animals: petted');
    await shot('animals');
    await page.evaluate(() => { window.ra.state.clock.minute = 359.9; window.ra.step(10); });
    check(await ok(() => window.ra.state.animals.pens[0].basket > 0), 'animals: eggs made overnight');
    await page.evaluate(() => window.ra.hud.update());
    await page.waitForSelector('.panel [data-act=collect]:not([disabled])');
    await page.click('.panel [data-act=collect]');
    check(await ok(() => window.ra.state.animals.stock.egg > 0), 'animals: eggs collected');
    await page.click('.panel .close');
    // ---- production (M10): build a mill, run a batch
    await page.evaluate(() => { window.ra.state.money += 80000; window.ra.state.storage.wheat = 2000; });
    await page.click('.tabbar [data-tab=plants]');
    await page.click('.panel [data-act=ask]');
    await page.click('.panel [data-act=build]');
    check(await ok(() => window.ra.state.production?.plants[0]?.id === 'mill'), 'production: mill built');
    check(await ok(() => !!window.ra.state.production.plants[0].cycle), 'production: batch started');
    await page.evaluate(() => { window.ra.state.clock.minute = 100; for (let i = 0; i < 400; i++) window.ra.step(1); });
    check(await ok(() => (window.ra.state.production.stock.flour ?? 0) > 0), 'production: flour made');
    await shot('plants');
    await page.click('.panel .close');
    // ---- hired hands (M11): hire one, give it the animal rounds and a field to look after
    await page.click('.tabbar [data-tab=crew]');
    await page.click('.panel [data-act=hire]');
    check(await ok(() => window.ra.state.crew?.workers.length === 1), 'crew: hired a hand');
    await page.waitForSelector('.panel [data-act=new]');
    await page.click('.panel [data-act=new]');
    await page.click('.panel [data-act=kind][data-k=animals]');
    check(await ok(() => window.ra.state.crew.workers[0].routines[0]?.kind === 'animals'), 'crew: animal rounds routine');
    await page.waitForSelector('.panel [data-act=new]');
    await page.click('.panel [data-act=new]');
    await page.click('.panel [data-act=kind][data-k=field]');
    await (await page.$$('.panel [data-act=pickfield]')).pop().click();   // not Field 1: the later checks use it
    await page.click('.panel [data-act=pickcrop][data-v=wheat]');
    await page.click('.panel [data-act=save]');
    check(await ok(() => window.ra.state.crew.workers[0].routines.length === 2), 'crew: field routine added');
    await shot('crew');
    await page.click('.panel .close');
    // buy a field from the Land sheet
    await page.evaluate(() => { window.ra.state.money += 50000; });
    await page.click('.tabbar [data-tab=land]');
    await page.click('.panel [data-askf]');
    await page.click('.panel [data-buyf]');
    await page.waitForFunction(() => window.ra.state.fields.filter(f => f.owned).length === 3);
    if (await page.$('.panel')) await page.click('.panel .close');
    await page.click('.card.open .close', { timeout: 2000 }).catch(() => {});
    // ---- goals (§1b): pin a machine from the shop, the pill counts down, tap it for the goals sheet
    check(await page.$eval('.goalpill', e => e.textContent.trim().length > 0), 'goal pill shown');
    await page.evaluate(() => { window.ra.state.money = 1000; });
    await page.click('.tabbar [data-tab=shop]');
    await page.click('.panel [data-tab=harvester]');
    await page.click('.panel [data-pin]');
    check(await page.waitForFunction(() => window.ra.state.goals?.[window.ra.me]?.kind === 'machine', null, { timeout: 5000 }).then(() => true, () => false), 'goal pinned from the shop');
    await page.click('.panel .close');
    await page.evaluate(() => { window.ra.state.tick = Math.max(window.ra.state.tick, 6000); window.ra.hud.update(); }); // past the starter guide
    check(await page.waitForFunction(() => /to go/.test(document.querySelector('.goalpill').textContent), null, { timeout: 5000 }).then(() => true, () => false), 'goal pill: “… to go”');
    await page.click('.goalpill');
    check(await page.waitForSelector('.panel .goalnow', { timeout: 5000 }).then(() => true, () => false), 'goals sheet shows the pinned goal');
    check((await page.$$('.panel [data-pin]')).length >= 3, 'goals sheet suggests next goals');
    await shot('goals');
    await page.click('.panel [data-book]');
    check(await page.waitForSelector('.panel .legend', { timeout: 5000 }).then(() => true, () => false), 'Farm Book opens from the goals sheet');
    check((await page.$$('.panel .bookpage')).length === 8, 'Farm Book has eight pages');
    await page.click('.panel .bookpage:nth-of-type(2)');
    await shot('farmbook');
    await page.click('.panel .close');

    // ---- drive mode: vehicle card → Drive → wheel, pedals, cruise, hide, exit
    const p0 = await rusty();
    await tapWorld(p0.x, p0.y, 1.5);
    await page.waitForSelector('.card.open [data-drive]');
    await page.click('.card [data-drive]');
    await page.waitForFunction(() => document.body.classList.contains('driving'));
    check(await page.$eval('.pedal.gas', e => getComputedStyle(e).display !== 'none'), 'pedals shown');
    // turn the wheel around its centre: the steer input reaches the sim
    const wheel = await (await page.$('.wheel')).boundingBox();
    const cx = wheel.x + wheel.width / 2, cy = wheel.y + wheel.height / 2, R = wheel.width * 0.4;
    await page.mouse.move(cx, cy - R); await page.mouse.down();
    for (let i = 1; i <= 6; i++) { const a = -Math.PI / 2 + i * 0.25; await page.mouse.move(cx + Math.cos(a) * R, cy + Math.sin(a) * R); }
    check(await page.waitForFunction(() => window.ra.state.vehicles.find(v => v.model === 't_rusty').drive?.steer > 0, null, { timeout: 5000 }).then(() => true, () => false), 'wheel steers');
    await page.mouse.up();
    // hold the gas pedal until the throttle reaches the sim, then fast-forward
    const gas = await (await page.$('.pedal.gas')).boundingBox();
    await page.mouse.move(gas.x + gas.width / 2, gas.y + gas.height / 2); await page.mouse.down();
    check(await page.waitForFunction(() => window.ra.state.vehicles.find(v => v.model === 't_rusty').drive?.throttle > 0, null, { timeout: 5000 }).then(() => true, () => false), 'gas pedal');
    await page.evaluate(() => window.ra.step(20));
    await page.mouse.up();
    const p1 = await rusty();
    check(Math.hypot(p1.x - p0.x, p1.y - p0.y) > 0.5, 'tractor drives by hand');
    await shot('driving');
    // keyboard drives too (W)
    await page.keyboard.down('w');
    check(await page.waitForFunction(() => window.ra.state.vehicles.find(v => v.model === 't_rusty').drive?.throttle > 0, null, { timeout: 5000 }).then(() => true, () => false), 'W key');
    await page.keyboard.up('w');
    // cruise: on → the UI keeps sending throttle with no pedal held
    await page.click('.pedals .cruise');
    check(await page.waitForSelector('.pedals .cruise.on', { timeout: 5000 }).then(() => true, () => false), 'cruise button on');
    check(await page.waitForFunction(() => window.ra.state.vehicles.find(v => v.model === 't_rusty').drive?.throttle > 0, null, { timeout: 5000 }).then(() => true, () => false), 'cruise holds the throttle');
    await page.evaluate(() => window.ra.step(20));
    check((await rusty()).speed > 0.8, 'cruise keeps the tractor moving');
    await page.click('.pedals .cruise');
    check(await page.waitForSelector('.pedals .cruise:not(.on)', { timeout: 5000 }).then(() => true, () => false), 'cruise button off');
    // gear lever: in R the gas pedal reverses, the brake pedal only brakes, F puts it back
    await page.click('.gearbox [data-g=R]');
    check(await page.$eval('.gearbox', e => e.dataset.gear === 'R'), 'gear shows R');
    const gas2 = await (await page.$('.pedal.gas')).boundingBox();
    await page.mouse.move(gas2.x + gas2.width / 2, gas2.y + gas2.height / 2); await page.mouse.down();
    check(await page.waitForFunction(() => window.ra.state.vehicles.find(v => v.model === 't_rusty').drive?.throttle < 0, null, { timeout: 5000 }).then(() => true, () => false), 'gas reverses in R');
    await page.mouse.up();
    await shot('gear-reverse');
    // N: the gas only revs (the machine stays put); then back to D
    await page.click('.gearbox [data-g=N]');
    check(await page.waitForFunction(() => window.ra.state.vehicles.find(v => v.model === 't_rusty').drive?.gear === 'N', null, { timeout: 5000 }).then(() => true, () => false), 'neutral reaches the farm');
    await page.click('.gearbox [data-g=D]');
    check(await page.$eval('.gearbox', e => e.dataset.gear === 'D'), 'gear back to D');
    // camera: top-down view keeps following while you zoom, and each view keeps its zoom
    check(await page.evaluate(() => window.ra.world.chase === null && window.ra.world.follow !== null), 'driving starts in the normal top-down view');
    const zoom0 = await page.evaluate(() => window.ra.world.cam.zoom);
    const box = await (await page.$('canvas.world')).boundingBox();
    await page.mouse.move(box.x + box.width * 0.62, box.y + box.height * 0.45); // zoom away from the centre
    await page.mouse.wheel(0, -400);
    const zoom1 = await page.evaluate(() => window.ra.world.cam.zoom);
    check(zoom1 > zoom0, 'wheel zooms the top-down driving view');
    await page.evaluate(() => { const t = window.ra.state.vehicles.find(v => v.model === 't_rusty'); t.drive.throttle = 60; window.ra.step(30); t.drive.throttle = 0; });
    check(await page.waitForFunction(() => { const w = window.ra.world, t = window.ra.state.vehicles.find(v => v.model === 't_rusty'); return w.follow !== null && Math.hypot(w.cam.x - t.pos.x, w.cam.y - t.pos.y) < 3; }, null, { timeout: 8000 }).then(() => true, () => false), 'top-down view still follows after zooming');
    await page.click('.dcam'); await page.click('.dcam'); // chase and back
    check(Math.abs(await page.evaluate(() => window.ra.world.cam.zoom) - zoom1) < 1e-6, 'top-down zoom kept across camera switches');
    await page.click('.dcam');
    check(await page.evaluate(() => window.ra.world.chase !== null), 'back to the chase view');
    // ✥ arrange the controls: drag the wheel, it stays there, the reset puts it back
    await page.click('.dlay');
    const wb0 = await page.locator('.drive .wheel').boundingBox();
    await page.mouse.move(wb0.x + wb0.width / 2, wb0.y + wb0.height / 2); await page.mouse.down();
    await page.mouse.move(wb0.x + wb0.width / 2 + 30, wb0.y + wb0.height / 2 - 40, { steps: 4 }); await page.mouse.up();
    await page.click('[data-dl=done]');
    const wb1 = await page.locator('.drive .wheel').boundingBox();
    check(Math.abs(wb1.x - wb0.x - 30) < 2 && Math.abs(wb1.y - wb0.y + 40) < 2 && (await page.evaluate(() => localStorage.getItem('ra.driveLayout'))).includes('wheel'), 'arrange mode moves the wheel and saves it');
    await page.click('.dlay'); await page.click('[data-dl=all]'); await page.click('[data-dl=done]');
    const wb2 = await page.locator('.drive .wheel').boundingBox();
    check(Math.abs(wb2.x - wb0.x) < 2 && Math.abs(wb2.y - wb0.y) < 2, 'reset all puts the controls back');
    // hide: on a phone it hides the farm HUD, on a laptop the on-screen controls
    const touchUI = await page.evaluate(() => document.body.classList.contains('touch'));
    await page.click('.dhide');
    if (touchUI) check(await page.$eval('.topbar', e => getComputedStyle(e).display === 'none'), 'hide button hides the HUD');
    else check(await page.$eval('.wheel', e => getComputedStyle(e).display === 'none'), 'hide button hides the controls');
    await shot('driving-hidden');
    await page.click('.dhide');
    check(await page.evaluate(() => !document.body.classList.contains('drive-clean') && !document.body.classList.contains('drive-noctl')), 'hide button shows again');
    await page.click('.dexit');
    await page.waitForFunction(() => !document.body.classList.contains('driving'));
    check(await page.waitForFunction(() => !window.ra.state.vehicles.find(v => v.model === 't_rusty').drive, null, { timeout: 5000 }).then(() => true, () => false), 'exit drive mode');

    // ---- settings sheet + milestone banner
    await openMenu();
    await page.click('[data-k=settings]');
    await page.waitForSelector('.settings input[type=range]');
    await page.click('[data-tog=reduceMotion]');
    check(await page.evaluate(() => document.body.classList.contains('reduce-motion')), 'reduce motion toggles');
    await page.click('[data-tog=reduceMotion]');
    // accessibility: text size, joystick side
    await page.click('[data-ts="1.3"]');
    check(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ts').trim() === '1.3' && JSON.parse(localStorage.getItem('ra.settings')).textScale === 1.3), 'text size 130 % applied and saved');
    await page.click('[data-ts="1"]');
    await page.click('[data-tog=stickRight]');
    check(await page.evaluate(() => document.body.classList.contains('stick-right')), 'joystick side toggles');
    await page.click('[data-tog=stickRight]');
    check((await page.$$('[data-lock]')).length === 4, 'steering wheel turn options');
    await page.click('[data-lock="720"]');
    check(await page.evaluate(() => JSON.parse(localStorage.getItem('ra.settings')).steerLock) === 720, 'steering turn 720 saved');
    await shot('settings');
    await page.click('[data-lock="360"]');
    await page.click('[data-k2=back]');
    await page.click('[data-k=close]');
    await page.evaluate(() => window.ra.hud.milestone('first_harvest', 300));
    check(await page.$('.levelup') !== null, 'milestone banner');

    // ---- ☰ Saves & backups (§19.4): status, export, backups list
    await openMenu();
    await page.click('[data-k=saves]');
    await page.waitForSelector('.backup');
    check((await page.textContent('.menu-list')).includes('Saved automatically'), 'saves sheet: autosave status');
    check((await page.$$('.backup')).length >= 1, 'saves sheet: session backup listed');
    await shot('saves');
    if (!touch) {
      const dl = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
      await page.click('[data-s=export]');
      const d = await dl;
      check(!!d && /\.farm$/.test(d.suggestedFilename()), 'export downloads a .farm file');
    }
    await page.click('[data-k2=back]');
    await page.click('[data-k=close]');

    // ---- members, My Farms list, reload restores the career
    // farmers live in the 🌐 sheet now (☰ → Farmers opens it too)
    await openMenu();
    await page.click('[data-k=members]');
    await page.waitForSelector('.panel form.addfarmer');
    await page.fill('.panel form.addfarmer input', 'Vortex');
    await page.click('.panel form.addfarmer button[type=submit]');
    await page.waitForFunction(() => window.ra.state.members.join() === 'vortex');
    // M7: pick my keepsake for the porch
    await page.click('[data-keep=mug]');
    check(await page.waitForFunction(() => window.ra.state.presence.keepsakes[window.ra.me] === 'mug', null, { timeout: 5000 }).then(() => true, () => false), 'keepsake picked (🌐 Farmers sheet)');
    await shot('farmers');
    await page.click('.panel .close');
    // the eye hides the whole HUD (farmers stay), and brings it back
    await page.click('.hudeye');
    check(await page.evaluate(() => document.body.classList.contains('hud-hidden') && getComputedStyle(document.querySelector('.tabbar')).display === 'none' && getComputedStyle(document.querySelector('.presence .avatar')).display !== 'none'), 'eye hides the HUD, farmers stay');
    await shot('hudhidden');
    await page.click('.hudeye');
    check(await page.evaluate(() => !document.body.classList.contains('hud-hidden') && getComputedStyle(document.querySelector('.tabbar')).display !== 'none'), 'eye brings the HUD back');
    // M7: the journal opens and shows my own lines
    await page.click('[data-k=close]').catch(() => {});
    await page.click('.journalbtn');
    check(await page.waitForSelector('.panel .journal', { timeout: 5000 }).then(() => true, () => false), 'farm journal opens');
    await page.click('.panel .close');
    // M7: while I'm away, Vortex leaves a note and a flower for me
    await page.evaluate(async () => {
      const ra = window.ra;
      await ra.command({ type: 'hello', by: 'vortex', now: Date.now() - 3600e3 });
      await ra.command({ type: 'note', by: 'vortex', text: 'Barley next?' });
      await ra.command({ type: 'gift', by: 'vortex', to: ra.me });
      ra.step(2);
    });
    await openMenu();
    await page.click('[data-k=home]');
    await page.waitForSelector('.career');
    check(await page.textContent('.career h3') === 'Sunny Acres', 'career listed');
    check(await page.$('[data-k=import]') !== null, 'My Farms: import button');
    check((await page.textContent('.store-note')).includes('Export a backup now and then'), 'My Farms: storage note');
    await shot('careers');
    // credits: a named star per farmer, then Back
    await page.click('[data-k=credits]');
    check(await page.waitForSelector('.credits .cstar', { timeout: 5000 }).then(() => true, () => false), 'credits roll with farmer stars');
    await page.click('.cclose');
    check(await page.waitForSelector('.credits', { state: 'detached', timeout: 5000 }).then(() => true, () => false), 'credits close');
    // pretend the farm sat closed for 5 hours (§4.4): wind its save time back, then open it
    const day0 = await page.evaluate(() => new Promise((res, rej) => {
      const r = indexedDB.open('rooftop-acres');
      r.onsuccess = () => {
        const st = r.result.transaction('farms', 'readwrite').objectStore('farms');
        const g = st.getAll();
        g.onsuccess = () => { const b = g.result[0]; b.wallClockSavedAt -= 5 * 3600000; st.put(b).onsuccess = () => res(b.state.clock.day); };
      };
      r.onerror = () => rej(r.error);
    }));
    await page.click('[data-play]');
    await page.waitForSelector('canvas.world');
    check(await page.waitForSelector('.away', { timeout: 8000 }).then(() => true, () => false), 'while-you-were-away card');
    check(/vortex/i.test(await page.textContent('.away')), 'welcome card lists a friend\'s news');
    check(await page.evaluate(() => window.ra.state.clock.day) === day0 + 3, 'catch-up: 3 game days passed (capped)');
    if (SHOTS) await page.waitForTimeout(2000);
    await shot('away');
    await page.click('.away [data-k=ok]');
    // friends' news is marked read (and saved) when the card closes, so it isn't shown twice
    check(await page.waitForFunction(() => { const p = window.ra.state.presence; return p.seen[window.ra.me] >= p.seq; }, null, { timeout: 5000 }).then(() => true, () => false), 'news marked read');
    await page.waitForTimeout(500);
    await page.reload();
    await page.waitForSelector('canvas.world');
    check(await page.evaluate(() => window.ra.state.name) === 'Sunny Acres', 'reload restores the career');
    check(await page.evaluate(() => window.ra.state.fields.find(f => f.num === 1).state) === 'PLOUGHED', 'progress saved');
    check(await page.$('.away') === null, 'no welcome card twice');
    await closeDaily();

    // ---- other users
    await openMenu();
    await page.click('[data-k=logout]');
    await page.waitForSelector('input[name=user]');
    await login('Stranger', '1111');
    check(await page.$('.career') === null, 'stranger sees no careers');
    await page.click('[data-k=logout]');
    await login('vortex', '2222');
    check(await page.textContent('.career h3') === 'Sunny Acres', 'member sees the career');
    await page.click('[data-k=logout]');
    await page.fill('input[name=user]', 'yumpri'); await page.fill('input[name=pin]', '0000'); await page.click('button[type=submit]');
    await page.waitForSelector('.err');
    check((await page.textContent('.err')).includes('Wrong PIN'), 'wrong PIN rejected');
  } catch (e) {
    fails.push('crashed: ' + String(e).split('\n')[0] + ' @ ' + ((e.stack || '').match(/smoke\.cjs:\d+/) || [''])[0]);
    fs.mkdirSync(out, { recursive: true });
    await page.screenshot({ path: path.join(out, `${r.name}-crash.png`) }).catch(() => {});
  }
  check(errors.length === 0, 'console errors: ' + errors.join(' | '));
  await ctx.close();
  return { name: r.name, fails, secs: (Date.now() - t0) / 1000 };
}

(async () => {
  const t0 = Date.now();
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const results = await Promise.all(RUNS.map(r => run(browser, r)));
  await browser.close();
  let failed = false;
  for (const r of results) {
    console.log(`${r.fails.length ? '✗' : '✓'} ${r.name} (${r.secs.toFixed(1)} s)${r.fails.map(f => '\n    FAIL ' + f).join('')}`);
    if (r.fails.length) failed = true;
  }
  console.log(`smoke (${TEST ? 'test mode' : 'full render'}${SHOTS ? ', screenshots in ' + out : ''}): ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  process.exit(failed ? 1 : 0);
})();
