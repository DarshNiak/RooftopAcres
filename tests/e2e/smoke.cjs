// Browser smoke test (built game): login → new career → farm → members →
// home → careers list → second user can't see it until added → logout.
// Also screenshots phone portrait / landscape / desktop.
// Usage: npm run build && (npx vite preview --port 4173 &) && node tests/e2e/smoke.cjs [outDir]
const { chromium, devices } = require('playwright');
const path = require('path');
const URL = process.env.URL || 'http://localhost:4173/';
const out = process.argv[2] || 'test-results';

async function login(page, user, pin) {
  await page.fill('input[name=user]', user);
  await page.fill('input[name=pin]', pin);
  await page.click('button[type=submit]');
  await page.waitForSelector('.careers');
}
async function openMenu(page) { await page.click('.topbar .icon-btn'); await page.waitForSelector('.sheet'); }

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const runs = [
    { name: 'phone-portrait', ctx: { ...devices['iPhone 13'] } },
    { name: 'phone-landscape', ctx: { ...devices['iPhone 13 landscape'] } },
    { name: 'desktop', ctx: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 } },
  ];
  let failed = false;
  const check = (ok, msg) => { if (!ok) { failed = true; console.log('  FAIL', msg); } };
  for (const r of runs) {
    const ctx = await browser.newContext(r.ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(URL);
    await page.waitForTimeout(1500); // splash
    await page.waitForSelector('input[name=user]');
    await page.screenshot({ path: path.join(out, `${r.name}-login.png`) });

    // owner signs up and starts a career
    await login(page, 'Yumpri', '1234');
    await page.click('[data-k=new]');
    await page.fill('input[name=name]', 'Sunny Acres');
    await page.click('button[type=submit]');
    await page.waitForSelector('canvas.world');
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(out, `${r.name}.png`) });

    // tap Field 1
    const pt = await page.evaluate(() => { const w = window.ra.world; w.cam.x = 404; w.cam.y = 776; w.dirty = true; return w.cam.toScreen(404, 776); });
    await page.waitForTimeout(200);
    if (r.ctx.hasTouch) await page.touchscreen.tap(pt[0], pt[1]); else await page.mouse.click(pt[0], pt[1]);
    await page.waitForTimeout(400);
    check(await page.evaluate(() => document.querySelector('.card.open h2')?.textContent) === 'Field 1', 'field card');
    await page.screenshot({ path: path.join(out, `${r.name}-card.png`) });

    // M2: plough F1 by tap → confirm sheet → Go → tractor drives, paints, finishes
    await page.click('.card [data-op=plough]');
    await page.waitForSelector('.card [data-go]');
    check((await page.textContent('.card .plan')).includes('Old Rusty'), 'confirm sheet machines');
    await page.screenshot({ path: path.join(out, `${r.name}-confirm.png`) });
    await page.click('.card [data-go]');
    await page.waitForTimeout(600);
    check(await page.evaluate(() => window.ra.state.jobs.length) === 1, 'job started');
    check(await page.$('.jobchip') !== null, 'job chip shown');
    await page.evaluate(() => { const s = window.ra.state; for (let i = 0; i < 4000 && s.jobs[0]?.phase !== 'work'; i++) window.ra.step(); window.ra.step(600); });
    await page.waitForTimeout(900);
    check(await page.evaluate(() => window.ra.world.fx.ps.length) > 5, 'plough particles (dust/gulls)');
    await page.screenshot({ path: path.join(out, `${r.name}-ploughing.png`) });
    await page.evaluate(() => { for (let i = 0; i < 6000 && window.ra.state.jobs.length; i++) window.ra.step(); });
    await page.waitForTimeout(400);
    check(await page.evaluate(() => window.ra.world.fx.floaters.length) > 0, 'field-done floater');
    check(await page.evaluate(() => window.ra.state.fields.find(f => f.num === 1).state) === 'PLOUGHED', 'F1 ploughed');
    await page.screenshot({ path: path.join(out, `${r.name}-ploughed.png`) });
    // sow wheat the same way
    await page.evaluate(() => { const w = window.ra.world; w.follow = null; w.cam.x = 404; w.cam.y = 776; w.dirty = true; });
    await page.waitForTimeout(200);
    if (r.ctx.hasTouch) await page.touchscreen.tap(pt[0], pt[1]); else await page.mouse.click(pt[0], pt[1]);
    await page.waitForSelector('.card.open [data-op=sow]');
    await page.click('.card [data-op=sow]');
    await page.click('.card [data-crop=barley]');
    await page.click('.card [data-go]');
    await page.waitForTimeout(300);
    await page.evaluate(() => { for (let i = 0; i < 8000 && window.ra.state.jobs.length; i++) window.ra.step(); });
    await page.waitForTimeout(200);
    const f1 = await page.evaluate(() => window.ra.state.fields.find(f => f.num === 1));
    check(f1.state === 'SOWN' && f1.crop === 'barley' && f1.sownBy === 'yumpri', 'F1 sown with barley');
    await page.evaluate(() => { const w = window.ra.world; w.cam.x = 404; w.cam.y = 776; w.dirty = true; });
    await page.waitForTimeout(200);
    if (r.ctx.hasTouch) await page.touchscreen.tap(pt[0], pt[1]); else await page.mouse.click(pt[0], pt[1]);
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(out, `${r.name}-sown.png`) });
    await page.click('.card .close');

    // M3: F2's starter wheat ripens → hire Bill → grain into the silo → sell on the Market tab
    await page.evaluate(() => { for (let i = 0; i < 5000 && window.ra.state.fields[1].state !== 'READY'; i++) window.ra.step(); });
    const pt2 = await page.evaluate(() => { const w = window.ra.world; w.follow = null; w.cam.x = 332; w.cam.y = 776; w.dirty = true; return w.cam.toScreen(332, 776); });
    await page.waitForTimeout(200);
    if (r.ctx.hasTouch) await page.touchscreen.tap(pt2[0], pt2[1]); else await page.mouse.click(pt2[0], pt2[1]);
    await page.waitForSelector('.card.open [data-hire]');
    await page.screenshot({ path: path.join(out, `${r.name}-ready.png`) });
    await page.click('.card [data-hire]');
    await page.waitForSelector('.card [data-go]');
    check((await page.textContent('.card .plan')).includes('Bill'), 'contractor confirm');
    await page.click('.card [data-go]');
    await page.waitForTimeout(300);
    await page.evaluate(() => { const s = window.ra.state; for (let i = 0; i < 4000 && !(s.jobs[0]?.phase === 'work' && s.jobs[0].covered > s.jobs[0].total * 0.4); i++) window.ra.step(); });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(out, `${r.name}-harvesting.png`) });
    await page.evaluate(() => { const s = window.ra.state; for (let i = 0; i < 6000 && s.jobs[0]?.phase !== 'unload'; i++) window.ra.step(); window.ra.step(10); });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(out, `${r.name}-unloading.png`) });
    await page.evaluate(() => { for (let i = 0; i < 6000 && window.ra.state.jobs.length; i++) window.ra.step(); });
    const wheat = await page.evaluate(() => window.ra.state.storage.wheat || 0);
    check(wheat > 1000, 'wheat in the silo');
    // market
    const money0 = await page.evaluate(() => window.ra.state.money);
    await page.evaluate(() => window.ra.hud.openMarket());
    await page.waitForSelector('.market .good');
    await page.screenshot({ path: path.join(out, `${r.name}-market.png`) });
    await page.click('.market [data-good=wheat]');
    await page.waitForSelector('.market [data-sell]');
    await page.screenshot({ path: path.join(out, `${r.name}-market-wheat.png`) });
    await page.click('.market [data-sell]');
    await page.waitForTimeout(300);
    check(await page.evaluate(() => window.ra.state.trucks.length) === 1, 'freight truck');
    await page.click('.market .close');
    await page.evaluate(() => { for (let i = 0; i < 1000 && window.ra.state.trucks.length; i++) window.ra.step(); });
    await page.waitForTimeout(250);
    check(await page.$('.flycoin') !== null, 'coins fly to wallet');
    await page.screenshot({ path: path.join(out, `${r.name}-sold.png`) });
    const gain = await page.evaluate(m => window.ra.state.money - m, money0);
    check(gain > 1500, 'coins from the sale ' + gain);
    // night look
    await page.evaluate(() => { const w = window.ra.world; window.ra.state.clock.minute = 22 * 60; w.cam.x = 520; w.cam.y = 720; w.dirty = true; });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(out, `${r.name}-night.png`) });

    // sound & settings sheet
    await openMenu(page);
    await page.click('[data-k=settings]');
    await page.waitForSelector('.settings input[type=range]');
    await page.screenshot({ path: path.join(out, `${r.name}-settings.png`) });
    await page.click('[data-tog=reduceMotion]');
    check(await page.evaluate(() => document.body.classList.contains('reduce-motion')), 'reduce motion toggles');
    await page.click('[data-tog=reduceMotion]');
    await page.click('[data-k2=back]');
    await page.click('[data-k=close]');
    // level-up burst
    await page.evaluate(() => window.ra.hud.levelUp(3));
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(out, `${r.name}-levelup.png`) });
    await page.waitForTimeout(2400);

    // add a member
    await openMenu(page);
    await page.click('[data-k=members]');
    await page.fill('.sheet input', 'Vortex');
    await page.click('.sheet button[type=submit]');
    await page.waitForTimeout(400);
    check((await page.evaluate(() => window.ra.state.members)).join() === 'vortex', 'member added');
    await page.screenshot({ path: path.join(out, `${r.name}-members.png`) });

    // home → careers list shows the farm; reload re-opens the menu (no last farm)
    await page.click('[data-k2=back]');
    await page.click('[data-k=home]');
    await page.waitForSelector('.career');
    check((await page.textContent('.career h3')) === 'Sunny Acres', 'career listed');
    await page.screenshot({ path: path.join(out, `${r.name}-careers.png`) });

    // play again, then reload: logged in + last career → straight into the farm
    await page.click('[data-play]');
    await page.waitForSelector('canvas.world');
    await page.reload();
    await page.waitForSelector('canvas.world', { timeout: 5000 });
    check(await page.evaluate(() => window.ra.state.name) === 'Sunny Acres', 'auto-open last career');

    // log out → login screen; a stranger sees no careers; Vortex sees it
    await openMenu(page);
    await page.click('[data-k=logout]');
    await page.waitForSelector('input[name=user]');
    await login(page, 'Stranger', '1111');
    check(await page.$('.career') === null, 'stranger sees nothing');
    await page.click('[data-k=logout]');
    await login(page, 'vortex', '2222');
    check((await page.textContent('.career h3')) === 'Sunny Acres', 'member sees career');
    await page.click('[data-k=logout]');
    // wrong PIN for the owner
    await page.fill('input[name=user]', 'yumpri'); await page.fill('input[name=pin]', '0000'); await page.click('button[type=submit]');
    await page.waitForTimeout(300);
    check((await page.textContent('.err')).includes('Wrong PIN'), 'wrong pin rejected');

    console.log(r.name, 'errors:', errors.length ? errors : 'none');
    if (errors.length) failed = true;
    await ctx.close();
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
