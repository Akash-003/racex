// Are the opening pictures' fades smooth? Per fade: frames drawn, longest gap, biggest opacity jump.
import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 640, height: 360 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
await page.addInitScript(() => {
  const log = (window.__fades = []); let last = performance.now();
  const f = (now) => {
    const k = document.querySelector('#keyart'); const img = k?.lastElementChild;
    if (img) {
      const id = img.src.match(/ui\/(\w+)/)[1]; const o = +getComputedStyle(img).opacity;
      let e = log.at(-1);
      if (e?.id !== id) log.push((e = { id, at: Math.round(now), frames: 0, gap: 0, jump: 0, o: 0, under: k.children.length - 1 }));
      if (e.o < 1) { e.frames++; e.gap = Math.max(e.gap, Math.round(now - last)); e.jump = Math.max(e.jump, +(o - e.o).toFixed(2)); e.o = o; }
      e.name = document.getElementById('load-track').textContent;
    }
    last = now; requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
});
await page.goto('http://localhost:4173/?track=forest');
await page.waitForFunction(() => window.__fades.length === 2 && window.__fades[1].o > 0.45, null, { timeout: 40000, polling: 'raf' });
await page.screenshot({ path: '/tmp/fade-mid.png' });
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 60000 });
console.table(await page.evaluate(() => window.__fades)); console.log('menu at', await page.evaluate(() => Math.round(performance.now())));
await b.close();
