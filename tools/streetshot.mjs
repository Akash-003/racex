// Pictures along a track made from real streets. Usage: streetshot.mjs <route number> [s,s,s] [look] [mobile]
// Needs `npx vite --port 5174` running; routes are in tools/routes.ts.
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
const [route = '0', list = '300,1500,2800', look = 'street', mobile = ''] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost' } : undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 960, height: 540 }, ignoreHTTPSErrors: true, hasTouch: !!mobile });
page.on('pageerror', (e) => console.log('PAGEERR', e.stack));
page.on('console', (m) => /THREE|shader|ERROR/i.test(m.text()) && console.log('LOG', m.text().slice(0, 900)));
await page.goto('http://localhost:5174/?track=coast');
await page.waitForFunction(() => window.__racex?.view, null, { timeout: 80000 });
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 100000 });
console.log(await page.evaluate(async ([route, look, mobile]) => {
  window.requestAnimationFrame = () => 0;
  const { ROUTES } = await import('/tools/routes.ts');
  const { RoutePlanner, finishPlan } = await import('/src/maps/plan.ts');
  const { customTrack } = await import('/src/sim/custom.ts');
  const { surroundingsOf } = await import('/src/maps/surroundings.ts');
  const { setSurroundings } = await import('/src/render/street.ts');
  const { RaceSim } = await import('/src/sim/sim.ts');
  const { view } = window.__racex;
  const stops = ROUTES[route].stops.map(([lng, lat]) => ({ lng, lat }));
  const t0 = performance.now();
  const plan = await new RoutePlanner().plan(stops);
  const done = await finishPlan(plan);
  const def = { id: 'x', name: 'x', place: '', look, origin: plan.origin, stops: [], road: done.road, heights: done.heights, widths: plan.widths, streets: plan.streets, corners: 0, made: 0 };
  const track = customTrack(def);
  const t1 = performance.now();
  const around = await surroundingsOf(def, track);
  setSurroundings(track, around);
  const t2 = performance.now();
  if (mobile) view.quality.mobile = true;
  view.graphics = 'high';
  const sim = new RaceSim(track, 3, 'super', { engine: 0, tyres: 0, armour: 0, nitro: 0 }, 'normal');
  window.S = sim;
  view.reset(sim);
  const t3 = performance.now();
  let tris = 0, meshes = 0;
  view.world.group.traverse((o) => { if (o.isMesh) { meshes++; tris += ((o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3) * (o.count ?? 1); } });
  return JSON.stringify({ name: ROUTES[route].name, km: track.finishLine / 1000, plan: t1 - t0 | 0, around: t2 - t1 | 0, build: t3 - t2 | 0, meshes, tris: tris | 0, buildings: around.buildings.length, roads: around.roads.length, rails: around.rails.length, areas: around.areas.length, shops: around.shops.length, streets: around.streets, sa: around.southAsia });
}, [Number(route), look, mobile]));
let i = 0;
for (const item of list.split(',')) {
  const s = parseFloat(item);
  const up = item.endsWith('u') ? 60 : 0;
  const [url, calls] = await page.evaluate(([s, up]) => {
    const sim = window.S; const { view } = window.__racex; const p = sim.player;
    sim.countdown = 0; sim.copAt = 1e9; view.cameraMode = 'chase';
    sim.riders.forEach((r, k) => { r.s = r === p ? s : r.isCop ? -900 : s + 6 + k * 7; r.x = r === p ? 2 : k % 2 ? 4 : 0.5; r.speed = 20; r.state = 'riding'; });
    sim.traffic.forEach((t, k) => { t.s = s + 16 + k * 13; });
    view.prev = new Float64Array(0);
    for (let n = 0; n < 40; n++) view.updateCamera(1 / 60, n === 0);
    if (up) { view.updateCamera = () => {}; const a = sim.track.worldAt(s, 0, { x: 0, y: 0, z: 0 }); const c = sim.track.worldAt(s + 130, 0, { x: 0, y: 0, z: 0 }); view.camera.position.set(a.x, a.y + up, a.z); view.camera.lookAt(c.x, c.y, c.z); }
    view.renderer.info.autoReset = false; view.renderer.info.reset();
    view.render(0.016, 1);
    const out = [view.renderer.domElement.toDataURL('image/jpeg', 0.88), `${view.renderer.info.render.calls} draws, ${view.renderer.info.render.triangles} triangles`];
    if (up) delete view.updateCamera;
    return out;
  }, [s, up]);
  writeFileSync(`${process.env.OUT ?? "/tmp"}/st-${route}-${i}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
  console.log(i++, item, calls);
}
await b.close();
