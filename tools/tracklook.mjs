// Pictures along a track, from the chase camera's height and from above. Usage: tracklook.mjs <track> [s,s,s] [mobile]
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
const [track, list = '300,1500,2800', dev = ''] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 960, height: 540 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.stack));
page.on('console', (m) => /THREE|shader|ERROR/i.test(m.text()) && console.log('LOG', m.text().slice(0, 600)));
await page.goto(`http://localhost:${dev === 'dev' ? 5174 : 4173}/?track=${track}`);
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 80000 });
await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
let i = 0;
for (const s of list.split(',').map(Number)) {
  const url = await page.evaluate((s) => {
    const { sim, view } = window.__racex; view.graphics = 'high'; const p = sim.player;
    sim.countdown = 0; sim.copAt = 1e9; view.cameraMode = 'chase';
    sim.riders.forEach((r, k) => { r.s = r === p ? s : r.isCop ? -900 : s + 6 + k * 7; r.x = r === p ? 2 : k % 2 ? 4 : 0.5; r.speed = 20; r.state = 'riding'; });
    sim.traffic.forEach((t, k) => { t.s = s + 16 + k * 13; });
    view.prev = new Float64Array(0);
    for (let n = 0; n < 40; n++) view.updateCamera(1 / 60, n === 0);
    view.render(0.016, 1);
    return view.renderer.domElement.toDataURL('image/jpeg', 0.88);
  }, s);
  writeFileSync(`/tmp/tl-${track}-${i++}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
}
await b.close();
