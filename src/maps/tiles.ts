import { VectorTile, type VectorTileLayer } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { EXTENT, type GridPoint, ZOOM } from './geo';

// Roads, buildings, parks and water from OpenFreeMap (OpenStreetMap data, no key needed),
// decoded onto the global tile grid.

const TILEJSON = 'https://tiles.openfreemap.org/planet';

export type RoadClass = 'motorway' | 'trunk' | 'primary' | 'secondary' | 'tertiary' | 'minor' | 'service' | 'path';
export interface TileRoad {
  cls: RoadClass;
  /** 0 on the ground, above for bridges, below for tunnels. */
  level: number;
  ramp: boolean;
  line: GridPoint[];
}
export interface TileArea {
  kind: 'green' | 'wood' | 'water' | 'pitch' | 'paved' | 'sand';
  rings: GridPoint[][];
}
export interface TileBuilding {
  /** Metres. The map says 5 where nobody has recorded a height. */
  height: number;
  colour?: string;
  ring: GridPoint[];
}
export interface MapTile {
  x: number;
  y: number;
  roads: TileRoad[];
  rails: { level: number; line: GridPoint[] }[];
  names: { name: string; line: GridPoint[] }[];
  buildings: TileBuilding[];
  areas: TileArea[];
  places: { kind: string; name: string; at: GridPoint }[];
}

const ROADS: Record<string, RoadClass> = {
  motorway: 'motorway', trunk: 'trunk', primary: 'primary', secondary: 'secondary', tertiary: 'tertiary', minor: 'minor', busway: 'service',
  raceway: 'minor', service: 'service', track: 'service', path: 'path',
};
const AREAS: Record<string, TileArea['kind']> = {
  grass: 'green', wood: 'wood', farmland: 'green', sand: 'sand', park: 'green', cemetery: 'green', recreation_ground: 'green', playground: 'green',
  pitch: 'pitch', stadium: 'pitch', track: 'pitch', bus_station: 'paved', railway: 'paved', industrial: 'paved', retail: 'paved', commercial: 'paved',
};

let template: Promise<string> | null = null;
const tileUrl = () => {
  template ??= fetch(TILEJSON)
    .then((r) => {
      if (!r.ok) throw new Error(`map index: HTTP ${r.status}`);
      return r.json() as Promise<{ tiles: string[] }>;
    })
    .then((j) => j.tiles[0]!);
  template.catch(() => (template = null));
  return template;
};

const cache = new Map<string, Promise<MapTile>>();
/** Tiles hold thousands of buildings, so only the latest few stay in memory. The browser keeps the files. */
const KEEP = 24;

export function loadTile(x: number, y: number): Promise<MapTile> {
  const key = `${x}/${y}`;
  let tile = cache.get(key);
  if (tile) {
    cache.delete(key);
    cache.set(key, tile);
    return tile;
  }
  tile = (async () => {
    const url = (await tileUrl()).replace('{z}', String(ZOOM)).replace('{x}', String(x)).replace('{y}', String(y));
    const res = await fetch(url);
    // Open sea has no tile.
    if (res.status === 204 || res.status === 404) return empty(x, y);
    if (!res.ok) throw new Error(`map tile: HTTP ${res.status}`);
    return decode(x, y, await res.arrayBuffer());
  })();
  cache.set(key, tile);
  tile.catch(() => cache.delete(key));
  for (const old of cache.keys()) {
    if (cache.size <= KEEP) break;
    cache.delete(old);
  }
  return tile;
}

/** Every tile touching a box on the grid. */
export function tilesIn(x0: number, y0: number, x1: number, y1: number) {
  const out: [number, number][] = [];
  for (let y = Math.floor(y0 / EXTENT); y <= Math.floor(y1 / EXTENT); y++) for (let x = Math.floor(x0 / EXTENT); x <= Math.floor(x1 / EXTENT); x++) out.push([x, y]);
  return out;
}

const empty = (x: number, y: number): MapTile => ({ x, y, roads: [], rails: [], names: [], buildings: [], areas: [], places: [] });

