// How races go on a track across many starts, for comparing handling changes. Usage: ridetest.ts <track> [src folder]
const [id, src = new URL('../src', import.meta.url).pathname] = process.argv.slice(2);
const { RaceSim } = await import(`${src}/sim/sim`);
const { aiControls } = await import(`${src}/sim/ai`);
const { TRACKS } = await import(`${src}/sim/track`);
const track = TRACKS.find((t: any) => t.id === id).build();
let fin = 0, n = 0, time = 0, edge = 0, traffic = 0;
for (let seed = 1; seed <= 14; seed++) {
  const sim = new RaceSim(track, seed, ['super', 'naked', 'tourer'][seed % 3]);
  sim.copAt = 1e9;
  for (let k = 0; k < 60 * 220; k++) {
    sim.step(1 / 60, aiControls(sim, sim.player));
    for (const e of sim.events) if (e.type === 'crash') e.cause === 'edge' ? edge++ : e.cause === 'traffic' && traffic++;
    sim.events.length = 0;
  }
  for (const r of sim.riders) if (!r.isCop) { n++; if (r.place) { fin++; time += r.finishTime; } }
}
console.log(id.padEnd(7), `finished ${fin}/${n}`, `time ${(time / fin).toFixed(0)} s`, `crashes per rider: edge ${(edge / n).toFixed(2)} traffic ${(traffic / n).toFixed(2)}`);
