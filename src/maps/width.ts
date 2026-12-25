import { NARROWEST, WIDEST, WIDTH_GAP } from '../sim/custom';
import { STREET_SHOULDER } from '../sim/track';
import type { Frame } from './geo';
import type { MapTile, RoadClass } from './tiles';

// How wide the real street is. The map draws roads as lines without a width, so it is worked out from
// the kind of road, the second line where the two directions are apart, and the buildings facing each other.

interface Pt {
  x: number;
  z: number;
}
/** Half the usual width of the asphalt for each kind of road, metres. */
const HALF: Partial<Record<RoadClass, number>> = { motorway: 7.5, trunk: 7, primary: 6.5, secondary: 5.6, tertiary: 4.6, minor: 3.9 };
/** Kinds of road whose two directions are often drawn apart. */
const SPLIT = new Set<RoadClass>(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);
/** Half of one direction, where the two are drawn apart. */
const CARRIAGEWAY = 4;
/** Room a footpath needs, metres. */
const FOOTPATH = 1.2;
const CELL = 50;

interface Seg {
  cls: RoadClass;
  level: number;
  a: Pt;
  b: Pt;
}

/** The roads around a line, and which of them run along it. */
export class Beside {
  private readonly cells = new Map<string, Seg[]>();
  constructor(tiles: MapTile[], frame: Frame) {
    for (const t of tiles)
      for (const r of t.roads) {
        if (!HALF[r.cls] || r.ramp) continue;
        for (let i = 0; i + 1 < r.line.length; i++) {
          const a = { x: frame.x(r.line[i]!.x), z: frame.z(r.line[i]!.y) };
          const b = { x: frame.x(r.line[i + 1]!.x), z: frame.z(r.line[i + 1]!.y) };
          const seg = { cls: r.cls, level: r.level, a, b };
          for (let x = Math.floor(Math.min(a.x, b.x) / CELL); x <= Math.max(a.x, b.x) / CELL; x++)
            for (let z = Math.floor(Math.min(a.z, b.z) / CELL); z <= Math.max(a.z, b.z) / CELL; z++) {
              const k = `${x},${z}`;
              const list = this.cells.get(k);
              if (list) list.push(seg);
              else this.cells.set(k, [seg]);
            }
        }
      }
  }

  /** Roads running our way at a point, with how far to the right of it each lies. */
  at(p: Pt, hx: number, hz: number, reach: number): { cls: RoadClass; level: number; x: number }[] {
    const out: { cls: RoadClass; level: number; x: number }[] = [];
    const cx = Math.floor(p.x / CELL);
    const cz = Math.floor(p.z / CELL);
    const seen = new Set<Seg>();
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const s of this.cells.get(`${cx + dx},${cz + dz}`) ?? []) {
          if (seen.has(s)) continue;
          seen.add(s);
          const [ux, uz] = [s.b.x - s.a.x, s.b.z - s.a.z];
          const len = Math.hypot(ux, uz) || 1;
          const cos = (ux * hx + uz * hz) / len;
          if (Math.abs(cos) < 0.94) continue;
          // Where the line straight across the road meets it.
          const t = ((p.x - s.a.x) * hx + (p.z - s.a.z) * hz) / (ux * hx + uz * hz);
          if (t < -0.02 || t > 1.02) continue;
          const x = (s.a.x + ux * t - p.x) * -hz + (s.a.z + uz * t - p.z) * hx;
          if (Math.abs(x) <= reach) out.push({ cls: s.cls, level: s.level, x });
        }
    return out;
  }
}

const heading = (line: Pt[], i: number) => {
  const a = line[Math.max(0, i - 5)]!;
  const b = line[Math.min(line.length - 1, i + 5)]!;
  const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return [(b.x - a.x) / l, (b.z - a.z) / l] as const;
};
const middle = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;

/** Moves a one-metre line to the middle of a street whose two directions are drawn apart. */
export function centred(line: Pt[], beside: Beside): Pt[] {
  const STEP = 10;
  const raw: number[] = [];
  for (let i = 0; i < line.length; i += STEP) {
    const [hx, hz] = heading(line, i);
    const near = beside.at(line[i]!, hx, hz, 24);
    const own = near.reduce<(typeof near)[number] | null>((a, b) => (!a || Math.abs(b.x) < Math.abs(a.x) ? b : a), null);
    const twin = own && Math.abs(own.x) < 3 && SPLIT.has(own.cls) ? near.filter((r) => r.cls === own.cls && r.level === own.level && Math.abs(r.x - own.x) > 5).sort((a, b) => Math.abs(a.x) - Math.abs(b.x))[0] : undefined;
    raw.push(twin ? twin.x / 2 : 0);
  }
  // It must hold for a while, and come and go gently.
  const firm = raw.map((_, i) => middle(raw.slice(Math.max(0, i - 6), i + 7)));
  const soft = firm.map((_, i) => {
    const part = firm.slice(Math.max(0, i - 5), i + 6);
    return part.reduce((a, b) => a + b, 0) / part.length;
  });
  return line.map((p, i) => {
    const k = i / STEP;
    const a = soft[Math.floor(k)]!;
    const x = a + ((soft[Math.floor(k) + 1] ?? a) - a) * (k - Math.floor(k));
    const [hx, hz] = heading(line, i);
    return { x: p.x - hz * x, z: p.z + hx * x };
  });
}

