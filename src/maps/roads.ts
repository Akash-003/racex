import { type GridPoint } from './geo';
import type { MapTile, RoadClass, TileRoad } from './tiles';

// A network of the roads in some map tiles, and the way between points on it. The tiles draw roads
// as loose lines, so junctions are found again from where lines end on or cross each other.

/** How much longer a road may be before a bigger one is preferred. */
const COST: Partial<Record<RoadClass, number>> = { motorway: 0.85, trunk: 0.85, primary: 0.85, secondary: 0.9, tertiary: 1, minor: 1.35 };
/** Lines this close at an end meet there, metres. */
const JOIN = 1.2;
/** Long straight pieces are cut, so a point can be picked anywhere along them. Metres. */
const PIECE = 40;
const CELL = 64;

interface Edge {
  a: number;
  b: number;
  len: number;
  cost: number;
  level: number;
}

/** Where a leg may start or end: an edge ridden towards `to`. */
export interface Stop {
  edge: number;
  to: number;
}
export interface Leg {
  points: GridPoint[];
  /** Bridges and tunnels along the way: the level of the road into each point. */
  levels: number[];
  end: Stop;
  metres: number;
}

export class RoadNet {
  readonly nodes: GridPoint[] = [];
  readonly edges: Edge[] = [];
  readonly links: number[][] = [];
  private readonly grid = new Map<string, number[]>();

  /** `scale` is metres per grid unit. */
  constructor(tiles: MapTile[], readonly scale: number) {
    const roads = tiles.flatMap((t) => t.roads.filter((r) => r.cls in COST));
    this.weave(roads);
  }

