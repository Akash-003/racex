import { chromium } from 'playwright-core';
const out = process.argv[2];
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
await page.goto('http://localhost:4173/?track=canyon');
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 200000 });
await page.keyboard.press('Enter');
await page.keyboard.down('ArrowUp');
await page.waitForFunction(() => window.__racex.sim.time > 1, null, { timeout: 200000 });
await page.evaluate(() => { const s = window.__racex.sim; s.copAt = 1e9; s.player.invulnerable = 1e9; });
for (let i = 0; i < 4; i++) {
  await page.waitForFunction((k) => window.__racex.sim.player.speed > 35 + k * 8, i, { timeout: 200000 }).catch(() => {});
  await page.screenshot({ path: `${out}-${i}.png` });
  console.log(await page.evaluate(() => { const p = window.__racex.sim.player; return [p.speed * 3.6, p.lean, p.s]; }));
}
await page.evaluate(() => { window.__racex.view.cameraMode = 'attract'; });
for (let i = 0; i < 5; i++) { await page.waitForTimeout(900); await page.screenshot({ path: `${out}-side${i}.png` }); }
await browser.close();