export function decode(tx: number, ty: number, data: ArrayBuffer): MapTile {
  const tile = empty(tx, ty);
  if (!data.byteLength) return tile;
  const { layers } = new VectorTile(new PbfReader(new Uint8Array(data)));
  const ox = tx * EXTENT;
  const oy = ty * EXTENT;
  const each = (name: string, fn: (props: Record<string, unknown>, lines: GridPoint[][]) => void) => {
    const layer: VectorTileLayer | undefined = layers[name];
    if (!layer) return;
    const k = EXTENT / layer.extent;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      fn(f.properties, f.loadGeometry().map((l) => l.map((p) => ({ x: p.x * k + ox, y: p.y * k + oy }))));
    }
  };
  const level = (p: Record<string, unknown>) => (p.brunnel === 'bridge' ? Math.max(1, Number(p.layer) || 1) : p.brunnel === 'tunnel' ? Math.min(-1, Number(p.layer) || -1) : 0);
  each('transportation', (p, lines) => {
    const cls = ROADS[String(p.class)];
    // Neighbouring tiles overlap a little, so each keeps only the lines inside its own square.
    for (const line of lines.flatMap((l) => clip(l, ox, oy, ox + EXTENT, oy + EXTENT))) {
      if (cls) tile.roads.push({ cls, level: level(p), ramp: !!p.ramp, line });
      else if (p.class === 'rail' || p.class === 'transit') tile.rails.push({ level: level(p), line });
    }
  });
  // Signs are drawn in Latin letters, which the game's font has.
  const latin = (p: Record<string, unknown>) => [p['name:en'], p['name:latin'], p.name].find((n) => typeof n === 'string' && /[A-Za-z0-9]/.test(n)) as string | undefined;
  each('transportation_name', (p, lines) => {
    const name = latin(p);
    if (name && p.class !== 'path') for (const line of lines) tile.names.push({ name, line });
  });
  const inside = (r: GridPoint[]) => {
    // A shape in the overlap belongs to the tile that holds its first corner.
    const a = r[0]!;
    return a.x >= ox && a.y >= oy && a.x < ox + EXTENT && a.y < oy + EXTENT;
  };
  each('building', (p, rings) => {
    const height = Number(p.render_height) || 5;
    if (p.hide_3d) return;
    for (const ring of rings) if (ring.length > 3 && area(ring) > 0 && inside(ring)) tile.buildings.push({ height, colour: typeof p.colour === 'string' ? p.colour : undefined, ring: ring.slice(0, -1) });
  });
  for (const layer of ['landuse', 'landcover', 'park', 'water'])
    each(layer, (p, rings) => {
      const kind = layer === 'water' ? 'water' : layer === 'park' ? 'green' : AREAS[String(p.class)];
      if (kind && p.brunnel !== 'tunnel') tile.areas.push({ kind, rings });
    });
  each('poi', (p, points) => {
    for (const at of points.flat()) if (inside([at])) tile.places.push({ kind: String(p.class), name: latin(p) ?? '', at });
  });
  return tile;
}

/** Signed area: above zero for an outer ring. */
export function area(ring: { x: number; y: number }[]) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += (ring[j]!.x - ring[i]!.x) * (ring[i]!.y + ring[j]!.y);
  return sum / 2;
}

/** The pieces of a line inside a box. */
function clip(line: GridPoint[], x0: number, y0: number, x1: number, y1: number) {
  const out: GridPoint[][] = [];
  let cur: GridPoint[] = [];
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    let t0 = 0;
    let t1 = 1;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    for (const [p, q] of [[-dx, a.x - x0], [dx, x1 - a.x], [-dy, a.y - y0], [dy, y1 - a.y]] as const) {
      if (p === 0) {
        if (q < 0) t0 = 2;
      } else if (p < 0) t0 = Math.max(t0, q / p);
      else t1 = Math.min(t1, q / p);
    }
    if (t0 >= t1) {
      if (cur.length > 1) out.push(cur);
      cur = [];
      continue;
    }
    const at = (t: number) => (t === 0 ? a : t === 1 ? b : { x: a.x + dx * t, y: a.y + dy * t });
    if (t0 > 0 || !cur.length) {
      if (cur.length > 1) out.push(cur);
      cur = [at(t0)];
    }
    cur.push(at(t1));
    if (t1 < 1) {
      out.push(cur);
      cur = [];
    }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}
