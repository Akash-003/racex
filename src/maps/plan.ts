import { FINISH_RUNOFF, ROAD_HALF_WIDTH, SHOULDER } from '../sim/track';
import { HEIGHT_GAP, MAX_LENGTH, MIN_LENGTH, POINT_GAP } from '../sim/custom';
import { Frame, type GridPoint, gridScale, type LngLat, toGrid } from './geo';
import { RoadNet, type Leg, type Stop } from './roads';
import { loadTile, type MapTile, tilesIn } from './tiles';
import { heightsAt } from './heights';
import { Beside, centred, postsAlong, widthsAlong } from './width';

// From the points a player taps to a road the game can race: follow real roads between the points,
// round the corners to what a bike can take at speed, and check the result.

/** The tightest corner a track may have, metres: a little under the tightest in the built-in tracks. */
const TIGHTEST = 78;
/** Stretches of the same track must stay this far apart, or their scenery overlaps. */
const APART = 2 * (ROAD_HALF_WIDTH + SHOULDER) + 24;
/** How near a tap must be to a road, metres. */
const REACH = 150;

export interface Pt {
  x: number;
  z: number;
}
export interface Problem {
  kind: 'short' | 'long' | 'crosses' | 'gap' | 'back';
  text: string;
  /** Where on the map, if it has a place. */
  at?: LngLat;
}
export interface Plan {
  origin: LngLat;
  /** The finished centre line, one point a metre, from the start to the end of the run-off. */
  line: Pt[];
  /** Start to finish, metres. */
  length: number;
  corners: number;
  problems: Problem[];
  streets: [number, string][];
  /** Half the width of the real street, as a track stores it. */
  widths: number[];
  /** Pillars of a metro line along the middle of the road. */
  posts: number[];
  tiles: MapTile[];
  frame: Frame;
}

export class NoRoadError extends Error {}
class NoWayError extends NoRoadError {}

/** Follows real roads through the points, keeping what it has worked out while they are being moved. */
export class RoutePlanner {
  private net: { key: string; net: RoadNet; tiles: MapTile[] } | null = null;

  private async network(points: GridPoint[], lat: number, around = 350) {
    const pad = around / gridScale(lat);
    const want = new Map<string, [number, number]>();
    const add = (x0: number, y0: number, x1: number, y1: number) => {
      for (const t of tilesIn(x0 - pad, y0 - pad, x1 + pad, y1 + pad)) want.set(t.join('/'), t);
    };
    points.forEach((p, i) => {
      const q = points[i + 1] ?? p;
      add(Math.min(p.x, q.x), Math.min(p.y, q.y), Math.max(p.x, q.x), Math.max(p.y, q.y));
    });
    const key = [...want.keys()].sort().join(' ');
    // The last network will do if it covers everything needed now.
    if (this.net && [...want.keys()].every((k) => this.net!.key.split(' ').includes(k))) return this.net;
    if (want.size > 20) throw new NoRoadError('Those points are too far apart. Keep the ride under 8 km.');
    const tiles = await Promise.all([...want.values()].map(([x, y]) => loadTile(x, y)));
    return (this.net = { key, tiles, net: new RoadNet(tiles, gridScale(lat)) });
  }

  /** The nearest road to a tap, or null. */
  async snap(p: LngLat): Promise<LngLat | null> {
    const g = toGrid(p);
    const { net } = await this.network([g], p.lat);
    const hit = net.near(g, REACH)[0];
    return hit ? new Frame(p).toLngLat((g.x - hit.at.x) * net.scale, (g.y - hit.at.y) * net.scale) : null;
  }

  async plan(stops: LngLat[]): Promise<Plan> {
    try {
      return await this.follow(stops, 350);
    } catch (err) {
      // Mountain roads wander far from the straight way between two points.
      if (err instanceof NoWayError) return this.follow(stops, 1600);
      throw err;
    }
  }

