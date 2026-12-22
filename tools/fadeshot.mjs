// The opening pictures: which track's art and name show over time, and one shot mid-fade.
import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 640, height: 360 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
await page.goto('http://localhost:4173/?track=forest');
const log = await page.evaluate(() => new Promise((done) => {
  const out = []; const t0 = performance.now(); let last = '';
  const id = setInterval(() => {
    const v = ['keyart', 'keyart-next'].map((i) => { const e = document.getElementById(i); return `${e.style.backgroundImage.match(/ui\/(\w+)/)?.[1]}:${(+getComputedStyle(e).opacity).toFixed(1)}`; }).join(' ') + ' | ' + document.getElementById('load-track').textContent;
    if (v !== last) out.push(`${Math.round(performance.now() - t0)} ${v}`); last = v;
    if (window.__racex?.mode === 'menu') { clearInterval(id); done(out); }
  }, 50);
}));
console.log(log.join('\n'));
await b.close();
