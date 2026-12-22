// Where loading time goes: script time per function, and time to build each track.
import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 480, height: 270 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
const cdp = await page.context().newCDPSession(page);
await cdp.send('Profiler.enable'); await cdp.send('Profiler.start');
await page.goto('http://localhost:5174/?track=coast');
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 80000 });
const { profile } = await cdp.send('Profiler.stop');
const self = {}; const byId = new Map(profile.nodes.map((n) => [n.id, n]));
profile.samples.forEach((s, i) => { const f = byId.get(s).callFrame; const k = `${f.functionName} ${f.url.split('/').pop().split('?')[0]}:${f.lineNumber}`; self[k] = (self[k] ?? 0) + profile.timeDeltas[i] / 1000; });
console.log(Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 16).map(([k, v]) => `${Math.round(v)}ms ${k}`).join('\n'));
await b.close();