  private async follow(stops: LngLat[], around: number): Promise<Plan> {
    const origin = stops[0]!;
    const grid = stops.map(toGrid);
    const far = grid.slice(1).reduce((n, p, i) => n + Math.hypot(p.x - grid[i]!.x, p.y - grid[i]!.y) * gridScale(origin.lat), 0);
    if (far > MAX_LENGTH * 1.5) throw new NoRoadError('Those points are too far apart. Keep the ride under 8 km.');
    const { net, tiles } = await this.network(grid, origin.lat, around);
    const frame = new Frame(origin);
    const problems: Problem[] = [];
    let from: { stop: Stop; extra: number }[] = [];
    const points: GridPoint[] = [];
    const levels: number[] = [];
    let end: Stop | null = null;
    for (let i = 0; i < grid.length; i++) {
      const near = net.near(grid[i]!, REACH);
      if (!near.length) throw new NoRoadError(`Point ${i + 1} is not near a road. Move it onto one.`);
      // Both sides of a wide road count, so the ride needn't double back to touch the point.
      const reach = near.filter((n) => n.extra <= near[0]!.extra + 45).slice(0, 24).map((n) => ({ ...n, extra: n.extra * 2.5 }));
      if (!i) {
        from = reach.flatMap(({ edge, extra }) => [net.edges[edge]!.a, net.edges[edge]!.b].map((to) => ({ stop: { edge, to }, extra })));
        continue;
      }
      const leg: Leg | null = net.route(from, reach);
      if (!leg) throw new NoWayError(`No road joins points ${i} and ${i + 1}. Move one of them.`);
      // Each leg begins on the piece of road the last one ended on.
      points.push(...(points.length ? leg.points.slice(2) : leg.points));
      levels.push(...(levels.length ? leg.levels.slice(2) : leg.levels));
      end = leg.end;
      from = [{ stop: leg.end, extra: 0 }];
    }
    // Riders need room to slow down after the finish.
    const run = net.onward(end!, FINISH_RUNOFF + 40);
    points.push(...run.points);
    levels.push(...run.levels);
    const rough = points.map((p) => ({ x: frame.x(p.x), z: frame.z(p.y) }));
    if (run.short > 0) {
      const a = rough[rough.length - 1]!;
      const b = lastBefore(rough, 25);
      const l = Math.hypot(a.x - b.x, a.z - b.z) || 1;
      rough.push({ x: a.x + ((a.x - b.x) / l) * (run.short + 5), z: a.z + ((a.z - b.z) / l) * (run.short + 5) });
    }
    const beside = new Beside(tiles, frame);
    const metres = resample(centred(resample(rough), beside));
    const back = doublesBack(metres);
    const line = rounded(metres);
    // Whole steps of the stored spacing.
    const total = Math.floor((line.length - 1) / HEIGHT_GAP) * HEIGHT_GAP;
    line.length = total + 1;
    const length = total - FINISH_RUNOFF;
    const at = (p: Pt) => frame.toLngLat(p.x, p.z);
    if (back) problems.push({ kind: 'back', text: 'The ride turns back on itself. Move the marked point.', at: at(back) });
    if (length < MIN_LENGTH) problems.push({ kind: 'short', text: `Too short. Add ${Math.ceil((MIN_LENGTH - length) / 100) * 100} m more.` });
    if (length > MAX_LENGTH) problems.push({ kind: 'long', text: `Too long. Take off ${Math.ceil((length - MAX_LENGTH) / 100) * 100} m.` });
    const meet = back ? null : meets(line);
    if (meet) problems.push({ kind: 'crosses', text: 'The ride crosses or runs beside itself. Keep each part on its own street.', at: at(meet) });
    const widths = widthsAlong(line, tiles, frame, beside);
    return { origin, line, length, corners: corners(line), problems, streets: streets(line, tiles, frame), widths, posts: postsAlong(line, tiles, frame, widths), tiles, frame };
  }
}