  private weave(roads: TileRoad[]) {
    interface Seg { a: GridPoint; b: GridPoint; road: TileRoad; cuts: { t: number; p: GridPoint }[] }
    const segs: Seg[] = [];
    const cells = new Map<string, number[]>();
    const join = JOIN / this.scale;
    for (const road of roads)
      for (let i = 0; i + 1 < road.line.length; i++) {
        const a = road.line[i]!;
        const b = road.line[i + 1]!;
        const id = segs.push({ a, b, road, cuts: [] }) - 1;
        forCells(a, b, CELL, join, (k) => push(cells, k, id));
      }
    // Ends that touch another line join it, whatever its level: that is how bridges meet the ground.
    for (const road of roads)
      for (const end of [road.line[0]!, road.line[road.line.length - 1]!])
        for (const id of cells.get(key(end.x, end.y, CELL)) ?? []) {
          const s = segs[id]!;
          if (s.road === road) continue;
          const t = along(end, s.a, s.b);
          const q = { x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t };
          if (Math.hypot(q.x - end.x, q.y - end.y) <= join) s.cuts.push({ t, p: end });
        }
    // Lines that cross on the same level make a crossroads.
    const seen = new Set<number>();
    for (const list of cells.values())
      for (let i = 0; i < list.length; i++)
        for (let j = i + 1; j < list.length; j++) {
          const [m, n] = [Math.min(list[i]!, list[j]!), Math.max(list[i]!, list[j]!)];
          const s = segs[m]!;
          const u = segs[n]!;
          if (s.road === u.road || s.road.level !== u.road.level) continue;
          const pair = m * segs.length + n;
          if (seen.has(pair)) continue;
          seen.add(pair);
          const hit = cross(s.a, s.b, u.a, u.b);
          if (!hit) continue;
          const p = { x: s.a.x + (s.b.x - s.a.x) * hit[0], y: s.a.y + (s.b.y - s.a.y) * hit[0] };
          s.cuts.push({ t: hit[0], p });
          u.cuts.push({ t: hit[1], p });
        }
    const spots = new Map<string, number[]>();
    const node = (p: GridPoint) => {
      const cx = Math.floor(p.x / join);
      const cy = Math.floor(p.y / join);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const n of spots.get(`${cx + dx},${cy + dy}`) ?? []) if (Math.hypot(this.nodes[n]!.x - p.x, this.nodes[n]!.y - p.y) <= join) return n;
      const id = this.nodes.push(p) - 1;
      this.links.push([]);
      push(spots, `${cx},${cy}`, id);
      return id;
    };
    const known = new Set<string>();
    for (const s of segs) {
      const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) * this.scale;
      const cuts = [{ t: 0, p: s.a }, ...s.cuts, { t: 1, p: s.b }];
      const n = Math.ceil(len / PIECE);
      for (let i = 1; i < n; i++) cuts.push({ t: i / n, p: { x: s.a.x + ((s.b.x - s.a.x) * i) / n, y: s.a.y + ((s.b.y - s.a.y) * i) / n } });
      cuts.sort((p, q) => p.t - q.t);
      let from = node(cuts[0]!.p);
      for (const c of cuts.slice(1)) {
        const to = node(c.p);
        if (to === from) continue;
        const k = from < to ? `${from}-${to}` : `${to}-${from}`;
        if (!known.has(k)) {
          known.add(k);
          const [p, q] = [this.nodes[from]!, this.nodes[to]!];
          const m = Math.hypot(p.x - q.x, p.y - q.y) * this.scale;
          // Slip roads are for changing roads, not for riding along.
          const id = this.edges.push({ a: from, b: to, len: m, cost: m * COST[s.road.cls]! * (s.road.ramp ? 1.3 : 1), level: s.road.level }) - 1;
          this.links[from]!.push(id);
          this.links[to]!.push(id);
          forCells(p, q, CELL, 0, (c2) => push(this.grid, c2, id));
        }
        from = to;
      }
    }
  }

  /** Roads near a point, nearest first: `extra` counts metres off the point, in favour of bigger roads. */
  near(p: GridPoint, reach: number) {
    const out = new Map<number, { edge: number; at: GridPoint; metres: number; extra: number }>();
    const r = Math.ceil(reach / this.scale / CELL);
    const cx = Math.floor(p.x / CELL);
    const cy = Math.floor(p.y / CELL);
    for (let dx = -r; dx <= r; dx++)
      for (let dy = -r; dy <= r; dy++)
        for (const id of this.grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (out.has(id)) continue;
          const e = this.edges[id]!;
          const a = this.nodes[e.a]!;
          const b = this.nodes[e.b]!;
          const t = along(p, a, b);
          const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
          const metres = Math.hypot(at.x - p.x, at.y - p.y) * this.scale;
          if (metres <= reach) out.set(id, { edge: id, at, metres, extra: metres * (0.4 + e.cost / e.len) });
        }
    return [...out.values()].sort((a, b) => a.extra - b.extra);
  }

  /**
   * The best way from one of the `from` stops to one of the `to` edges. Turning back on yourself is
   * allowed but costs a long detour, since a race track can't do it.
   */
  route(from: { stop: Stop; extra: number }[], to: { edge: number; extra: number }[]): Leg | null {
    const goals = new Map(to.map((g) => [g.edge, g.extra]));
    if (!goals.size || !from.length) return null;
    const target = this.nodes[this.edges[to[0]!.edge]!.a]!;
    const ahead = (n: number) => Math.hypot(this.nodes[n]!.x - target.x, this.nodes[n]!.y - target.y) * this.scale * 0.85;
    // A state is an edge and the end it is ridden towards.
    const best = new Map<number, number>();
    const back = new Map<number, number>();
    const heap = new Heap();
    const id = (s: Stop) => s.edge * 2 + (this.edges[s.edge]!.b === s.to ? 1 : 0);
    const starts = new Set<number>();
    for (const f of from) {
      const k = id(f.stop);
      if ((best.get(k) ?? Infinity) <= f.extra) continue;
      best.set(k, f.extra);
      starts.add(k);
      heap.push(k, f.extra + ahead(f.stop.to));
    }
    const done = new Set<number>();
    let finish = -1;
    let least = Infinity;
    while (heap.size) {
      const [k, f] = heap.pop();
      if (f >= least) break;
      if (done.has(k)) continue;
      done.add(k);
      const e = this.edges[k >> 1]!;
      const n = k & 1 ? e.b : e.a;
      const g = best.get(k)!;
      const goal = goals.get(k >> 1);
      if (goal !== undefined && !starts.has(k) && g + goal < least) {
        least = g + goal;
        finish = k;
      }
      const m = k & 1 ? e.a : e.b;
      for (const next of this.links[n]!) {
        const q = this.edges[next]!;
        const o = q.a === n ? q.b : q.a;
        const cost = g + q.cost + this.turnCost(m, n, o);
        const k2 = next * 2 + (q.b === o ? 1 : 0);
        if (cost >= (best.get(k2) ?? Infinity)) continue;
        best.set(k2, cost);
        back.set(k2, k);
        heap.push(k2, cost + ahead(o));
      }
    }
    if (finish < 0) return null;
    const chain: number[] = [];
    for (let k: number | undefined = finish; k !== undefined; k = starts.has(k) ? undefined : back.get(k)) chain.unshift(k);
    const points: GridPoint[] = [];
    const levels: number[] = [];
    let metres = 0;
    chain.forEach((k, i) => {
      const e = this.edges[k >> 1]!;
      const [a, b] = k & 1 ? [e.a, e.b] : [e.b, e.a];
      if (!i) {
        points.push(this.nodes[a]!);
        levels.push(e.level);
      }
      points.push(this.nodes[b]!);
      levels.push(e.level);
      metres += e.len;
    });
    const last = this.edges[finish >> 1]!;
    return { points, levels, metres, end: { edge: finish >> 1, to: finish & 1 ? last.b : last.a } };
  }

  /** Carry on along the road for a distance, as straight as it allows. */
  onward(from: Stop, metres: number) {
    const points: GridPoint[] = [];
    const levels: number[] = [];
    let { to: n } = from;
    let prev = this.edges[from.edge]!.a === n ? this.edges[from.edge]!.b : this.edges[from.edge]!.a;
    const used = new Set([prev, n]);
    while (metres > 0) {
      let pick = -1;
      let straight = 0.35;
      for (const id of this.links[n]!) {
        const e = this.edges[id]!;
        const o = e.a === n ? e.b : e.a;
        const c = this.bend(prev, n, o);
        if (!used.has(o) && c > straight) {
          straight = c;
          pick = id;
        }
      }
      if (pick < 0) break;
      const e = this.edges[pick]!;
      const o = e.a === n ? e.b : e.a;
      points.push(this.nodes[o]!);
      levels.push(e.level);
      metres -= e.len;
      prev = n;
      n = o;
      used.add(o);
    }
    return { points, levels, short: Math.max(0, metres) };
  }

  /** How straight on it is from a through b to c: 1 ahead, 0 a right angle, -1 back. */
  private bend(a: number, b: number, c: number) {
    const [p, q, r] = [this.nodes[a]!, this.nodes[b]!, this.nodes[c]!];
    const [ux, uy, vx, vy] = [q.x - p.x, q.y - p.y, r.x - q.x, r.y - q.y];
    return (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1);
  }
  private turnCost(a: number, b: number, c: number) {
    const k = this.bend(a, b, c);
    return k < -0.75 ? 900 : k < -0.2 ? 120 : k < 0.5 ? 25 : 0;
  }
}