/** Half the width of the road in centimetres, one every WIDTH_GAP along a one-metre line. */
export function widthsAlong(line: Pt[], tiles: MapTile[], frame: Frame, beside: Beside): number[] {
  const STEP = 10;
  const rows = Math.ceil(line.length / STEP) + 1;
  const room = { [-1]: new Array<number>(rows).fill(Infinity), 1: new Array<number>(rows).fill(Infinity) } as Record<-1 | 1, number[]>;
  measureRoom(line, tiles, frame, room, STEP);
  const want: number[] = [];
  let last = HALF.tertiary!;
  for (let k = 0; k < rows; k++) {
    const i = Math.min(line.length - 1, k * STEP);
    const [hx, hz] = heading(line, i);
    const near = beside.at(line[i]!, hx, hz, 16);
    const main = near.reduce<(typeof near)[number] | null>((a, b) => (!a || Math.abs(b.x) - HALF[b.cls]! < Math.abs(a.x) - HALF[a.cls]! ? b : a), null);
    // On a rounded corner no road runs our way: keep the width we came with.
    if (main) {
      const same = near.filter((r) => r.cls === main.cls && r.level === main.level).map((r) => r.x);
      const [lo, hi] = [Math.min(...same), Math.max(...same)];
      last = SPLIT.has(main.cls) && lo < -2 && hi > 2 ? Math.max(-lo, hi) + CARRIAGEWAY : HALF[main.cls]!;
    }
    const side = (d: -1 | 1) => {
      const part = room[d].slice(Math.max(0, k - 4), k + 5).sort((a, b) => a - b);
      return part[Math.floor(part.length / 4)]!;
    };
    const gap = Math.min(side(-1), side(1)) - STREET_SHOULDER - FOOTPATH;
    // Broad gaps between the fronts mean a broader road than its kind suggests, within reason.
    want.push(Math.max(NARROWEST, Math.min(WIDEST, gap, last + (Number.isFinite(gap) ? Math.max(0, Math.min(1.2, (gap - last) * 0.3)) : 0))));
  }
  const firm = want.map((_, i) => middle(want.slice(Math.max(0, i - 4), i + 5)));
  // Narrow gently, a metre in thirty, so nobody meets a wall.
  const most = STEP / 30;
  for (let i = 1; i < rows; i++) firm[i] = Math.min(firm[i]!, firm[i - 1]! + most);
  for (let i = rows - 2; i >= 0; i--) firm[i] = Math.min(firm[i]!, firm[i + 1]! + most);
  const out: number[] = [];
  for (let s = 0; s < line.length + WIDTH_GAP; s += WIDTH_GAP) out.push(Math.round(firm[Math.min(rows - 1, s / STEP)]! * 100));
  return out;
}

/** Where the pillars of a raised railway stand, when it runs along the middle of a broad road. */
export function postsAlong(line: Pt[], tiles: MapTile[], frame: Frame, widths: number[]): number[] {
  const GAP = 28;
  const rails = tiles.flatMap((t) => t.rails.filter((r) => r.level > 0).map((r) => r.line.map((p) => ({ x: frame.x(p.x), z: frame.z(p.y) }))));
  const out: number[] = [];
  // None by the start, where riders line up.
  for (let s = 90; s < line.length - 20; s += GAP) {
    if (widths[Math.floor(s / WIDTH_GAP)]! < 650) continue;
    const p = line[s]!;
    const [hx, hz] = heading(line, s);
    // Each direction has its own track: the pillars stand between the two.
    const sides: number[] = [];
    for (const r of rails)
      for (let i = 0; i + 1 < r.length; i++) {
        const [a, b] = [r[i]!, r[i + 1]!];
        const den = (b.x - a.x) * hx + (b.z - a.z) * hz;
        const t = ((p.x - a.x) * hx + (p.z - a.z) * hz) / den;
        if (!(t >= 0 && t <= 1) || Math.abs(den) < 0.8 * Math.hypot(b.x - a.x, b.z - a.z)) continue;
        const x = (a.x + (b.x - a.x) * t - p.x) * -hz + (a.z + (b.z - a.z) * t - p.z) * hx;
        if (Math.abs(x) < 9) sides.push(x);
      }
    if (sides.length && Math.abs((Math.min(...sides) + Math.max(...sides)) / 2) < 3.5) out.push(s);
  }
  return out;
}

/** How far the nearest building stands from the middle of the road, on each side of every row. */
function measureRoom(line: Pt[], tiles: MapTile[], frame: Frame, room: Record<-1 | 1, number[]>, step: number) {
  const REACH = 26;
  const cells = new Map<string, number[]>();
  for (let i = 0; i < line.length; i += 3) {
    const k = `${Math.floor(line[i]!.x / REACH)},${Math.floor(line[i]!.z / REACH)}`;
    const list = cells.get(k);
    if (list) list.push(i);
    else cells.set(k, [i]);
  }
  const look = (x: number, z: number) => {
    let best = REACH ** 2;
    let at = -1;
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const i of cells.get(`${Math.floor(x / REACH) + dx},${Math.floor(z / REACH) + dz}`) ?? []) {
          const d = (line[i]!.x - x) ** 2 + (line[i]!.z - z) ** 2;
          if (d < best) {
            best = d;
            at = i;
          }
        }
    if (at < 0) return;
    const [hx, hz] = heading(line, at);
    const side = (x - line[at]!.x) * -hz + (z - line[at]!.z) * hx < 0 ? -1 : 1;
    const row = Math.floor(at / step);
    const d = Math.sqrt(best);
    // Anything standing on the line itself is where a corner was rounded.
    if (d > 3) room[side][row] = Math.min(room[side][row]!, d);
  };
  for (const t of tiles)
    for (const b of t.buildings) {
      const ring = b.ring.map((p) => ({ x: frame.x(p.x), z: frame.z(p.y) }));
      ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length]!;
        const n = Math.min(15, Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / 5));
        for (let k = 0; k < n; k++) look(p.x + ((q.x - p.x) * k) / n, p.z + ((q.z - p.z) * k) / n);
      });
    }
}
