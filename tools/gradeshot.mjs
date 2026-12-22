import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto('http://localhost:4173/?track=coast');
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 70000 });
const u = await page.evaluate(() => { window.requestAnimationFrame = () => 0; const { sim, view } = window.__racex; view.setGraphics('high'); view.cameraMode = 'chase'; for (let i = 0; i < 40; i++) view.updateCamera(1 / 60); view.render(0.016); return view.renderer.domElement.toDataURL('image/jpeg', 0.9); });
writeFileSync('/tmp/grade.jpg', Buffer.from(u.split(',')[1], 'base64'));
await b.close();
