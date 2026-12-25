import type { Track } from '../sim/track';
import type { CustomTrack } from '../sim/custom';
import { Frame, gridScale } from './geo';
import type { PhotoFronts } from './photos';
import { area, loadTile, type MapTile, type RoadClass, type TileArea, tilesIn } from './tiles';

// What stands along a real road: buildings, side streets, parks, water, railway lines and shops,
// in the track's own metres.

export interface Spot {
  x: number;
  z: number;
}
export interface Building {
  ring: Spot[];
  height: number;
  known: boolean;
  colour?: string;
}
/** The corners in the order that makes every wall face outwards. */
export function outward<T extends Spot>(ring: T[]): T[] {
  const sum = ring.reduce((n, p, i) => n + p.x * ring[(i + 1) % ring.length]!.z - ring[(i + 1) % ring.length]!.x * p.z, 0);
  return sum > 0 ? [...ring].reverse() : ring;
}
export interface Surroundings {
  buildings: Building[];
  roads: { line: Spot[]; width: number; level: number; cls: RoadClass }[];
  rails: { line: Spot[]; level: number }[];
  areas: { kind: TileArea['kind']; rings: Spot[][] }[];
  shops: { kind: string; name: string; x: number; z: number }[];
  streets: [number, string][];
  /** Real pictures of the buildings, where there are any. */
  photos?: PhotoFronts | null;
  /** Whether this is South Asia, where buildings, signs and streets have their own look. */
  southAsia: boolean;
}

const WIDTH: Record<RoadClass, number> = { motorway: 16, trunk: 14, primary: 13, secondary: 11, tertiary: 9, minor: 6.5, service: 4, path: 2 };
/** How far from the road the map is used, metres. */
export const CORRIDOR = 230;

/** Quick answers to "how far is this from the road, and where along it?" */
export class RoadIndex {
  private readonly cells = new Map<string, number[]>();
  private static readonly CELL = 80;
  constructor(readonly track: Track) {
    for (let s = 0; s < track.length; s += 8) {
      const p = track.samples[s]!;
      const k = this.key(p.px, p.pz);
      const list = this.cells.get(k);
      if (list) list.push(s);
      else this.cells.set(k, [s]);
    }
  }
  private key(x: number, z: number) {
    return `${Math.floor(x / RoadIndex.CELL)},${Math.floor(z / RoadIndex.CELL)}`;
  }
  /** The nearest point of the road, or null when it is further than `reach`. `x` is metres right of its centre. */
  find(x: number, z: number, reach: number): { s: number; x: number; d: number } | null {
    const c = RoadIndex.CELL;
    const r = Math.ceil(reach / c);
    const cx = Math.floor(x / c);
    const cz = Math.floor(z / c);
    let best = (reach + 8) ** 2;
    let at = -1;
    for (let dx = -r; dx <= r; dx++)
      for (let dz = -r; dz <= r; dz++) {
        const list = this.cells.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (const s of list) {
          const p = this.track.samples[s]!;
          const d = (p.px - x) ** 2 + (p.pz - z) ** 2;
          if (d < best) {
            best = d;
            at = s;
          }
        }
      }
    if (at < 0) return null;
    for (let s = Math.max(0, at - 7); s <= Math.min(this.track.length, at + 7); s++) {
      const p = this.track.samples[s]!;
      const d = (p.px - x) ** 2 + (p.pz - z) ** 2;
      if (d < best) {
        best = d;
        at = s;
      }
    }
    const p = this.track.samples[at]!;
    const d = Math.sqrt(best);
    if (d > reach) return null;
    const side = (x - p.px) * -p.hz + (z - p.pz) * p.hx;
    return { s: at, x: side < 0 ? -d : d, d };
  }
}

export async function surroundingsOf(def: CustomTrack, track: Track): Promise<Surroundings> {
  const frame = new Frame(def.origin);
  const want = new Map<string, [number, number]>();
  const pad = CORRIDOR / gridScale(def.origin.lat);
  for (let s = 0; s <= track.length; s += 100) {
    const p = track.sample(s);
    const g = frame.toGrid(p.px, p.pz);
    for (const t of tilesIn(g.x - pad, g.y - pad, g.x + pad, g.y + pad)) want.set(t.join('/'), t);
  }
  const tiles = await Promise.all([...want.values()].map(([x, y]) => loadTile(x, y)));
  return collect(tiles, frame, track, def);
}

function collect(tiles: MapTile[], frame: Frame, track: Track, def: CustomTrack): Surroundings {
  const { lng, lat } = def.origin;
  const near = new RoadIndex(track);
  const out: Surroundings = { buildings: [], roads: [], rails: [], areas: [], shops: [], streets: def.streets, southAsia: lng > 60 && lng < 97 && lat > 5 && lat < 37 };
  const spot = (p: { x: number; y: number }): Spot => ({ x: frame.x(p.x), z: frame.z(p.y) });
  const close = (line: Spot[], reach = CORRIDOR) =>
    line.some((p, i) => {
      const q = line[i + 1];
      if (near.find(p.x, p.z, reach)) return true;
      if (!q) return false;
      const n = Math.floor(Math.hypot(q.x - p.x, q.z - p.z) / 150);
      for (let k = 1; k <= n; k++) if (near.find(p.x + ((q.x - p.x) * k) / (n + 1), p.z + ((q.z - p.z) * k) / (n + 1), reach)) return true;
      return false;
    });
  for (const t of tiles) {
    for (const b of t.buildings) {
      const ring = b.ring.map(spot);
      if (Math.abs(area(b.ring)) * frame.scale ** 2 < 14 || !near.find(ring[0]!.x, ring[0]!.z, CORRIDOR)) continue;
      out.buildings.push({ ring, height: b.height, known: b.height !== 5, colour: b.colour });
    }
    for (const r of t.roads) {
      const line = r.line.map(spot);
      if (close(line)) out.roads.push({ line, width: WIDTH[r.cls] * (r.ramp ? 0.6 : 1), level: r.level, cls: r.cls });
    }
    for (const r of t.rails) {
      const line = r.line.map(spot);
      if (r.level >= 0 && close(line)) out.rails.push({ line, level: r.level });
    }
    for (const a of t.areas) out.areas.push({ kind: a.kind, rings: a.rings.map((r) => r.map(spot)) });
    for (const p of t.places) {
      const at = spot(p.at);
      if (near.find(at.x, at.z, 60)) out.shops.push({ kind: p.kind, name: p.name, ...at });
    }
  }
  return out;
}
