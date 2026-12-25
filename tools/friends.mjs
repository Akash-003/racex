// Three browsers meet in a room and race for real. Needs: npm i --no-save ws playwright-core,
// node tools/relay.mjs 7777, npm run build and npm run preview. Pictures go to SHOTS.
import { chromium } from 'playwright-core';
const base = process.env.BASE ?? 'http://localhost:4173';
const shots = process.env.SHOTS ?? '/tmp';
const args = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-features=WebRtcHideLocalIpsWithMdns', '--autoplay-policy=no-user-gesture-required'];
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args });
const errors = [];
async function open(name, query = '', touch = false) {
  const ctx = await b.newContext({ viewport: touch ? { width: 740, height: 360 } : { width: 1100, height: 620 }, hasTouch: touch });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/fonts|ERR_/.test(m.text()) && errors.push(`${name} console: ${m.text()}`));
  await page.addInitScript(() => { window.__racexRelays = ['ws://localhost:7777']; localStorage.setItem('racex-gfx', 'low'); localStorage.setItem('racex-sound', '0'); localStorage.setItem('racex-music', '0'); });
  await page.goto(`${base}/${query}`);
  await page.waitForFunction(() => ['menu', 'lobby'].includes(window.__racex?.mode), null, { timeout: 240000 });
  // Software drawing is far too slow for three games at once: draw only for the pictures.
  await page.evaluate(() => { const v = window.__racex.view; const draw = v.render.bind(v); v.render = (dt, a) => { if (window.__draw > 0) { window.__draw--; draw(0.05, a); } }; });
  console.log(name, 'ready', Math.round(performance.now() / 1000), 's');
  return page;
}
const [host, ann, bo] = await Promise.all([open('host'), open('ann'), open('bo', '', true)]);
const shot = async (p, n) => { await p.evaluate(() => { window.__draw = 2; }); await p.waitForFunction(() => window.__draw === 0, null, { timeout: 60000 }); await p.screenshot({ path: `${shots}/${n}.png` }); };
await shot(host, 'menu'); await shot(bo, 'menu-phone');
await host.click('#friends-btn'); await host.fill('#net-name', 'Akash'); await shot(host, 'join'); await host.click('#net-create');
await host.waitForFunction(() => window.__racex.room?.isHost);
const code = await host.textContent('#room-code');
console.log('room', code, 'address', host.url());
for (const [p, n] of [[ann, 'Ann'], [bo, 'Bo']]) { await p.click('#friends-btn'); await p.fill('#net-name', n); await p.fill('#net-code', code.toLowerCase()); if (n === 'Bo') await shot(p, 'join-phone'); await p.click('#net-join'); }
for (const p of [host, ann, bo]) await p.waitForFunction(() => window.__racex.room?.members.length === 3, null, { timeout: 60000 });
await ann.click('#room-bike [data-bike=naked]'); await host.click('#room-next'); await host.click('#room-diff [data-diff=hard]');
await ann.waitForFunction(() => window.__racex.room.difficulty === 'hard' && window.__racex.sim.track.theme !== 'coast');
await shot(host, 'room'); await shot(ann, 'room-guest'); await shot(bo, 'room-phone');
await host.click('#room-start');
for (const p of [host, ann, bo]) { await p.waitForFunction(() => window.__racex.mode === 'racing', null, { timeout: 30000 }); if (p !== bo) await p.keyboard.down('ArrowUp'); }
for (const p of [host, ann, bo]) await p.waitForFunction(() => window.__racex.sim.time > 6, null, { timeout: 90000 });
const state = (p) => p.evaluate(() => { const { sim, room, link } = window.__racex; return { t: +sim.time.toFixed(2), now: Date.now(), auth: sim.authority, fast: [...room.fast.values()].map((c) => c.readyState), rtt: link.offsets.map((o) => Math.round(o.rtt)), riders: sim.riders.map((r) => `${r.name} ${r.bike.kind} ${Math.round(r.s)} ${r.state}`), car: Math.round(sim.traffic[3].s) }; });
for (const s of await Promise.all([host, ann, bo].map(state))) console.log(JSON.stringify(s));
await shot(host, 'race'); await shot(ann, 'race-guest'); await shot(bo, 'race-phone');
await ann.keyboard.press('Escape'); await shot(ann, 'race-menu'); await ann.click('#resume-btn');
// The host closes the page: Ann should run the rivals, and the race goes on.
const before = (await state(ann)).t;
await host.close({ runBeforeUnload: false });
await ann.waitForFunction((t) => window.__racex.sim.authority !== undefined && window.__racex.sim.time > t + 5, before, { timeout: 60000 });
for (const s of await Promise.all([ann, bo].map(state))) console.log('after host left', JSON.stringify(s));
console.log('new host', await ann.evaluate(() => window.__racex.room.isHost), await bo.evaluate(() => window.__racex.room.isHost));
// Jump near the line to see the results and the way back to the room.
for (const p of [ann, bo]) await p.evaluate(() => { const { sim } = window.__racex; sim.player.s = sim.track.finishLine - 60; sim.player.speed = 40; sim.player.state = 'riding'; sim.player.invulnerable = 9; });
for (const p of [ann, bo]) await p.waitForFunction(() => window.__racex.mode === 'finished', null, { timeout: 60000 });
await shot(ann, 'results');
console.log('results ann:', (await ann.innerText('#results')).replace(/\n/g, ' '));
console.log('results bo: ', (await bo.innerText('#results')).replace(/\n/g, ' '));
for (const p of [ann, bo]) await p.click('#room-btn');
await ann.waitForFunction(() => window.__racex.room.members.length === 2 && window.__racex.room.members.every((m) => !m.racing), null, { timeout: 20000 });
await ann.click('#room-start');
for (const p of [ann, bo]) await p.waitForFunction(() => window.__racex.mode === 'racing' && window.__racex.sim.time > 1, null, { timeout: 60000 });
console.log('second race on');
// Someone new opens the link mid-race.
const cy = await open('cy', `?room=${code}`);
console.log('invited page opens on', await cy.evaluate(() => window.__racex.mode), await cy.inputValue('#net-code'));
await cy.fill('#net-name', '<b>Cy</b> long name'); await cy.click('#net-join');
await cy.waitForFunction(() => window.__racex.room?.members.length === 3, null, { timeout: 60000 });
await shot(cy, 'room-late');
await bo.click('#pause-btn'); await bo.click('#quit-btn');
console.log('bo after leaving:', await bo.evaluate(() => [window.__racex.mode, !!window.__racex.room, location.search]));
await bo.click('#start-btn'); await bo.waitForFunction(() => window.__racex.mode === 'racing' && window.__racex.sim.time > 0.5, null, { timeout: 30000 });
console.log('bo alone:', await bo.evaluate(() => window.__racex.sim.riders.map((r) => r.name).join(' ')));
console.log('errors', errors); await b.close();
