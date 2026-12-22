// Films the loading screen as shown and reports how fast the picture changes. Usage: loadfilm.mjs [out.json]
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
const dir = process.argv[2] ?? '/tmp/film'; mkdirSync(dir, { recursive: true });
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 640, height: 360 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
const cdp = await page.context().newCDPSession(page);
const frames = [];
cdp.on('Page.screencastFrame', (f) => { frames.push([f.metadata.timestamp, f.data]); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
await page.goto('http://localhost:4173/?track=forest', { waitUntil: 'commit' });
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60, maxWidth: 320, maxHeight: 180 });
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 60000 });
await cdp.send('Page.stopScreencast');
frames.forEach(([, d], i) => writeFileSync(`${dir}/${String(i).padStart(4, '0')}.jpg`, Buffer.from(d, 'base64')));
writeFileSync(`${dir}/t.json`, JSON.stringify(frames.map((f) => f[0] - frames[0][0])));
await b.close();
