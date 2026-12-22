// Headless races on every track: do riders finish, how long does a race take, and how close is it?
import { RaceSim } from '../src/sim/sim';
import { aiControls } from '../src/sim/ai';
import { TRACKS } from '../src/sim/track';
const only = process.argv[2];
for (const info of TRACKS.filter((t) => !only || t.id === only)) {
  const track = info.build();
  let place = 0, fin = 0, time = 0, wrecks = 0, n = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const sim = new RaceSim(track, seed, (['super', 'naked', 'tourer'] as const)[seed % 3]);
    for (let k = 0; k < 60 * 220; k++) { sim.step(1 / 60, aiControls(sim, sim.player)); sim.events.length = 0; }
    n++; place += sim.standings().indexOf(sim.player) + 1;
    if (sim.player.state === 'wrecked') wrecks++;
    if (sim.player.place) { fin++; time += sim.player.finishTime; }
  }
  console.log(info.id, (track.finishLine / 1000).toFixed(1) + ' km', `finished ${fin}/${n}`, 'place', (place / n).toFixed(1), 'time', (time / fin).toFixed(0) + ' s', 'wrecks', wrecks);
}
