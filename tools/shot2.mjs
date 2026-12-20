// Drive the game in headless Chrome: start a race, hold throttle, take screenshots.
import { chromium } from 'playwright-core';

const mobile = process.argv[2] === 'mobile';
const out = process.argv[3] ?? '/tmp/shots';
const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext(
  mobile
    ? { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 720 } },
);
const page = await ctx.newPage();
const logs = [];
page.on('console', (m) => logs.push(`${m.type()}: ${m.text()}`));
page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
await page.goto('http://localhost:4173/?track=' + (process.env.TRACK ?? 'coast'));
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 200000 });
await page.waitForTimeout(2500);
await page.screenshot({ path: `${out}-menu.png` });
if (mobile) {
  await page.check('#opt-pads');
  await page.tap('#start-btn', { force: true });
} else {
  await page.keyboard.press('Enter');
}
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}-countdown.png` });
if (!mobile) await page.keyboard.down('ArrowUp');
await page.waitForTimeout(9000);
await page.screenshot({ path: `${out}-race1.png` });
if (!mobile) {
  await page.keyboard.press('KeyJ');
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(1200);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.press('KeyK');
}
await page.waitForTimeout(6000);
await page.screenshot({ path: `${out}-race2.png` });
console.log(logs.slice(0, 20).join('\n'));
await browser.close();