/** The road and heights in the form a track is stored in. */
export async function finishPlan(plan: Plan): Promise<{ road: number[]; heights: number[]; climb: number }> {
  const road: number[] = [];
  for (let s = 0; s < plan.line.length; s += POINT_GAP) road.push(Math.round(plan.line[s]!.x * 100), Math.round(plan.line[s]!.z * 100));
  const places: LngLat[] = [];
  for (let s = 0; s < plan.line.length; s += HEIGHT_GAP / 2) places.push(plan.frame.toLngLat(plan.line[s]!.x, plan.line[s]!.z));
  const raw = await heightsAt(places);
  // Roofs, trees and flyovers show up as bumps in the height map, so keep only the lie of the land.
  let h = raw.map((_, i) => median(raw.slice(Math.max(0, i - 6), i + 7)));
  for (let pass = 0; pass < 3; pass++) h = h.map((_, i) => mean(h.slice(Math.max(0, i - 4), i + 5)));
  const heights: number[] = [];
  const steepest = 0.09 * HEIGHT_GAP;
  let y = 0;
  for (let i = 0; i < h.length; i += 2) {
    if (i) y += Math.max(-steepest, Math.min(steepest, h[i]! - h[i - 2]!));
    heights.push(Math.round(y * 100));
  }
  return { road, heights, climb: climbOf(heights) };
}
export const climbOf = (heights: number[]) => heights.reduce((n, v, i) => n + (i ? Math.max(0, v - heights[i - 1]!) : 0), 0) / 100;

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;
function lastBefore(line: Pt[], metres: number) {
  const end = line[line.length - 1]!;
  for (let i = line.length - 2; i > 0; i--) if (Math.hypot(line[i]!.x - end.x, line[i]!.z - end.z) >= metres) return line[i]!;
  return line[0]!;
}

/** Points one metre apart along a line. */
function resample(line: Pt[]): Pt[] {
  const out: Pt[] = [line[0]!];
  let left = 1;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    let d = left;
    for (; d <= len; d++) out.push({ x: a.x + ((b.x - a.x) * d) / len, z: a.z + ((b.z - a.z) * d) / len });
    left = d - len;
  }
  return out;
}

/** A moving average, three times over: close to a bell curve, but quick. */
function blur(v: Float64Array, radius: number) {
  let a = v;
  const n = v.length;
  for (let pass = 0; pass < 3; pass++) {
    const out = new Float64Array(n);
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += a[Math.max(0, Math.min(n - 1, i))]!;
    for (let i = 0; i < n; i++) {
      out[i] = sum / (2 * radius + 1);
      sum += a[Math.min(n - 1, i + radius + 1)]! - a[Math.max(0, i - radius)]!;
    }
    a = out;
  }
  return a;
}

function curvature(line: Pt[]) {
  const n = line.length;
  const turn = new Float64Array(n);
  for (let i = 4; i < n - 4; i++) {
    const [a, b, c] = [line[i - 4]!, line[i]!, line[i + 4]!];
    const [ux, uz, vx, vz] = [b.x - a.x, b.z - a.z, c.x - b.x, c.z - b.z];
    turn[i] = Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz) / 4;
  }
  return blur(turn, 3);
}

/** Smooths the line only where it bends too hard, so straights stay on the real road. */
function rounded(line: Pt[]): Pt[] {
  let q = resample(softened(line, 4));
  for (let round = 0; round < 80; round++) {
    const turn = curvature(q);
    const hard = new Float64Array(q.length);
    let worst = 0;
    turn.forEach((k, i) => {
      worst = Math.max(worst, Math.abs(k));
      hard[i] = Math.abs(k) > 0.9 / TIGHTEST ? 1 : 0;
    });
    if (worst <= 1 / TIGHTEST) break;
    // Reaching further on each round ends even the most stubborn hairpin.
    const mask = blur(hard, 25 + round);
    const soft = softened(q, 14 + round);
    q = resample(q.map((p, i) => {
      const k = Math.min(1, mask[i]! * 3);
      return { x: p.x + (soft[i]!.x - p.x) * k, z: p.z + (soft[i]!.z - p.z) * k };
    }));
  }
  return q;
}
function softened(line: Pt[], radius: number): Pt[] {
  // Mirrored past the ends, so blurring doesn't shorten the line.
  const pad = radius * 3 + 3;
  const n = line.length;
  const grow = (get: (p: Pt) => number) => {
    const v = new Float64Array(n + pad * 2);
    for (let i = 0; i < v.length; i++) {
      const k = i - pad;
      v[i] = k < 0 ? 2 * get(line[0]!) - get(line[Math.min(n - 1, -k)]!) : k >= n ? 2 * get(line[n - 1]!) - get(line[Math.max(0, 2 * n - 2 - k)]!) : get(line[k]!);
    }
    return blur(v, radius);
  };
  const x = grow((p) => p.x);
  const z = grow((p) => p.z);
  return line.map((_, i) => ({ x: x[i + pad]!, z: z[i + pad]! }));
}

