import { RaceSim } from '../../racex/src/sim/sim';
import { aiControls } from '../../racex/src/sim/ai';
import { coastalHighway, redCanyon } from '../../racex/src/sim/track';
for (const [tn, track] of [['coast', coastalHighway()], ['canyon', redCanyon()]] as const) {
  for (const d of ['easy', 'normal', 'hard'] as const) {
    let place = 0, n = 0, wrecks = 0, busted = 0, chased = 0, lost = 0, copHits = 0;
    for (let seed = 1; seed <= 8; seed++) for (const pk of ['super', 'naked', 'tourer'] as const) {
      const sim = new RaceSim(track, seed, pk, undefined, d);
      for (let k = 0; k < 60 * 240 && !sim.over; k++) {
        sim.step(1 / 60, aiControls(sim, sim.player));
        for (const e of sim.events.splice(0)) {
          if (e.type === 'cop' && e.phase === 'chase') chased++;
          if (e.type === 'cop' && e.phase === 'lost') lost++;
          if (e.type === 'hit' && e.attacker === sim.cop.id) copHits++;
        }
      }
      n++;
      if (sim.busted) busted++;
      else if (sim.player.state === 'wrecked') wrecks++;
      place += sim.standings().indexOf(sim.player) + 1;
    }
    console.log(tn, d.padEnd(6), 'place', (place / n).toFixed(2), 'chased', chased, 'busted', busted, 'escaped', lost, 'wrecked', wrecks, 'cop hits', copHits, 'of', n);
  }
}
