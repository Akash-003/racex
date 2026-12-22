// Switch tracks back and forth, timing the freeze and watching for errors and leaks.
import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 480, height: 270 } });
page.on('console', (m) => m.type() === 'error' && console.log('ERR', m.text()));
page.on('pageerror', (e) => console.log('PAGEERR', e.stack));
await page.goto('http://localhost:4173/?track=coast');
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 60000 });
const cdp = await page.context().newCDPSession(page);
await cdp.send('Profiler.enable'); await cdp.send('Profiler.start');
for (let i = 0; i < 7; i++) {
  console.log(await page.evaluate(async () => {
    const v = window.__racex.view; const t0 = performance.now();
    document.querySelector('#trk-next').click();
    const t1 = performance.now(); let max = 0, last = t1;
    const loading = window.__racex.mode === 'loading';
    while (window.__racex.mode !== 'menu') await new Promise((r) => setTimeout(r, 30));
    const ready = performance.now(); last = ready;
    // Wait for the switch and its first frames.
    for (let k = 0; k < 6; k++) { await new Promise((r) => requestAnimationFrame(r)); const n = performance.now(); max = Math.max(max, n - last); last = n; }
    const m = v.renderer.info;
    return { track: document.querySelector('#trk-name').textContent, loading, readyMs: Math.round(ready - t0), group: v.world.track === window.__racex.sim.track, worlds: v.worlds.size, clickMs: Math.round(t1 - t0), worstFrameMs: Math.round(max), geo: m.memory.geometries, tex: m.memory.textures, programs: m.programs.length, heapMB: Math.round(performance.memory.usedJSHeapSize / 1e6) };
  }));
}
const { profile } = await cdp.send('Profiler.stop');
const self = {}; const dt = profile.timeDeltas; const byId = new Map(profile.nodes.map((n) => [n.id, n]));
profile.samples.forEach((s, i) => { const f = byId.get(s).callFrame; const k = `${f.functionName}:${f.lineNumber}:${f.columnNumber}`; self[k] = (self[k] ?? 0) + dt[i] / 1000; });
console.log(Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${Math.round(v)}ms ${k}`).join('\n'));
await b.close();
