// Pictures along a track made from real streets. Usage: streetshot.mjs <route number> [s,s,s or lng/lat] [look] [mobile]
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
console.log(await page.evaluate(async ([route, look, mobile, nophoto, seed]) => {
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
  const def = { id: 'x', name: 'x', place: '', look, origin: plan.origin, stops: [], road: done.road, heights: done.heights, widths: plan.widths, posts: plan.posts, streets: plan.streets, corners: 0, made: 0 };
  const track = customTrack(def);
  const t1 = performance.now();
  const around = await surroundingsOf(def, track);
  let photo = 'none';
  if (!nophoto) {
    const { photoFronts } = await import('/src/maps/photos.ts');
    const t = performance.now();
    around.photos = await photoFronts(def, track, around, { small: !!mobile });
    const f = around.photos;
    if (f) photo = `${f.photos} photos, ${f.pages.length} pages, ${Math.round(f.share * 100)}% of fronts, ${[...f.fronts.values()].filter((v) => v.height).length}/${f.fronts.size} heights, ${Math.round(performance.now() - t)} ms`;
    window.PAGES = f?.pages;
  }
  setSurroundings(track, around);
  const t2 = performance.now();
  if (mobile) view.quality.mobile = true;
  view.graphics = 'high';
  const sim = new RaceSim(track, seed, 'super', { engine: 0, tyres: 0, armour: 0, nitro: 0 }, 'normal');
  window.S = sim;
  const { RoadIndex } = await import('/src/maps/surroundings.ts');
  const { Frame } = await import('/src/maps/geo.ts');
  // Where on the track a real photo was taken
  window.WHERE = (lng, lat) => { const p = new Frame(plan.origin).at({ lng, lat }); return new RoadIndex(track).find(p.x, p.z, 30); };
  view.reset(sim);
  const t3 = performance.now();
  let tris = 0, meshes = 0;
  view.world.group.traverse((o) => { if (o.isMesh) { meshes++; tris += ((o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3) * (o.count ?? 1); } });
  return JSON.stringify({ photo, name: ROUTES[route].name, km: track.finishLine / 1000, plan: t1 - t0 | 0, around: t2 - t1 | 0, build: t3 - t2 | 0, meshes, tris: tris | 0, buildings: around.buildings.length, roads: around.roads.length, rails: around.rails.length, areas: around.areas.length, shops: around.shops.length, streets: around.streets, sa: around.southAsia });
}, [Number(route), look, mobile, process.env.NOPHOTO, Number(process.env.SEED ?? 3)]));
let i = 0;
for (const item of list.split(',')) {
  // lng/lat: seen from where a real photo was taken, to compare the two
  const eye = item.includes('/') ? await page.evaluate(([a, b]) => window.WHERE(a, b), item.split('/').map(Number)) : null;
  const s = eye ? eye.s : parseFloat(item);
  const up = item.endsWith('u') ? 60 : 0;
  const [url, calls] = await page.evaluate(([s, up, eye]) => {
    const sim = window.S; const { view } = window.__racex; const p = sim.player;
    sim.countdown = 0; sim.copAt = 1e9; view.cameraMode = 'chase';
    sim.riders.forEach((r, k) => { r.s = r === p ? s : r.isCop ? -900 : s + 6 + k * 7; r.x = r === p ? 2 : k % 2 ? 4 : 0.5; r.speed = 20; r.state = 'riding'; });
    sim.traffic.forEach((t, k) => { t.s = s + 16 + k * 13; });
    view.prev = new Float64Array(0);
    for (let n = 0; n < 40; n++) view.updateCamera(1 / 60, n === 0);
    if (up) { view.updateCamera = () => {}; const a = sim.track.worldAt(s, 0, { x: 0, y: 0, z: 0 }); const c = sim.track.worldAt(s + 130, 0, { x: 0, y: 0, z: 0 }); view.camera.position.set(a.x, a.y + up, a.z); view.camera.lookAt(c.x, c.y, c.z); }
    if (eye) { view.updateCamera = () => {}; const a = sim.track.worldAt(s, eye.x, { x: 0, y: 0, z: 0 }); const c = sim.track.worldAt(s + 40, eye.x, { x: 0, y: 0, z: 0 }); view.camera.position.set(a.x, a.y + 1.7, a.z); view.camera.lookAt(c.x, c.y + 5, c.z); view.camera.fov = 68; view.camera.updateProjectionMatrix(); }
    view.renderer.info.autoReset = false; view.renderer.info.reset();
    view.render(0.016, 1);
    const out = [view.renderer.domElement.toDataURL('image/jpeg', 0.88), `${view.renderer.info.render.calls} draws, ${view.renderer.info.render.triangles} triangles`];
    if (up || eye) delete view.updateCamera;
    return out;
  }, [s, up, eye]);
  writeFileSync(`${process.env.OUT ?? "/tmp"}/st-${route}-${i}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
  console.log(i++, item, calls);
}
if (process.env.PAGE) for (const k of [0, 1]) { const u = await page.evaluate((k) => window.PAGES?.[k]?.toDataURL('image/jpeg', 0.8), k); if (u) writeFileSync(`${process.env.OUT ?? '/tmp'}/page-${route}-${k}.jpg`, Buffer.from(u.split(',')[1], 'base64')); }
await b.close();
