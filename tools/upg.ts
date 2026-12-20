import { RaceSim } from '../../racex/src/sim/sim';
import { aiControls } from '../../racex/src/sim/ai';
import { coastalHighway, redCanyon } from '../../racex/src/sim/track';
for (const [tn, track] of [['coast', coastalHighway()], ['canyon', redCanyon()]] as const) {
  for (const lv of [0, 1, 2, 3]) {
    let place = 0, n = 0, wrecks = 0, time = 0, fin = 0;
    for (let seed = 1; seed <= 10; seed++) for (const pk of ['super', 'naked', 'tourer'] as const) {
      const sim = new RaceSim(track, seed, pk, { engine: lv, turbo: lv, brakes: lv, armour: lv });
      for (let k = 0; k < 60 * 240; k++) sim.step(1 / 60, aiControls(sim, sim.player));
      const st = sim.standings();
      const i = st.indexOf(sim.player);
      place += i + 1; n++;
      if (sim.player.state === 'wrecked') wrecks++;
      if (sim.player.place) { fin++; time += sim.player.finishTime; }
    }
    console.log(tn, 'lv', lv, 'player avg place', (place / n).toFixed(2), 'wreck%', ((100 * wrecks) / n).toFixed(0), 'avg time', (time / fin).toFixed(1));
  }
}