/** Somewhere the ride goes up a road and straight back down it. Small jogs between lanes don't count. */
function doublesBack(line: Pt[]): Pt | null {
  const arm = 70;
  for (let i = arm; i + arm < line.length; i += 5) {
    const a = line[i - arm]!;
    const c = line[i + arm]!;
    if (Math.hypot(a.x - c.x, a.z - c.z) < 40) return line[i]!;
  }
  return null;
}

/** Somewhere two parts of the track come too close. */
function meets(line: Pt[]): Pt | null {
  const step = 10;
  const cell = APART;
  const cells = new Map<string, number[]>();
  for (let i = 0; i < line.length; i += step) {
    const p = line[i]!;
    const cx = Math.floor(p.x / cell);
    const cz = Math.floor(p.z / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const j of cells.get(`${cx + dx},${cz + dz}`) ?? []) {
          const q = line[j]!;
          if (i - j > 260 && Math.hypot(p.x - q.x, p.z - q.z) < APART) return p;
        }
    const k = `${cx},${cz}`;
    const list = cells.get(k);
    if (list) list.push(i);
    else cells.set(k, [i]);
  }
  return null;
}

/** Bends of more than about 25 degrees. */
function corners(line: Pt[]) {
  const turn = curvature(line);
  let count = 0;
  let sum = 0;
  let done = false;
  let quiet = 0;
  for (const k of turn) {
    quiet = Math.abs(k) < 1 / 700 ? quiet + 1 : 0;
    if (quiet > 25 || k * sum < 0) {
      sum = 0;
      done = false;
    }
    sum += k;
    if (!done && Math.abs(sum) > 0.45) {
      count++;
      done = true;
    }
  }
  return count;
}

/** The names of the streets ridden, in order. */
function streets(line: Pt[], tiles: MapTile[], frame: Frame): [number, string][] {
  const cell = 60;
  const cells = new Map<string, { name: string; a: Pt; b: Pt }[]>();
  for (const t of tiles)
    for (const { name, line: l } of t.names)
      for (let i = 0; i + 1 < l.length; i++) {
        const a = { x: frame.x(l[i]!.x), z: frame.z(l[i]!.y) };
        const b = { x: frame.x(l[i + 1]!.x), z: frame.z(l[i + 1]!.y) };
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        for (let d = 0; d <= len; d += cell / 2) {
          const k = `${Math.floor((a.x + ((b.x - a.x) * d) / (len || 1)) / cell)},${Math.floor((a.z + ((b.z - a.z) * d) / (len || 1)) / cell)}`;
          const list = cells.get(k);
          if (!list) cells.set(k, [{ name, a, b }]);
          else if (list[list.length - 1]!.a !== a) list.push({ name, a, b });
        }
      }
  const out: [number, string][] = [];
  let run = { name: '', since: 0 };
  for (let s = 10; s < line.length - 10; s += 20) {
    const p = line[s]!;
    const q = line[s + 5]!;
    const hx = (q.x - p.x) / 5;
    const hz = (q.z - p.z) / 5;
    let best = 26;
    let name = '';
    const cx = Math.floor(p.x / cell);
    const cz = Math.floor(p.z / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const n of cells.get(`${cx + dx},${cz + dz}`) ?? []) {
          const len = Math.hypot(n.b.x - n.a.x, n.b.z - n.a.z) || 1;
          // Only streets running our way, not the ones we cross.
          if (Math.abs(((n.b.x - n.a.x) * hx + (n.b.z - n.a.z) * hz) / len) < 0.8) continue;
          const t = Math.max(0, Math.min(1, ((p.x - n.a.x) * (n.b.x - n.a.x) + (p.z - n.a.z) * (n.b.z - n.a.z)) / len ** 2));
          const d = Math.hypot(n.a.x + (n.b.x - n.a.x) * t - p.x, n.a.z + (n.b.z - n.a.z) * t - p.z);
          if (d < best) {
            best = d;
            name = n.name;
          }
        }
    if (name !== run.name) run = { name, since: s };
    // A name must hold for a while, or side streets would flicker in at junctions.
    else if (name && s - run.since >= 100 && out[out.length - 1]?.[1] !== name) out.push([run.since, name]);
  }
  return out;
}
