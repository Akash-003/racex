// What makes the game stall: new shader programs, texture and geometry uploads, resizes and slow calls,
// through the menu, difficulty changes and a race. Usage: hitch.mjs [track] [mobile]
import { chromium } from 'playwright-core';
const [track = 'coast', mob] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage(mob ? { viewport: { width: 640, height: 300 }, isMobile: true, hasTouch: true } : { viewport: { width: 640, height: 360 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
await page.goto(`http://localhost:4173/?track=${track}`);
await page.waitForFunction(() => window.__racex?.mode === 'menu', null, { timeout: 80000 });
const rows = await page.evaluate(async () => {
  window.requestAnimationFrame = () => 0;
  const G = window.__racex, v = G.view, out = []; const R = v.renderer, info = R.info;
  let sizes = 0; const ss = R.setSize.bind(R); R.setSize = (...a) => { sizes++; return ss(...a); };
  v.graphics = 'high';
  const snap = () => ({ p: info.programs.length, t: info.memory.textures, g: info.memory.geometries });
  let was = snap(); const seen = new Set(info.programs.map((p) => p.cacheKey));
  const measure = (label, fn) => {
    const t = performance.now(); fn(); const gl = R.getContext(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    const ms = Math.round(performance.now() - t), now = snap();
    const fresh = info.programs.filter((p) => !seen.has(p.cacheKey)); fresh.forEach((p) => seen.add(p.cacheKey));
    if (fresh.length || now.t !== was.t || now.g !== was.g || label[0] !== '.') out.push(`${label.padEnd(26)} ${ms}ms programs+${fresh.length} [${fresh.map((p) => p.name || p.type).join(',')}] tex ${was.t}->${now.t} geo ${was.g}->${now.g}`);
    was = now;
  };
  for (let i = 0; i < 3; i++) measure('menu frame', () => v.render(0.016, 1));
  for (const d of ['hard', 'easy', 'normal']) {
    measure(`difficulty ${d}`, () => document.querySelector(`#diff button[data-diff=${d}]`).click());
    measure('  next frame', () => v.render(0.016, 1));
  }
  const cards = [...document.querySelectorAll('#bikes button, .bike-card, [data-bike]')];
  cards.forEach((c, i) => { measure(`bike ${i}`, () => c.click()); measure('  next frame', () => v.render(0.016, 1)); });
  document.querySelector('#go, #ride, .ride')?.click();
  const sim = window.__racex.sim, p = sim.player; v.cameraMode = 'chase'; sim.time = 0.01; sim.copAt = 25;
  const idle = { steer: 0, throttle: 1, brake: 0, nitro: false, punch: false, kick: false };
  let k = 0;
  const go = (secs, label, extra = {}) => { for (let i = 0; i < secs * 60; i++, k++) { p.invulnerable = 9; sim.step(1 / 60, { ...idle, ...extra, steer: Math.max(-1, Math.min(1, (1.8 - p.x) * 0.4)) }); sim.events.length = 0; if (i % 20 === 0) measure(`.${label} t=${sim.time.toFixed(1)}`, () => v.render(0.016, 1)); } };
  go(8, 'ride'); go(3, 'nitro', { nitro: true }); go(18, 'cop joins');
  p.invulnerable = 0; sim.crashRider(p, 'traffic', 5);
  for (let i = 0; i < 200; i++) { sim.step(1 / 60, idle); if (i % 20 === 0) measure(`.crash ${i}`, () => v.render(0.016, 1)); }
  measure('effects off', () => { v.setEffects(false); v.render(0.016, 1); });
  measure('effects on', () => { v.setEffects(true); v.render(0.016, 1); });
  measure('resolution change', () => { v.setPixelRatio(0.8); v.render(0.016, 1); });
  return out;
});
console.log(rows.join('\n')); await b.close();
