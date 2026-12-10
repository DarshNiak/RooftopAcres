// M0 browser smoke test: boots the built game in phone portrait, phone landscape
// and desktop, checks for console errors, taps a field, and saves screenshots.
// Usage: npm run build && npx vite preview --port 4173 & node tests/e2e/smoke.cjs [outDir]
const { chromium, devices } = require('playwright');
const path = require('path');
const URL = process.env.URL || 'http://localhost:4173/';
const out = process.argv[2] || 'test-results';

(async () => {
  const browser = await chromium.launch();
  const runs = [
    { name: 'phone-portrait', ctx: { ...devices['iPhone 13'] } },
    { name: 'phone-landscape', ctx: { ...devices['iPhone 13 landscape'] } },
    { name: 'desktop', ctx: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 } },
  ];
  let failed = false;
  for (const r of runs) {
    const ctx = await browser.newContext(r.ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(URL);
    await page.waitForTimeout(1600); // splash
    await page.screenshot({ path: path.join(out, `${r.name}.png`) });
    // tap the centre of Field 1
    const pt = await page.evaluate(() => { const w = window.ra.world; w.cam.x = 404; w.cam.y = 776; w.dirty = true; return w.cam.toScreen(404, 776); });
    await page.waitForTimeout(200);
    if (r.ctx.hasTouch) await page.touchscreen.tap(pt[0], pt[1]); else await page.mouse.click(pt[0], pt[1]);
    await page.waitForTimeout(400);
    const cardOpen = await page.evaluate(() => document.querySelector('.card.open h2')?.textContent);
    await page.screenshot({ path: path.join(out, `${r.name}-card.png`) });
    // zoomed-out valley view
    await page.evaluate(() => { const w = window.ra.world; w.cam.x = 512; w.cam.y = 512; w.cam.zoom = 0.3; w.dirty = true; });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(out, `${r.name}-valley.png`) });
    console.log(r.name, 'card:', cardOpen, 'errors:', errors.length ? errors : 'none');
    if (cardOpen !== 'Field 1' || errors.length) failed = true;
    await ctx.close();
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