const key = (x: number, y: number, cell: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
function push<K>(map: Map<K, number[]>, k: K, v: number) {
  const list = map.get(k);
  if (list) list.push(v);
  else map.set(k, [v]);
}
/** Where along a-b the point falls nearest, 0 to 1. */
function along(p: GridPoint, a: GridPoint, b: GridPoint) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = dx * dx + dy * dy;
  return d ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / d)) : 0;
}
function cross(a: GridPoint, b: GridPoint, c: GridPoint, d: GridPoint): [number, number] | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [t, u] : null;
}
function forCells(a: GridPoint, b: GridPoint, cell: number, pad: number, fn: (k: string) => void) {
  const x0 = Math.floor((Math.min(a.x, b.x) - pad) / cell);
  const x1 = Math.floor((Math.max(a.x, b.x) + pad) / cell);
  const y0 = Math.floor((Math.min(a.y, b.y) - pad) / cell);
  const y1 = Math.floor((Math.max(a.y, b.y) + pad) / cell);
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) fn(`${x},${y}`);
}

/** Smallest first. */
class Heap {
  private readonly ids: number[] = [];
  private readonly cost: number[] = [];
  get size() {
    return this.ids.length;
  }
  push(id: number, cost: number) {
    let i = this.ids.push(id) - 1;
    this.cost.push(cost);
    while (i) {
      const p = (i - 1) >> 1;
      if (this.cost[p]! <= this.cost[i]!) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop(): [number, number] {
    const out: [number, number] = [this.ids[0]!, this.cost[0]!];
    const id = this.ids.pop()!;
    const c = this.cost.pop()!;
    if (this.ids.length) {
      this.ids[0] = id;
      this.cost[0] = c;
      for (let i = 0; ; ) {
        let m = i;
        for (const k of [2 * i + 1, 2 * i + 2]) if (k < this.ids.length && this.cost[k]! < this.cost[m]!) m = k;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return out;
  }
  private swap(i: number, j: number) {
    [this.ids[i], this.ids[j]] = [this.ids[j]!, this.ids[i]!];
    [this.cost[i], this.cost[j]] = [this.cost[j]!, this.cost[i]!];
  }
}
