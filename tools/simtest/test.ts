import { RaceSim } from '../../src/sim/sim';
import { aiControls } from '../../src/sim/ai';
import { coastalHighway } from '../../src/sim/track';
const track = coastalHighway();
// Pure top speed and 0-100 km/h per bike on a straight-ish start.
for (const kind of ['super', 'naked', 'tourer'] as const) {
  const sim = new RaceSim(track, 3, kind);
  const p = sim.player;
  let t100 = 0, t = 0;
  while (sim.time < 0) sim.step(1 / 60, { ...aiControls(sim, p), throttle: 0 });
  for (let k = 0; k < 60 * 40; k++) {
    sim.step(1 / 60, { ...aiControls(sim, p), throttle: 1, brake: 0, nitro: false, punch: false, kick: false });
    t += 1 / 60;
    if (!t100 && p.speed * 3.6 >= 100) t100 = t;
  }
  console.log(kind, '0-100', t100.toFixed(2), 's  speed after 40s', (p.speed * 3.6).toFixed(0), 'km/h', 'damage', p.damage.toFixed(0));
}
// Full AI races: who wins, by bike.
const wins: Record<string, number> = {};
for (let seed = 1; seed <= 12; seed++) {
  const sim = new RaceSim(track, seed, 'super');
  for (let k = 0; k < 60 * 300 && !sim.over; k++) sim.step(1 / 60, aiControls(sim, sim.player));
  const st = sim.standings();
  const line = st.map((r) => `${r.name}(${r.bike.kind[0]})${r.place ? r.finishTime.toFixed(0) : 'x'}`).join(' ');
  if (seed <= 4) console.log('seed', seed, line);
  wins[st[0]!.bike.kind] = (wins[st[0]!.bike.kind] ?? 0) + 1;
}
console.log('winners by bike', wins);
{
  const sim = new RaceSim(track, 1, 'super');
  for (let k = 0; k < 60 * 300 && !sim.over; k++) sim.step(1 / 60, aiControls(sim, sim.player));
  console.log('time', sim.time.toFixed(1), sim.riders.map((r) => `${r.name} s=${r.s.toFixed(0)} ${r.state} pl=${r.place}`).join(' | '), 'finish', track.finishLine);
}
