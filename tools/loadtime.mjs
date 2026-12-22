// How long the loading screen stays up at start and on a first track change, and that the bar only moves forward.
import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 640, height: 360 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
await page.addInitScript(() => {
  window.log = []; let up = null;
  setInterval(() => { const l = document.querySelector('#loading'); if (!l) return; const on = !l.classList.contains('gone');
    const pct = +document.querySelector('#loadpct').textContent;
    if (on && !up) up = { t: performance.now(), pct: [] };
    if (on) up.pct.push(pct);
    if (!on && up) { window.log.push({ ms: Math.round(performance.now() - up.t), last: up.pct.at(-1), steps: new Set(up.pct).size, forward: up.pct.every((p, i, a) => !i || p >= a[i - 1]) }); up = null; } }, 30);
});
await page.goto('http://localhost:4173/?track=coast');
const menu = () => page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 40000 });
await menu(); await page.waitForTimeout(300); await page.click('#trk-next'); await page.waitForTimeout(200); await menu(); await page.waitForTimeout(200);
console.log(await page.evaluate(() => window.log));
await b.close();
