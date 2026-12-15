// Browser co-op check (M8): two tabs of one browser talk over BroadcastChannel (?local),
// so this runs offline. The host opens the farm, a friend joins by code, both act, the
// two copies must be identical at the same tick, then the host closes and the friend is told.
//
// Usage: npm run e2e (after smoke.cjs) · URL=http://localhost:4173/ node tests/e2e/coop.cjs [outDir]
const { chromium } = require('playwright');
const fs = require('fs');

const BASE = process.env.URL || 'http://localhost:4173/';
const SHOTS = process.env.SHOTS === '1';
const out = process.argv[2] || 'test-results';
if (SHOTS) fs.mkdirSync(out, { recursive: true });

(async () => {
  const t0 = Date.now();
  const fails = [];
  const check = (ok, msg) => { if (!ok) fails.push(msg); };
  // a fake microphone (a beeping tone) for the walkie-talkie
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, permissions: ['microphone'] });
  const errs = [];
  const A = await ctx.newPage(), B = await ctx.newPage();
  for (const [n, p] of [['host', A], ['guest', B]]) {
    p.setDefaultTimeout(15000);
    p.on('pageerror', e => errs.push(`${n}: ${e}`));
    p.on('console', m => { if (m.type() === 'error') errs.push(`${n}: ${m.text()}`); });
  }
  const url = BASE + '?local&test';
  const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${out}/coop-${name}.png` }); };
  const login = async (p, u, pin) => { await p.goto(url); await p.fill('input[name=user]', u); await p.fill('input[name=pin]', pin); await p.click('button[type=submit]'); await p.waitForSelector('.careers'); };
  const closeAll = async p => { for (const c of await p.$$('.panel .close')) await c.click().catch(() => {}); };
  try {
    await login(A, 'Yumpri', '1234');
    await A.click('[data-k=new]'); await A.fill('input[name=name]', 'Sunny Acres'); await A.click('button[type=submit]');
    await A.waitForSelector('canvas.world'); await A.waitForTimeout(1800);
    await closeAll(A);
    await A.evaluate(async () => { await window.ra.command({ type: 'addMember', by: window.ra.me, user: 'vortex' }); });
    await A.click('.netpill'); await A.click('[data-open]');
    await A.waitForSelector('.netcode b');
    const code = await A.$$eval('.netcode b', bs => bs.map(x => x.textContent).join(''));
    check(/^[A-Z2-9]{5}$/.test(code), `farm code looks wrong: ${code}`);
    await shot(A, 'code');
    await closeAll(A);

    // the friend's tab shares localStorage: don't auto-resume the host's career there
    await B.addInitScript(k => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); localStorage.removeItem(k); } }, 'ra.session');
    await login(B, 'vortex', '2222');
    await B.click('[data-k=join]'); await B.fill('input[name=code]', code.toLowerCase()); await B.click('button[type=submit]');
    await B.waitForSelector('canvas.world', { timeout: 20000 });
    await B.waitForTimeout(1500);
    await closeAll(B); await closeAll(A);
    const online = await A.evaluate(() => window.ra.state.online);
    check(JSON.stringify(online) === '["yumpri","vortex"]', `online after join: ${JSON.stringify(online)}`);
    check(await B.evaluate(() => window.ra.net?.role) === 'guest', 'friend is not a guest');

    // the friend drives, the host leaves a note
    const r = await B.evaluate(async () => { const ra = window.ra, t = ra.state.vehicles.find(v => v.model === 't_rusty'); return ra.command({ type: 'enterDrive', by: ra.me, vehicle: t.id }); });
    check(r == null, `guest enterDrive refused: ${r}`);
    await A.evaluate(async () => { await window.ra.command({ type: 'note', by: window.ra.me, text: 'Welcome, vortex!' }); });
    await A.waitForTimeout(1200);
    const view = p => p.evaluate(() => { const s = window.ra.state; return { drive: s.vehicles.find(v => v.model === 't_rusty').drive?.by, notes: s.presence.notes.length }; });
    const [va, vb] = [await view(A), await view(B)];
    check(va.drive === 'vortex' && vb.drive === 'vortex', `driver: host ${va.drive}, guest ${vb.drive}`);
    check(va.notes === 1 && vb.notes === 1, `notes: host ${va.notes}, guest ${vb.notes}`);

    // chat: the friend types a line in the chat sheet; the host gets a badge, and opening the chat shows it
    await B.click('.chatbtn'); await B.waitForSelector('.chat-sheet input[name=chat]');
    await B.fill('.chat-sheet input[name=chat]', 'Hi from the tractor 🚜'); await B.press('.chat-sheet input[name=chat]', 'Enter');
    await A.waitForFunction(() => document.querySelector('.chatbadge')?.textContent === '1', null, { timeout: 8000 }).catch(() => {});
    const badge = await A.evaluate(() => document.querySelector('.chatbadge')?.textContent);
    await A.click('.chatbtn'); await A.waitForSelector('.chat-sheet .chatlist');
    const said = await A.evaluate(() => document.querySelector('.chat-sheet .chatlist')?.textContent ?? '');
    check(badge === '1' && said.includes('vortex') && said.includes('Hi from the tractor'), `chat: host badge ${badge}, host sees "${said.slice(0, 80)}"`);
    await shot(A, 'chat'); await shot(B, 'chat-guest');
    await A.click('.chat-sheet .close'); await B.click('.chat-sheet .close');

    // walkie-talkie: the host holds 📻 and talks; the friend's tab shows who's talking and receives the sound
    await A.waitForFunction(() => window.ra.walkie.voice.peers.length === 1, null, { timeout: 10000 }).catch(() => {});
    const box = await A.locator('.pttbtn').boundingBox();
    await A.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await A.mouse.down();
    await B.waitForFunction(() => document.querySelector('.talkpill.open')?.textContent.includes('yumpri'), null, { timeout: 8000 }).catch(() => {});
    const pill = await B.evaluate(() => document.querySelector('.talkpill')?.textContent);
    await A.waitForTimeout(2500);
    await shot(A, 'walkie-talk'); await shot(B, 'walkie-hear');
    const heard = await B.evaluate(async () => (await window.ra.walkie.voice.stats()).yumpri ?? null);
    // walkie-talkie quality: the radio filter is on the host's mic, and it's a low-rate stream in long packets
    const shaped = await A.evaluate(() => !!window.ra.walkie.voice.out);
    check(shaped, 'walkie-talkie: the radio filter is not on the mic');
    check(heard && heard.bytes < 3500 && heard.packets < 70, `walkie-talkie sends too much: ${JSON.stringify(heard)} in 2.5 s`);
    await A.mouse.up();
    await B.waitForFunction(() => !document.querySelector('.talkpill.open'), null, { timeout: 5000 }).catch(() => {});
    const after = await B.evaluate(() => document.querySelector('.talkpill.open')?.textContent ?? '');
    // let go: nothing more goes out (the mic is off the line)
    const bytesAt = async () => (await B.evaluate(async () => (await window.ra.walkie.voice.stats()).yumpri?.bytes ?? 0));
    await B.waitForTimeout(800);
    const q1 = await bytesAt(); await B.waitForTimeout(2000); const q2 = await bytesAt();
    check(q2 - q1 < 300, `walkie-talkie still sending after let go: ${q2 - q1} bytes in 2 s`);
    const quiet0 = q2 - q1;
    if (SHOTS) console.log('walkie-talkie heard', JSON.stringify(heard), 'pill', pill, 'after let go', quiet0, 'bytes in 2 s');
    check(pill?.includes('yumpri') && heard && heard.energy > 0 && after === '', `walkie-talkie: friend sees "${pill}", heard ${JSON.stringify(heard)}, after let go "${after}" (bytes ${quiet0})`);

    // the friend drives off: their tractor runs on their own tab and the host sees it move
    const p0 = await A.evaluate(() => { const t = window.ra.state.vehicles.find(v => v.model === 't_rusty'); return { ...t.pos }; });
    await B.evaluate(async () => { const ra = window.ra, t = ra.state.vehicles.find(v => v.model === 't_rusty'); await ra.command({ type: 'drive', by: ra.me, vehicle: t.id, steer: 0, throttle: 100 }); });
    await B.waitForTimeout(1500);
    await B.evaluate(async () => { const ra = window.ra, t = ra.state.vehicles.find(v => v.model === 't_rusty'); await ra.command({ type: 'drive', by: ra.me, vehicle: t.id, steer: 0, throttle: 0 }); });
    await B.waitForTimeout(1200);
    const moved = await A.evaluate(p => { const t = window.ra.state.vehicles.find(v => v.model === 't_rusty'); return { d: Math.hypot(t.pos.x - p.x, t.pos.y - p.y), remote: !!t.drive?.remote }; }, p0);
    check(moved.d > 2 && moved.remote, `friend's driving on the host: moved ${moved.d.toFixed(1)} m, remote ${moved.remote}`);

    // the welcome tractor: two farmers online, so a second Old Rusty rolled in on both copies
    const tc = p => p.evaluate(() => window.ra.state.vehicles.filter(v => v.kind === 'tractor').length);
    check((await tc(A)) === 2 && (await tc(B)) === 2, `welcome tractor: host ${await tc(A)}, friend ${await tc(B)}`);
    // the host hops in beside the friend (ride along) and works the tool; the friend's tab sees it
    const rr = await A.evaluate(async () => { const ra = window.ra, t = ra.state.vehicles.find(v => v.model === 't_rusty'); await ra.enterRide(t.id); return { id: t.id, active: ra.ride.active }; });
    await A.waitForTimeout(900);
    const rv = await B.evaluate(id => window.ra.state.vehicles.find(v => v.id === id).rider, rr.id);
    check(rr.active && rv === 'yumpri', `ride along: host sees active ${rr.active}, friend's copy has rider ${rv}`);
    await A.evaluate(async () => { await window.ra.exitRide(); });
    await A.waitForTimeout(900);
    check(await B.evaluate(id => window.ra.state.vehicles.find(v => v.id === id).rider, rr.id) === undefined, 'ride along: rider cleared after hopping out');

    // both copies equal at the same tick
    const a = await A.evaluate(() => ({ t: window.ra.state.tick, j: JSON.stringify(window.ra.state) }));
    let same = 'not reached';
    for (let i = 0; i < 60; i++) {
      const bj = await B.evaluate(t => window.ra.state.tick === t ? JSON.stringify(window.ra.state) : null, a.t);
      if (bj) { same = bj === a.j ? 'identical' : 'different'; break; }
      await B.waitForTimeout(20);
    }
    check(same === 'identical', `copies at tick ${a.t}: ${same}`);
    await shot(A, 'host'); await shot(B, 'guest');

    // team sheet opens
    await A.click('.teambtn'); await A.waitForSelector('.panel h2');
    await shot(A, 'team');
    await closeAll(A);

    // the host leaves: the farm stays up — the friend's tab runs it now, same code
    await A.click('.netpill'); await A.click('[data-close]');
    await A.waitForSelector('.careers', { timeout: 15000 });
    const took = await B.waitForFunction(() => window.ra.net?.role === 'host', null, { timeout: 8000 }).then(() => true, () => false);
    check(took, 'friend did not take the farm over when the host left');
    const t1 = await B.evaluate(() => window.ra.state.tick);
    await B.waitForTimeout(800);
    check(await B.evaluate(t => window.ra.state.tick > t, t1), 'the farm stopped after the host left');
    check(await B.evaluate(() => window.ra.state.vehicles.find(v => v.model === 't_rusty').drive?.by) === 'vortex', 'friend lost their cab in the hand-over');
    await shot(B, 'takeover');

    // the farmer comes back: opening the farm joins it where it runs now
    // (two tabs share one browser's login: log back in as the host first)
    await A.click('[data-k=logout]');
    await A.fill('input[name=user]', 'Yumpri'); await A.fill('input[name=pin]', '1234'); await A.click('button[type=submit]');
    await A.waitForSelector('[data-play]');
    await A.click('[data-play]');
    const back = await A.waitForFunction(() => window.ra?.net?.role === 'guest', null, { timeout: 20000 }).then(() => true, () => false);
    if (!back) console.log('DEBUG A:', JSON.stringify(await A.evaluate(() => document.body.innerText.slice(0, 300))), '| net', await A.evaluate(() => window.ra?.net?.role), '| B:', await B.evaluate(() => [...document.querySelectorAll('.away, .sheet h2')].map(e => e.textContent).join(' / ')), await B.evaluate(() => window.ra.net?.users));
    check(back, 'returning farmer did not join the running farm');
    if (back) {
      await A.waitForTimeout(1500);
      const on = await B.evaluate(() => window.ra.state.online);
      check(JSON.stringify(on) === '["vortex","yumpri"]', `online after coming back: ${JSON.stringify(on)}`);
      const code2 = await A.evaluate(() => window.ra.state.netCode);
      check(code2 === code, `farm code changed: ${code2} vs ${code}`);
    }
    await shot(A, 'rejoined');
  } catch (e) { fails.push(String(e).split('\n')[0]); }
  check(errs.length === 0, `console errors: ${errs.slice(0, 3).join(' | ')}`);
  await browser.close();
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if (fails.length) { console.log(`✗ co-op (two tabs) ${secs} s\n  - ${fails.join('\n  - ')}`); process.exit(1); }
  console.log(`✓ co-op (two tabs): join, drive (on the friend's tab), note, chat, walkie-talkie, identical copies, team sheet, host leaves → friend runs the farm → host rejoins · ${secs} s`);
})();
