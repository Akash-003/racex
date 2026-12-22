// Menu to finish line on one track. Usage: fullrace.mjs <track>
import { chromium } from 'playwright-core';
const t = process.argv[2];
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 640, height: 360 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
await page.goto('http://localhost:4173/?track=coast');
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 60000 });
for (let i = 0; i < 5 && !(await page.evaluate((t) => window.__racex.sim.track.theme === t, t)); i++) { await page.click('#trk-next'); await page.waitForTimeout(150); }
await page.keyboard.press('Enter'); await page.keyboard.down('ArrowUp');
await page.waitForFunction(() => window.__racex.sim.time > 1.5, null, { timeout: 40000 });
await page.evaluate(() => { const { sim } = window.__racex; sim.player.s = sim.track.finishLine - 60; sim.traffic.length = 0; });
await page.waitForFunction(() => window.__racex.sim.player.place > 0, null, { timeout: 40000 });
await page.waitForTimeout(3500);
console.log(t, await page.evaluate(() => { const { sim, mode, view } = window.__racex; return [mode, sim.track.theme, view.world.track === sim.track, document.querySelector('#finish .panel')?.innerText.slice(0, 80)]; }));
await b.close();
