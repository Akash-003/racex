import { RaceSim } from '../../src/sim/sim';
import { aiControls } from '../../src/sim/ai';
import { coastalHighway } from '../../src/sim/track';
const track = coastalHighway();
const c: Record<string, Record<string, number>> = {};
for (let seed = 1; seed <= 15; seed++) {
  const sim = new RaceSim(track, seed, 'naked');
  for (let k = 0; k < 60 * 240; k++) {
    sim.step(1 / 60, aiControls(sim, sim.player));
    for (const e of sim.events) if (e.type === 'crash') { const kind = sim.riders[e.rider]!.bike.kind; (c[kind] ??= {})[e.cause] = (c[kind]![e.cause] ?? 0) + 1; }
    sim.events.length = 0;
  }
}
console.log(c);
