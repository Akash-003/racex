import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 640, height: 360 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
await page.goto('http://localhost:4173/?track=coast');
const menu = () => page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 40000 });
await menu();
await page.keyboard.press('KeyS'); await page.keyboard.press('KeyS'); await page.keyboard.press('KeyS'); // extra presses during loading must be ignored
await page.waitForTimeout(60); await page.screenshot({ path: '/tmp/sw-load.png' });
await menu(); await page.waitForTimeout(1200); await page.screenshot({ path: '/tmp/sw-menu.png' });
await page.keyboard.press('Enter'); await page.keyboard.down('ArrowUp');
await page.waitForFunction(() => window.__racex.sim.time > 3, null, { timeout: 40000 });
await page.screenshot({ path: '/tmp/sw-race.png' });
console.log(await page.evaluate(() => { const { sim, view, mode } = window.__racex; return [mode, sim.track.theme, view.world.track === sim.track, Math.round(sim.player.speed * 3.6)]; }));
await b.close();
