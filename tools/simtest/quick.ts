import { RaceSim } from '../../src/sim/sim';
import { aiControls } from '../../src/sim/ai';
import { coastalHighway } from '../../src/sim/track';
const track = coastalHighway();
let fin = 0, n = 0;
for (let seed = 1; seed <= 6; seed++) {
  const sim = new RaceSim(track, seed, 'super');
  sim.copAt = 1e9;
  for (let k = 0; k < 60 * 240; k++) sim.step(1 / 60, aiControls(sim, sim.player));
  for (const r of sim.standings()) { n++; if (r.place) fin++; }
}
console.log('finished', fin, 'of', n);
// Standstill: steering at speed 0 should not move sideways.
const sim = new RaceSim(track, 1, 'super');
sim.time = 0.01;
const x0 = sim.player.x;
for (let k = 0; k < 60; k++) sim.step(1 / 60, { steer: 1, throttle: 0, brake: 1, nitro: false, punch: false, kick: false });
console.log('sideways at standstill', (sim.player.x - x0).toFixed(3), 'm');
