import { POST, ROAD_HALF_WIDTH, TWO_LANES } from './track';
import type { RaceSim } from './sim';
import type { Controls, Rider } from './types';

const LOOKAHEAD = 70;
const CANDIDATE_X = [-5.2, -3.5, -1.75, 0, 1.75, 3.5, 5.2];

/** Rival behaviour: hold a racing line, dodge traffic, and pick fights by temper. */
export function aiControls(sim: RaceSim, r: Rider): Controls {
  // The police go after their target; rivals mind whoever is nearest. Offline both are you.
  const cop = !!r.isCop;
  const player = cop ? sim.quarry : sim.racers().reduce((a, b) => (Math.abs(b.s - r.s) < Math.abs(a.s - r.s) ? b : a));
  const sample = sim.track.sample(r.s);
  // Streets change width: stay inside what is coming too.
  const half = Math.min(sim.track.half(r.s), sim.track.half(r.s + r.speed * 1.5));
  const scale = half / ROAD_HALF_WIDTH;
  if (sim.track.widths) r.targetX = Math.max(1 - half, Math.min(half - 1, r.targetX));

  // 1. Choose a line: the candidate lane with the most clear road ahead.
  const room = half < TWO_LANES ? 0.6 : 0.9; // squeeze through on narrow streets
  const clearance = (x: number) => {
    let clear = LOOKAHEAD;
    for (const car of sim.traffic) {
      const ds = car.s - r.s;
      if (ds < -3 || ds > LOOKAHEAD) continue;
      if (Math.abs(car.x - x) < car.width / 2 + room) {
        // Oncoming cars close the gap far faster, so treat them as nearer.
        const effective = car.speed < 0 ? ds * 0.4 : ds;
        clear = Math.min(clear, effective);
      }
    }
    return clear;
  };
  // Pillars down the middle divide the road: be on the right side before they start, and stay on one side.
  const divided = sim.track.strips.some(([from, to]) => to > r.s - 1 && from < r.s + 90);
  const among = divided && sim.track.strips.some(([from, to]) => to > r.s - 1 && from < r.s + 24);
  const keep = among ? Math.sign(r.x || 1) : 1;
  const beside = (x: number) => (divided ? keep * Math.max(POST + 1, x * keep) : x);
  r.targetX = beside(r.targetX);
  const current = clearance(r.targetX);
  if (current < LOOKAHEAD * 0.9) {
    let best = r.targetX;
    let bestScore = current;
    for (const lane of CANDIDATE_X) {
      const x = lane * scale;
      if (divided && x * keep < POST + 0.9) continue;
      const score = clearance(x) - Math.abs(x - r.x) * 1.5 + (x > 0 ? 4 : 0);
      if (score > bestScore + 3) {
        best = x;
        bestScore = score;
      }
    }
    r.targetX = best;
  } else if (Math.abs(r.targetX) > 4 * scale && sim.rng.next() < 0.004) {
    r.targetX = (1.75 + (sim.rng.next() < 0.5 ? 0 : 1.75)) * scale;
  }

  // 2. Fighters move in on the player when close; grudges make it more likely.
  const ds = player.s - r.s;
  const temper = Math.min(1, r.aggression + r.grudge);
  // Caught you: pull up beside your bike and stop.
  if (cop && sim.busted) {
    return { steer: 0, throttle: 0, brake: 1, nitro: false, punch: false, kick: false };
  }
  const hunting = player.state === 'riding' && (cop ? Math.abs(ds) < 70 : Math.abs(ds) < 25 && temper > 0.45 && current > 30);
  let aimX = r.targetX;
  if (hunting) {
    const side = r.x < player.x ? -1 : 1;
    aimX = Math.max(1 - half, Math.min(half - 1, player.x + side * 1.3));
    aimX = beside(aimX);
  }

  // 3. Steer to the line, leaning into bends to cancel the outward drift.
  const drift = sample.curve * r.speed * r.speed * 0.17;
  const wantVx = (aimX - r.x) * 1.6 + drift;
  const steer = Math.max(-1, Math.min(1, wantVx / (9 * r.bike.steer)));

  // 4. Speed: personal pace plus a mild catch-up so races stay close.
  let pace = r.skill;
  if (ds > 120) pace += 0.07; // player well ahead
  else if (ds < -200) pace -= 0.08; // rival well ahead
  if (cop) pace = ds > 10 ? 1 : 0.95; // the police ride flat out until they reach you
  if (hunting && Math.abs(ds) < 6) pace = player.speed / r.bike.top + Math.sign(ds) * 0.03;
  const target = r.bike.top * pace;
  const throttle = r.speed < target ? 1 : 0;
  // Faster bikes need more room to stop, so brake on time-to-impact, not distance.
  const tight = half < TWO_LANES || divided;
  const brake = tight && current < Math.max(25, r.speed * 0.9) && r.speed > 12 ? 1 : current < Math.max(18, r.speed * 0.4) && r.speed > 20 ? 0.6 : r.speed > target + 4 ? 0.3 : 0;

  // 5. Attack anyone alongside, the player most of all.
  let punch = false;
  let kick = false;
  if (r.attackCooldown <= 0 && sim.time > 4) {
    for (const o of sim.riders) {
      if (o === r || o.state !== 'riding') continue;
      if (Math.abs(o.s - r.s) < 2.2 && Math.abs(o.x - r.x) < (r.weapon === 'none' ? 1.9 : 2.6)) {
        const want = cop ? (o === player ? 0.012 : 0) : o.human ? temper * 0.014 : temper * 0.003;
        if (sim.rng.next() < want) {
          if (sim.rng.next() < 0.35) kick = true;
          else punch = true;
        }
      }
    }
  }

  return { steer, throttle, brake, nitro: (cop ? ds > 25 : ds > 60) && r.nitro > 0.5, punch, kick };
}
