// Wreck and bust poses, the speed blur, and the canyon's rocks. Usage: wreckshot.mjs <case>
import { chromium } from 'playwright-core';
const what = process.argv[2];
const mobile = what === 'speedm';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage(mobile ? { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true } : { viewport: { width: 1000, height: 640 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
page.on('console', (m) => m.type() === 'error' && console.log('ERR', m.text()));
await page.goto('http://localhost:4173/?track=canyon');
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 90000 });
// Stop the game's own loop; frames are drawn by hand below.
await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
await page.waitForTimeout(500);
const shot = async (name) => {
  const url = await page.evaluate(() => { const v = window.__racex.view; v.render(0, 1); return v.renderer.domElement.toDataURL('image/jpeg', 0.9); });
  (await import('node:fs')).writeFileSync(`/tmp/w-${what}-${name}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
};
console.log(what, await page.evaluate((w) => {
  const { sim, view } = window.__racex;
  view.graphics = 'high';
  const p = sim.player;
  const idle = { steer: 0, throttle: 1, brake: 0, nitro: false, punch: false, kick: false };
  sim.copAt = 1e9;
  sim.countdown = 0;
  p.invulnerable = 1e9;
  const ride = (c) => { c.steer = Math.max(-1, Math.min(1, (1.8 - p.x) * 0.4 - p.vx * 0.15)); return c; };
  for (let i = 0; i < 60 * 14; i++) { p.invulnerable = 9; for (const c of sim.traffic) c.s = -9000; sim.step(1 / 60, ride(idle)); }
  view.cameraMode = 'chase';
  const run = (n, c = idle) => { for (let i = 0; i < n; i++) { view.snapshot(); for (const t of sim.traffic) t.s = -9000; sim.step(1 / 60, ride(c)); view.updateCamera(1 / 60); sim.riders.forEach((r, k) => view.updateRider(r, view.riders[k], 1 / 60, Math.abs(r.s - p.s) < 160)); } };
  if (w.startsWith('speed')) { run(60, { ...idle, nitro: true }); return [p.speed * 3.6, view.blurAmount]; }
  p.invulnerable = 0;
  p.damage = w === 'wreck' ? 99 : 0;
  sim.crashRider(p, 'traffic', 20);
  run(w === 'wreck' ? 170 : 35);
  if (w === 'bust') { p.state = 'wrecked'; p.speed = 0; }
  view.cameraMode = 'finish';
  run(260);
  const v = view.riders[p.id];
  return [p.state, p.damage, v.roll, v.rest, v.bike.lean.position.y];
}, what));
await shot('a');
if (!what.startsWith('speed')) { await page.evaluate(() => { window.__racex.view.orbit += 2.2; for (let i = 0; i < 200; i++) window.__racex.view.updateCamera(1 / 60); window.__racex.view.orbit -= 1.5; }); await shot('b'); }
await browser.close();
