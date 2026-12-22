// Plays the way a person clicks around: every difficulty on every track, then a Hard race, in the game's own loop.
// Also checks auto graphics: a slow device steps down without blanking, a capped one keeps full quality.
import { chromium } from 'playwright-core';
const [start = 'alpine', race = 'coast'] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 420, height: 236 } }); let errs = 0;
page.on('pageerror', (e) => { if (errs++ < 3) console.log('PAGEERR', e.message); });
await page.addInitScript(() => localStorage.setItem('racex-diff', 'easy'));
await page.goto(`${process.env.BASE ?? 'http://localhost:4173'}/?track=${start}`);
const G = (f, a) => page.evaluate(f, a);
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 80000 });
for (let t = 0; t < 5; t++) {
  for (const d of ['hard', 'easy', 'normal', 'hard']) { await G((d) => document.querySelector(`#diff button[data-diff=${d}]`).click(), d); await G(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); }
  if (await G((r) => window.__racex.sim.track.theme === r, race) && t > 0) break;
  await G(() => document.querySelector('#trk-next').click());
}
await page.keyboard.press('Enter'); await page.keyboard.down('ArrowUp');
await page.waitForFunction(() => window.__racex.sim.time > 6, null, { timeout: 45000 });
console.log(await G(() => { const { sim, view, mode } = window.__racex; return { mode, track: sim.track.theme, cars: sim.traffic.length, models: view.cars.length, time: +sim.time.toFixed(1), kmh: Math.round(sim.player.speed * 3.6) }; }));
console.log(await G(() => {
  window.requestAnimationFrame = () => 0; const v = window.__racex.view; document.hasFocus = () => true; const out = {};
  const c = v.renderer.domElement;
  const run = (ms, n) => { const seen = []; for (let i = 0; i < n; i++) { v.adaptResolution(ms(v) / 1000); const now = `${v.pixelRatio.toFixed(2)}${v.effects ? '' : ' no effects'}`; if (seen.at(-1) !== now) seen.push(now); } return seen.join(' > '); };
  v.setGraphics('auto'); out.fast = run(() => 16.7, 2000);
  v.setGraphics('auto'); out.slowGpu = run((v) => 12 + 45 * v.pixelRatio ** 2, 3000);
  v.setGraphics('auto'); out.cappedAt30 = run(() => 33.4, 3000);
  v.setGraphics('high'); return out;
}));
console.log('errors', errs); await b.close();
