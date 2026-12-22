// The bike through a lane change and a bend: numbers and pictures. Usage: turnshot.mjs
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 800, height: 450 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
await page.goto('http://localhost:4173/?track=canyon');
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 80000 });
const shots = await page.evaluate(() => {
  window.requestAnimationFrame = () => 0;
  const { sim, view } = window.__racex; const p = sim.player; const out = [], log = [];
  const idle = { steer: 0, throttle: 0.6, brake: 0, nitro: false, punch: false, kick: false };
  sim.time = 0.1; sim.copAt = 1e9; view.cameraMode = 'chase'; view.graphics = 'high';
  const clear = () => { sim.traffic.forEach((t) => { t.s = -9999; }); sim.riders.forEach((r) => { if (r !== p) r.s = p.s + 900; }); };
  const run = (secs, steer, label, every) => {
    const n = Math.round(secs * 60);
    for (let i = 1; i <= n; i++) {
      clear(); view.snapshot?.(); sim.step(1 / 60, { ...idle, steer: typeof steer === 'function' ? steer(p) : steer }); sim.events.length = 0;
      view.playerSteer = 0; view.updateRider(p, view.riders[sim.riders.indexOf(p)], 1 / 60, true); view.updateCamera(1 / 60);
      if (i % every === 0) {
        log.push(`${label} ${(i / 60).toFixed(2)}s x=${p.x.toFixed(1)} lean=${(p.lean * 49).toFixed(0)}deg yaw=${(p.yaw * 57.3).toFixed(1)}deg`);
        view.render(1 / 60, 1); out.push(view.renderer.domElement.toDataURL('image/jpeg', 0.9));
      }
    }
  };
  // straightest stretch, then the tightest bend
  let st = 0, best = 9, bend = 0, most = 0;
  for (let s = 200; s < sim.track.finishLine - 300; s += 10) {
    let m = 0; for (let k = 0; k < 120; k += 10) m = Math.max(m, Math.abs(sim.track.sample(s + k).curve));
    if (m < best) { best = m; st = s; }
    if (Math.abs(sim.track.sample(s).curve) > most) { most = Math.abs(sim.track.sample(s).curve); bend = s; }
  }
  Object.assign(p, { s: st, x: -1.75, vx: 0, speed: 45, state: 'riding', turn: 0, lean: 0 });
  run(0.55, 1, 'steer right', 11); run(0.75, 0, 'let go', 15);
  Object.assign(p, { s: bend - 70, x: 1.75, vx: 0, speed: 45, turn: 0, lean: 0 });
  for (let i = 0; i < 30; i++) view.updateCamera(1 / 60, true);
  run(1.5, (r) => { const c = sim.track.sample(r.s).curve; return Math.max(-1, Math.min(1, ((1.75 - r.x) * 1.6 + c * r.speed * r.speed * 0.17) / 8)); }, 'bend', 30);
  return { out, log };
});
console.log(shots.log.join('\n'));
shots.out.forEach((u, i) => writeFileSync(`/tmp/turn-${i}.jpg`, Buffer.from(u.split(',')[1], 'base64')));
await b.close();
