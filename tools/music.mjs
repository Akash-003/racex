import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const p = await b.newPage();
p.on('pageerror', (e) => console.log(e.message));
await p.goto('http://localhost:5174/dev/music.html');
await p.waitForFunction(() => window.__music, null, { timeout: 90000 });
console.log(JSON.stringify(await p.evaluate(() => window.__music), null, 1));
await b.close();
