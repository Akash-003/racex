// Rider legs on each bike: straight from behind and in front, and leaning. Usage: legshot.mjs <name>
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
const tag = process.argv[2] ?? 'a';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 460, height: 460 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
await page.goto('http://localhost:4173/?track=forest');
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 80000 });
const pics = await page.evaluate(() => {
  window.requestAnimationFrame = () => 0;
  const { sim, view } = window.__racex; view.setGraphics('low'); view.cameraMode = 'finish'; const out = {};
  sim.traffic.forEach((t) => (t.s = -9000));
  for (const kind of ['super', 'naked', 'tourer']) {
    const r = sim.riders.find((q) => q.bike.kind === kind && !q.isCop); const v = view.riders[sim.riders.indexOf(r)];
    sim.riders.forEach((q, k) => { q.s = q === r ? 400 : 900 + k * 9; view.updateRider(q, view.riders[k], 1 / 60, false); });
    Object.assign(r, { x: 0, speed: 40, state: 'riding', yaw: 0 });
    for (const [name, lean, ang] of [['back', 0, Math.PI], ['front', 0, 0.35], ['turn', 0.8, Math.PI]]) {
      r.lean = lean; view.prev = new Float64Array(0);
      for (let i = 0; i < 60; i++) view.updateRider(r, v, 1 / 60, true);
      v.bike.root.updateWorldMatrix(true, true); const e = v.bike.root.matrixWorld.elements; const h = sim.track.headingAt(r.s) + ang;
      const c = view.camera; c.clearViewOffset(); c.fov = 32; c.updateProjectionMatrix();
      c.position.set(e[12] + Math.sin(h) * 3.6, e[13] + 1.15, e[14] + Math.cos(h) * 3.6); c.lookAt(e[12], e[13] + 0.72, e[14]);
      view.renderer.render(view.scene, c); out[`${kind}-${name}`] = view.renderer.domElement.toDataURL('image/jpeg', 0.9);
    }
  }
  return out;
});
for (const [k, u] of Object.entries(pics)) writeFileSync(`/tmp/leg-${tag}-${k}.jpg`, Buffer.from(u.split(',')[1], 'base64'));
await b.close();
