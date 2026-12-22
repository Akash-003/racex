// Rider facing and poses: riding, punching, tumbling, running back (from ahead of the bike) and standing.
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 640, height: 440 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
await page.goto('http://localhost:4173/?track=canyon');
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 60000 });
await page.evaluate(() => {
  window.requestAnimationFrame = () => 0;
  const { sim, view } = window.__racex;
  view.setGraphics('low');
  const p = sim.player;
  sim.copAt = 1e9; sim.countdown = 0;
  const step = () => { view.snapshot(); for (const t of sim.traffic) t.s = -9000; sim.step(1 / 60, { steer: Math.max(-1, Math.min(1, (1.8 - p.x) * 0.4 - p.vx * 0.15)), throttle: 1, brake: 0, nitro: false, punch: false, kick: false }); };
  for (let i = 0; i < 700; i++) { p.invulnerable = 9; step(); }
  view.cameraMode = 'finish';
  const pose = () => sim.riders.forEach((r, k) => view.updateRider(r, view.riders[k], 1 / 60, r.isPlayer));
  window.go = (n) => { for (let i = 0; i < n; i++) { step(); pose(); } };
  window.look = (ang, dist = 3.4) => {
    const root = view.riders[p.id].rig.root; root.updateWorldMatrix(true, true);
    const e = view.riders[p.id].rig.bones.hips.matrixWorld.elements; const h = sim.track.headingAt(p.s) + ang;
    const c = view.camera; c.clearViewOffset(); c.fov = 45; c.updateProjectionMatrix();
    c.position.set(e[12] + Math.sin(h) * dist, e[13] + 0.6, e[14] + Math.cos(h) * dist); c.lookAt(e[12], e[13], e[14]);
    view.renderer.render(view.scene, c); return view.renderer.domElement.toDataURL('image/jpeg', 0.9);
  };
  window.facing = () => {
    // Chest direction and travel direction, as a dot product: 1 is facing where they go.
    const bn = view.riders[p.id].rig.bones; const pos = (o) => { o.updateWorldMatrix(true, false); const m = o.matrixWorld.elements; return [m[12], m[14]]; };
    const l = pos(bn.armL), r = pos(bn.armR), h = pos(bn.hips);
    const fx = -(l[1] - r[1]), fz = l[0] - r[0]; const n = Math.hypot(fx, fz);
    return { f: [fx / n, fz / n], h };
  };
});
const save = async (n, a, d) => writeFileSync(`/tmp/rp-${n}.jpg`, Buffer.from((await page.evaluate(([a, d]) => window.look(a, d), [a, d])).split(',')[1], 'base64'));
await page.evaluate(() => window.go(5));
await save('ride-side', 1.57); await save('ride-front', 0.5); await save('ride-back', 3.14);
await page.evaluate(() => { const p = window.__racex.sim.player; p.attack = { kind: 'punch', side: 1, t: 0.16, hit: true }; window.go(1); });
await save('punch', 2.7);
for (const ahead of [true, false]) {
  console.log(ahead ? 'rider ahead of bike' : 'rider behind bike', await page.evaluate((ahead) => {
    const { sim } = window.__racex; const p = sim.player;
    p.state = 'riding'; p.invulnerable = 0; p.damage = 0; p.speed = 40; window.go(2); sim.crashRider(p, 'traffic', 5);
    window.go(60);
    p.crash.s = p.s + (ahead ? 7 : -7); p.crash.vs = 0;
    window.go(60);
    const a = window.facing(); window.go(6); const b = window.facing();
    const m = [b.h[0] - a.h[0], b.h[1] - a.h[1]]; const n = Math.hypot(...m);
    return { state: p.state, facingTravel: +((m[0] * b.f[0] + m[1] * b.f[1]) / n).toFixed(2) };
  }, ahead));
  await save(ahead ? 'run-ahead' : 'run-behind', 1.57, 5);
}
await page.evaluate(() => { const { sim } = window.__racex; const p = sim.player; window.go(120); p.state = 'riding'; p.speed = 30; p.invulnerable = 0; p.damage = 99.9; sim.crashRider(p, 'traffic', 50); window.go(30); });
await save('tumble', 1.57, 5);
await page.evaluate(() => window.go(260));
await save('stand', 0.8, 5);
await b.close();
