// Builds the test routes in every look and checks that nothing lies on or hangs low over the road.
// Usage: LOOK=street roadclear.mjs <route number>... (needs `npx vite --port 5174`)
import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost' } : undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 320, height: 180 }, ignoreHTTPSErrors: true });
page.on('pageerror', (e) => console.log('PAGEERR', e.stack));
await page.goto('http://localhost:5174/?track=coast');
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 100000 });
await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
for (const route of process.argv.slice(2).map(Number)) {
  console.log(await page.evaluate(async ([route, only]) => {
    const THREE = await import('/node_modules/.vite/deps/three.js').catch(() => import('three'));
    const { ROUTES } = await import('/tools/routes.ts');
    const { RoutePlanner, finishPlan } = await import('/src/maps/plan.ts');
    const { customTrack, CUSTOM_LOOKS } = await import('/src/sim/custom.ts');
    const { surroundingsOf } = await import('/src/maps/surroundings.ts');
    const { setSurroundings } = await import('/src/render/street.ts');
    const { buildWorld } = await import('/src/render/world.ts');
    const { view } = window.__racex;
    const plan = await new RoutePlanner().plan(ROUTES[route].stops.map(([lng, lat]) => ({ lng, lat })));
    const out = [ROUTES[route].name + (plan.problems.length ? ' PROBLEM ' + plan.problems[0].text : '')];
    const done = await finishPlan(plan);
    for (const look of CUSTOM_LOOKS.filter((l) => !only || l === only)) {
      const def = { id: 'x', name: 'x', place: '', look, origin: plan.origin, stops: [], road: done.road, heights: done.heights, widths: plan.widths, posts: plan.posts, streets: plan.streets, corners: 0, made: 0 };
      const track = customTrack(def);
      if (look === 'street') setSurroundings(track, await surroundingsOf(def, track));
      const t = performance.now();
      const world = buildWorld(track, view.renderer, view.assets, { shadows: true, mobile: false });
      const ms = performance.now() - t;
      world.group.updateMatrixWorld(true);
      const ray = new THREE.Raycaster();
      const solid = []; const props = [];
      world.group.traverse((o) => { if (!o.isMesh || o === world.sky || o === world.water || world.clouds.getObjectById?.(o.id)) return; (o.isInstancedMesh ? props : solid).push(o); });
      const bad = [];
      for (let s = 20; s < track.finishLine; s += 24) for (const k of [-1, 0, 1]) {
        const x = k * track.half(s);
        const p = track.worldAt(s, x, { x: 0, y: 0, z: 0 });
        ray.set(new THREE.Vector3(p.x, p.y + 4, p.z), new THREE.Vector3(0, -1, 0)); ray.far = 3.8;
        const hit = ray.intersectObjects(solid, false)[0];
        if (hit) bad.push(`${s},${x}: ${(4 - hit.distance).toFixed(1)} m`);
      }
      const m = new THREE.Matrix4(); const v = new THREE.Vector3();
      const { RoadIndex } = await import('/src/maps/surroundings.ts'); const near = new RoadIndex(track);
      let inRoad = 0;
      // Trees are pictures on two crossed planes: look at every solid spot of the picture, not just where the tree stands.
      const trees = new Map();
      for (const o of props) {
        const mat = o.material; const img = mat.map?.image;
        if (!mat.alphaTest || !img || o.geometry.attributes.position.count > 40) continue;
        const N = 40; const c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d'); g.drawImage(img, 0, 0, N, N);
        const a = g.getImageData(0, 0, N, N).data;
        const pos = o.geometry.attributes.position; const last = pos.count - 1; const side = Math.round(Math.sqrt(pos.count));
        const [p0, px, py] = [0, side - 1, last - side + 1].map((i) => new THREE.Vector3().fromBufferAttribute(pos, i)); px.sub(p0); py.sub(p0);
        const spots = [];
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (a[(y * N + x) * 4 + 3] > 120) spots.push(p0.clone().addScaledVector(px, (x + 0.5) / N).addScaledVector(py, 1 - (y + 0.5) / N));
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, m); m.premultiply(o.matrixWorld);
          for (const q of spots) {
            v.copy(q).applyMatrix4(m); const h = near.find(v.x, v.z, 9.5);
            if (h && h.d < track.edge(h.s) && v.y < track.samples[h.s].py + 2.6 && v.y > track.samples[h.s].py - 1) { trees.set(`${m.elements[12].toFixed(1)},${m.elements[14].toFixed(1)}`, Math.round(h.s)); break; }
          }
        }
      }
      // Metro pillars belong in the road: riders and traffic know about them.
      for (const o of props.filter((o) => o.name !== 'metro pillars')) for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m); v.setFromMatrixPosition(m); const h = near.find(v.x, v.z, 8.2); if (h && h.d < track.half(h.s) + 0.5 && v.y < track.samples[h.s].py + 4 && v.y > track.samples[h.s].py - 1.5) inRoad++; }
      out.push(`  ${look}: ${solid.length + props.length} meshes, built in ${ms | 0} ms, ${bad.length} spots covered ${bad.slice(0, 5).join('; ')}, ${inRoad} props on the road, ${trees.size} trees reach into it${trees.size ? " at " + [...trees.values()].slice(0, 6).join(", ") : ""}`);
      world.group.traverse((o) => o.geometry?.dispose());
    }
    return out.join('\n');
  }, [route, process.env.LOOK ?? '']));
}
await b.close();
