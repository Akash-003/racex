import { RaceSim } from '../../src/sim/sim';
import { aiControls } from '../../src/sim/ai';
import { coastalHighway } from '../../src/sim/track';
const track = coastalHighway();
const stats: Record<string, { n: number; wins: number; wrecks: number; time: number; fin: number; place: number }> = {};
for (let seed = 1; seed <= 20; seed++) {
  for (const pk of ['super', 'naked', 'tourer'] as const) {
    const sim = new RaceSim(track, seed, pk);
    for (let k = 0; k < 60 * 240; k++) sim.step(1 / 60, aiControls(sim, sim.player));
    const st = sim.standings();
    st.forEach((r, i) => {
      const key = r.bike.kind;
      const o = (stats[key] ??= { n: 0, wins: 0, wrecks: 0, time: 0, fin: 0, place: 0 });
      o.n++; o.place += i + 1;
      if (i === 0) o.wins++;
      if (r.state === 'wrecked') o.wrecks++;
      if (r.place) { o.fin++; o.time += r.finishTime; }
    });
  }
}
for (const [k, o] of Object.entries(stats)) console.log(k.padEnd(7), 'avg place', (o.place / o.n).toFixed(2), 'win%', ((100 * o.wins) / (o.n)).toFixed(0), 'wreck%', ((100 * o.wrecks) / o.n).toFixed(0), 'avg time', (o.time / o.fin).toFixed(1));
