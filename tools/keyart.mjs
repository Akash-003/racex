// Cinematic stills from the game for the loading screen. Usage: keyart.mjs <track> <variant>
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
const [track, variant] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
await page.goto(`http://localhost:4173/?track=${track}`);
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 80000 });
const url = await page.evaluate((variant) => {
  window.requestAnimationFrame = () => 0;
  const { sim, view } = window.__racex;
  view.setGraphics('high');
  const p = sim.player;
  const V = {
    // ang: camera angle from straight ahead; aim: metres right of the bike
    a: { t: 900, ang: 0.42, dist: 3.3, up: 0.42, fov: 34, side: 0.75, lean: -0.35, rivals: [[-5.5, -2.4], [-9, 1.6], [-15, -0.6]] },
    b: { t: 1500, ang: -0.5, dist: 3.4, up: 0.35, fov: 34, side: -0.75, lean: 0.4, rivals: [[-5, 2.2], [-10, -1.4], [-16, 1]] },
    c: { t: 2200, ang: 0.6, dist: 3.6, up: 0.6, fov: 32, side: 0.8, lean: -0.3, rivals: [[-6, -2.2], [-11, 1.2], [-18, -1]] },
  }[variant];
  sim.copAt = 1e9; sim.countdown = 0;
  for (const t of sim.traffic) t.s = -9000;
  view.cameraMode = 'chase';
  sim.riders.forEach((r) => { if (!r.isCop) { r.s = -500; r.state = 'riding'; } });
  Object.assign(p, { s: V.t, x: 1.5, speed: 62, lean: V.lean, state: 'riding' });
  sim.riders.filter((r) => !r.isPlayer && !r.isCop).forEach((r, i) => { const q = V.rivals[i]; if (q) Object.assign(r, { s: V.t + q[0], x: 1.5 + q[1], speed: 62, lean: V.lean * 0.8 }); });
  view.prev = new Float64Array(0);
  for (let i = 0; i < 25; i++) { view.updateCamera(1 / 60); sim.riders.forEach((r, k) => { if (!r.isCop) view.updateRider(r, view.riders[k], 1 / 60, true); }); }
  view.riders.forEach((v, k) => { if (sim.riders[k].isCop) { v.bike.root.visible = v.rig.root.visible = false; } });
  view.cars.forEach((c) => (c.root.visible = false));
  const o = view.riders[p.id].bike.root.position;
  const h = sim.track.headingAt(p.s) + V.ang;
  const c = view.camera; c.clearViewOffset(); c.fov = V.fov; c.updateProjectionMatrix();
  c.position.set(o.x + Math.sin(h) * V.dist, o.y + V.up, o.z + Math.cos(h) * V.dist);
  c.lookAt(o.x + Math.cos(h) * V.side, o.y + 0.72, o.z - Math.sin(h) * V.side);
  c.updateMatrixWorld();
  view.world.headlight?.set(p.s, p.x);
  view.world.update(0.01, c);
  view.renderer.setPixelRatio(1.5); view.composer.setPixelRatio(1.5); view.renderer.setSize(1920, 1080, false); view.composer.setSize(1920, 1080);
  view.composer.render(0.016);
  // Smear the background away from the vanishing point; the lead bike stays sharp.
  const sb = view.speedBlur;
  sb.mat.fragmentShader = sb.mat.fragmentShader.replace('vec2(0.17, 0.3)', 'vec2(0.5, 0.6)');
  sb.mat.defines.SAMPLES = 40; sb.mat.needsUpdate = true;
  const V2 = p.constructor && window.__racex.view.camera.position.constructor;
  const proj = (x, y, z) => { const v = new V2(x, y, z).project(c); return v; };
  const w = sim.track.worldAt(p.s - 120, 0, { x: 0, y: 0, z: 0 });
  const f = proj(w.x, w.y + 1, w.z), k = proj(o.x, o.y + 0.7, o.z);
  const V2d = sb.origin.constructor;
  sb.render(view.renderer, 0.22, new V2d(f.x * 0.5 + 0.5, f.y * 0.5 + 0.5), new V2d(k.x * 0.5 + 0.5, k.y * 0.5 + 0.5));
  return view.renderer.domElement.toDataURL('image/png');
}, variant);
writeFileSync(`/tmp/key-${track}-${variant}.png`, Buffer.from(url.split(',')[1], 'base64'));
await b.close();
