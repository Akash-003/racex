// Every screen of the interface. Usage: uishot.mjs desktop|mobile
import { chromium } from 'playwright-core';
const mobile = process.argv[2] === 'mobile';
const out = `/tmp/ui-${mobile ? 'm' : 'd'}`;
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await b.newContext(mobile ? { viewport: { width: 844, height: 390 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 810 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
await page.addInitScript(() => { localStorage.setItem('racex-cash', '6400'); localStorage.setItem('racex-gfx', 'low'); });
// Hold one model back so the loading screen can be photographed.
let release; const held = new Promise((r) => (release = r));
await page.route('**/rider-buffer.txt', async (r) => { await held; await r.continue(); });
await page.goto('http://localhost:4173/?track=canyon');
await page.waitForTimeout(3500);
await page.screenshot({ path: `${out}-0load.png` });
release();
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 60000 });
await page.evaluate(() => { window.__raf = window.requestAnimationFrame; window.requestAnimationFrame = (f) => ((window.__next = f), 0); });
await page.waitForTimeout(1300);
const click = (s) => page.evaluate((q) => document.querySelector(q).click(), s);
const shot = async (n) => { await page.evaluate(() => window.__racex.view.render(0.016)); await page.screenshot({ path: `${out}-${n}.png` }); };
const over = (sel) => page.evaluate((q) => { const p = document.querySelector(q); return `${q} ${p.scrollHeight}/${p.clientHeight}`; }, sel);
await shot('1menu');
await click('#shop-btn'); await click('.buy'); await shot('2shop'); console.log(await over('#shop .panel'));
await click('#shop-done'); await click('#settings-btn'); await shot('3set'); console.log(await over('#settings .panel'));
await click('#settings-done');
await click('#start-btn');
await page.waitForFunction(() => window.__racex.mode === 'racing', null, { timeout: 20000 });
await page.evaluate(() => {
  const { sim } = window.__racex; const p = sim.player;
  sim.countdown = 0; sim.copAt = 1e9; p.weapon = 'club';
  for (let i = 0; i < 700; i++) { p.invulnerable = 9; for (const t of sim.traffic) if (Math.abs(t.s - p.s) < 60) t.s = -9000; sim.step(1 / 60, { steer: Math.max(-1, Math.min(1, (1.8 - p.x) * 0.4 - p.vx * 0.15)), throttle: 1, brake: 0, nitro: false, punch: false, kick: false }); }
  sim.riders[2].s = p.s + 14; sim.riders[2].x = -1.5; p.damage = 30; p.stamina = 70;
  for (let i = 0; i < 40; i++) window.__racex.view.updateCamera(1 / 60);
  sim.events.length = 0; sim.events.push({ type: 'weapon', rider: p.id, weapon: 'club' });
  window.__next(performance.now());
});
await page.waitForTimeout(500);
await shot('4race');
await click('#pause-btn'); await shot('5pause');
await click('#resume-btn');
await page.evaluate(() => { const { sim } = window.__racex; const p = sim.player; p.s = sim.track.finishLine - 3; p.speed = 60; for (let i = 0; i < 60 && window.__racex.mode !== 'finished'; i++) window.__next(performance.now() + 100 * (i + 1)); });
console.log(await page.evaluate(() => window.__racex.mode));
await shot('6result'); console.log(await over('#finish .panel'));
await b.close();
