// Builds tracks from real roads in ten places and races them without a browser.
// Needs the internet and: npm i --no-save pngjs. Usage: npx tsx tools/maptest.ts [name]
import { PNG } from 'pngjs';
import { setPixelReader } from '../src/maps/heights';
import { finishPlan, RoutePlanner } from '../src/maps/plan';
import { customTrack, readCustom } from '../src/sim/custom';
import { RaceSim } from '../src/sim/sim';
import { aiControls } from '../src/sim/ai';
import { ROUTES } from './routes';

setPixelReader(async (b) => {
  const p = PNG.sync.read(Buffer.from(await b.arrayBuffer()));
  return { width: p.width, data: p.data };
});
for (const { name, stops } of ROUTES.filter((r) => !process.argv[2] || r.name.toLowerCase().includes(process.argv[2].toLowerCase()))) {
  const planner = new RoutePlanner();
  try {
    let t = Date.now();
    const at = stops.map(([lng, lat]) => ({ lng, lat }));
    const plan = await planner.plan(at);
    const first = Date.now() - t;
    t = Date.now();
    await planner.plan(at);
    const again = Date.now() - t;
    const { road, heights, climb } = await finishPlan(plan);
    const def = readCustom({ id: 'x', name, place: '', look: 'street', origin: plan.origin, stops, road, heights, widths: plan.widths, posts: plan.posts, streets: plan.streets, made: 0 });
    if (!def) throw new Error('refused by readCustom');
    const track = customTrack(def);
    const tight = 1 / Math.max(...track.samples.map((s) => Math.abs(s.curve)));
    let slip = 0;
    track.samples.forEach((s, i) => { const n = track.samples[i + 1]; if (n) slip = Math.max(slip, Math.abs(Math.hypot(n.px - s.px, n.pz - s.pz) - 1)); });
    let fin = 0, time = 0;
    if (!plan.problems.length)
      for (let seed = 1; seed <= 6; seed++) {
        const sim = new RaceSim(track, seed, (['super', 'naked', 'tourer'] as const)[seed % 3]);
        for (let k = 0; k < 60 * 260 && !sim.player.place; k++) { sim.step(1 / 60, aiControls(sim, sim.player)); sim.events.length = 0; }
        if (sim.player.place) { fin++; time += sim.player.finishTime; }
      }
    console.log(name.padEnd(28), `${(plan.length / 1000).toFixed(1)} km`, `${plan.corners} corners`, `climb ${climb.toFixed(0)} m`, `tightest ${tight.toFixed(0)} m`, `step error ${slip.toFixed(3)}`, `finished ${fin}/6`, fin ? `${(time / fin).toFixed(0)} s` : '', `| ${first} ms, again ${again} ms, ${JSON.stringify(def).length} bytes`);
    console.log('   ', plan.problems.map((p) => p.text).join(' ') || 'ok', '|', plan.streets.map(([s, n]) => `${s} ${n}`).join(', '));
    console.log('    half widths', plan.widths.filter((_, i) => i % 10 === 0).map((w) => (w / 100).toFixed(1)).join(' '), '| on narrow streets', `${Math.round((plan.widths.filter((w) => w < 560).length / plan.widths.length) * 100)}%`);
  } catch (err) {
    console.log(name, 'FAILED', (err as Error).stack);
  }
}
