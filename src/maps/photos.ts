import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import type { CustomTrack } from '../sim/custom';
import type { Track } from '../sim/track';
import { Frame } from './geo';
import { type Building, outward, RoadIndex, type Spot, type Surroundings } from './surroundings';

// The real fronts of the buildings, from street photos on Mapillary (CC BY-SA). Each photo comes with where
// it was taken from and what each part of it shows, so the wall of a building on the map can be found in
// it, straightened, and pieced together without the trees and traffic in the way.

const API = 'https://graph.mapillary.com';
/** Without a token the street look does without photos. Players can see it, as Mapillary intends for client tokens. */
const TOKEN = import.meta.env.VITE_MAPILLARY_TOKEN as string | undefined;
export const photosOn = () => !!TOKEN;

/** Metres of wall that take their picture from the same photo. */
const PIECE = 7;
/** Buildings further back than this from the road's edge keep a drawn front. */
const DEEP = 22;
/** Older photos don't come with marks for what each part shows, so trees and cars would end up on the walls. */
const SINCE = '2021-01-01T00:00:00Z';
/** The most photos one track may load. */
const MOST = 230;
const PAGE = 2048;

export interface PhotoPiece {
  /** Where along the wall it starts and ends, 0 to 1. */
  t0: number;
  t1: number;
  /** Metres of wall it covers, from the ground up. */
  height: number;
  page: number;
  /** Left, bottom, right, top in the page. */
  uv: [number, number, number, number];
}
export interface PhotoFronts {
  pages: HTMLCanvasElement[];
  fronts: Map<Building, { height?: number; paint?: string; walls: Map<number, PhotoPiece[]> }>;
  /** Share of the wanted wall that has a real picture. */
  share: number;
  photos: number;
}

interface Shot {
  id: string;
  /** Where the camera was, game metres. */
  x: number;
  z: number;
  s: number;
  /** Metres right of the middle of the road. */
  off: number;
  rotation: number[];
  focal: number;
  k1: number;
  k2: number;
  aspect: number;
  worth: number;
  year: number;
  sequence: string;
}
interface Loaded {
  shot: Shot;
  data: Uint8ClampedArray;
  w: number;
  h: number;
  /** What hides the wall (1) and where the sky is (2). */
  mask: Uint8Array;
  mw: number;
  mh: number;
  gain: number;
  /** How crisp it is: night and moving pictures blur. */
  crisp: number;
}
interface Ready {
  p: Piece;
  pic: ImageData;
  height: number;
  share: number;
}
interface Piece {
  b: Building;
  wall: number;
  t0: number;
  t1: number;
  a: Spot;
  c: Spot;
  s: number;
  /** A viaduct divides the road here. */
  split: boolean;
  /** Which side of the road it is on. */
  side: number;
  ground: number;
  width: number;
  best: { shot: Shot; score: number }[];
}

const get = async (path: string, params: Record<string, string>) => {
  const res = await fetch(`${API}/${path}?${new URLSearchParams({ ...params, access_token: TOKEN! })}`);
  if (!res.ok) throw new Error(`street photos: HTTP ${res.status}`);
  return res.json();
};
/** Runs jobs a few at a time. One that fails is left out. */
async function each<T, R>(items: T[], atOnce: number, job: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: atOnce }, async () => {
    while (next < items.length) {
      const item = items[next++]!;
      try {
        out.push(await job(item));
      } catch (err) {
        console.warn(err);
      }
    }
  }));
  return out;
}

export async function photoFronts(def: Pick<CustomTrack, 'origin'>, track: Track, map: Surroundings, opts: { small: boolean; say?: (share: number) => void }): Promise<PhotoFronts | null> {
  if (!TOKEN || !map.buildings.length) return null;
  const near = new RoadIndex(track);
  const pieces = wallsToFill(track, map, near);
  if (!pieces.length) return null;
  const shots = await findShots(new Frame(def.origin), track, near);
  if (!shots.length) return null;
  opts.say?.(0.15);
  const wanted = choose(pieces, shots, map, track);
  let done = 0;
  const loaded = new Map<string, Loaded>();
  await each(chunk(wanted, 10), 5, async (group) => {
    const info = await get('', { ids: group.map((g) => g.id).join(','), fields: `thumb_1024_url,detections.value,detections.geometry` });
    await each(group, 5, async (shot) => {
      const it = info[shot.id];
      const url = it?.thumb_1024_url;
      const parts: { value: string; geometry: string }[] = it?.detections?.data ?? [];
      if (url && parts.some((p) => p.value.includes('building'))) loaded.set(shot.id, await load(shot, url, parts));
      opts.say?.(0.15 + (0.65 * ++done) / wanted.length);
    });
  });
  return paint(pieces, loaded, track, opts);
}
const chunk = <T>(v: T[], n: number) => Array.from({ length: Math.ceil(v.length / n) }, (_, i) => v.slice(i * n, i * n + n));

// ---------- Which walls ----------

function wallsToFill(track: Track, map: Surroundings, near: RoadIndex): Piece[] {
  const out: Piece[] = [];
  for (const b of map.buildings) {
    const ring = outward(b.ring);
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]!;
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      if (len < 1.5) return;
      const hit = near.find((p.x + q.x) / 2, (p.z + q.z) / 2, 40);
      if (!hit || hit.d > track.edge(hit.s) + DEEP) return;
      const road = track.samples[hit.s]!;
      // Walls that can be seen from the road
      const [nx, nz] = [-(q.z - p.z) / len, (q.x - p.x) / len];
      const facing = (nx * (road.px - (p.x + q.x) / 2) + nz * (road.pz - (p.z + q.z) / 2)) / hit.d;
      if (facing < 0.25) return;
      const n = Math.max(1, Math.round(len / PIECE));
      for (let k = 0; k < n; k++) {
        const at = (t: number) => ({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t });
        out.push({ b, wall: i, t0: k / n, t1: (k + 1) / n, a: at(k / n), c: at((k + 1) / n), s: hit.s, split: false, side: Math.sign(hit.x), ground: road.py, width: len / n, best: [] });
      }
    });
  }
  return out;
}

// ---------- Which photos ----------

async function findShots(frame: Frame, track: Track, near: RoadIndex): Promise<Shot[]> {
  const boxes: string[] = [];
  const STEP = 90;
  for (let s = STEP / 2; s < track.length + STEP / 2; s += STEP) {
    const p = track.sample(s);
    const a = frame.toLngLat(p.px + 60, p.pz - 60);
    const b = frame.toLngLat(p.px - 60, p.pz + 60);
    boxes.push([a.lng, a.lat, b.lng, b.lat].map((v) => v.toFixed(6)).join(','));
  }
  const found = new Map<string, Shot>();
  const now = Date.now();
  await each(boxes, 8, async (bbox) => {
    const { data } = await get('images', { bbox, limit: '1000', start_captured_at: SINCE, fields: 'id,captured_at,computed_geometry,computed_rotation,camera_parameters,camera_type,width,height,quality_score,sequence' });
    for (const d of data) {
      if (found.has(d.id) || !d.computed_geometry || !d.computed_rotation || !d.camera_parameters || d.camera_type !== 'perspective') continue;
      const [lng, lat] = d.computed_geometry.coordinates;
      const at = frame.at({ lng, lat });
      const hit = near.find(at.x, at.z, 16);
      if (!hit) continue;
      // Daylight only, by the sun where the photo was taken.
      const hour = (d.captured_at / 3.6e6 + lng / 15) % 24;
      if (hour < 7 || hour > 17.6) continue;
      const age = (now - d.captured_at) / 3.15e10;
      const [focal, k1 = 0, k2 = 0] = d.camera_parameters;
      // The camera must be close to level.
      const r = turned(d.computed_rotation);
      if (Math.abs(r[8]!) > 0.3 || Math.abs(r[2]!) > 0.25) continue;
      found.set(d.id, {
        id: d.id, x: at.x, z: at.z, s: hit.s, off: hit.x, rotation: r, focal, k1, k2, aspect: d.width / d.height, sequence: d.sequence,
        year: d.captured_at / 3.156e10,
        worth: (1 / (1 + age * 0.3)) * (0.5 + (d.quality_score ?? 0.4)),
      });
    }
  });
  return [...found.values()];
}

/** A turn written as an axis times an angle, as three rows: east, north and up to right, down and ahead. */
function turned([x, y, z]: number[]) {
  const t = Math.hypot(x!, y!, z!) || 1e-9;
  const [a, b, c] = [x! / t, y! / t, z! / t];
  const [s, k] = [Math.sin(t), 1 - Math.cos(t)];
  const q = 1 - k;
  return [q + a * a * k, a * b * k - c * s, a * c * k + b * s, a * b * k + c * s, q + b * b * k, b * c * k - a * s, a * c * k - b * s, b * c * k + a * s, q + c * c * k];
}
/** Height of a camera on a car or in a hand, above the road. */
const EYE = 1.5;
/** Where a point shows in a photo, 0 to 1 across and down. Leaves NaN when it doesn't. */
const seen = { u: 0, v: 0, depth: 0 };
function project(c: Shot, x: number, up: number, z: number) {
  const [e, n, h] = [c.x - x, z - c.z, up - EYE];
  const r = c.rotation;
  const depth = r[6]! * e + r[7]! * n + r[8]! * h;
  seen.depth = depth;
  if (depth < 0.8) return false;
  const u = (r[0]! * e + r[1]! * n + r[2]! * h) / depth;
  const v = (r[3]! * e + r[4]! * n + r[5]! * h) / depth;
  const rr = u * u + v * v;
  if (rr > 1.6) return false;
  const k = c.focal * (1 + c.k1 * rr + c.k2 * rr * rr);
  // Lengths in a photo are in units of its longer side.
  seen.u = 0.5 + (c.aspect >= 1 ? u * k : (u * k) / c.aspect);
  seen.v = 0.5 + (c.aspect >= 1 ? v * k * c.aspect : v * k);
  return seen.u > 0.01 && seen.u < 0.99;
}

function choose(pieces: Piece[], shots: Shot[], { buildings, rails }: Surroundings, track: Track): Shot[] {
  const bySpot = new Map<number, Shot[]>();
  for (const c of shots) {
    const k = Math.floor(c.s / 20);
    const list = bySpot.get(k);
    if (list) list.push(c);
    else bySpot.set(k, [c]);
  }
  const blocks = walls(buildings);
  // Pillars and fences in the middle of the road hide the far side.
  const split = (s: number) => rails.some((r) => r.level > 0 && r.line.some((q) => Math.hypot(q.x - track.samples[s]!.px, q.z - track.samples[s]!.pz) < 40));
  const divided = new Map<number, boolean>();
  const across = (s: number) => {
    const k = Math.floor(s / 40);
    let v = divided.get(k);
    if (v === undefined) divided.set(k, (v = split(Math.min(track.length, k * 40 + 20))));
    return v;
  };
  for (const p of pieces) {
    const [mx, mz] = [(p.a.x + p.c.x) / 2, (p.a.z + p.c.z) / 2];
    const [nx, nz] = [-(p.c.z - p.a.z) / p.width, (p.c.x - p.a.x) / p.width];
    p.split = across(p.s);
    for (let k = Math.floor(p.s / 20) - 2; k <= Math.floor(p.s / 20) + 2; k++)
      for (const shot of bySpot.get(k) ?? []) {
        const [dx, dz] = [shot.x - mx, shot.z - mz];
        const d = Math.hypot(dx, dz);
        const front = dx * nx + dz * nz;
        if (d > 38 || front < 2.2) continue;
        const cos = front / d;
        if (cos < 0.2) continue;
        let inside = 0;
        for (const q of [p.a, p.c, { x: mx, z: mz }]) for (const up of [0.8, 6]) if (project(shot, q.x, up, q.z) && seen.v > 0 && seen.v < 1) inside++;
        if (inside < 4) continue;
        const score = (shot.worth * shot.focal * Math.pow(cos, 0.8) * (inside / 6) ** 2 * (shot.off * p.side < -0.8 ? (p.split ? 0.12 : 0.6) : 1)) / Math.max(7, d);
        p.best.push({ shot, score });
      }
    p.best.sort((a, b) => b.score - a.score);
    const { year } = p.best[0]?.shot ?? { year: 0 };
    // Several views, so what hides a wall in one is out of the way in another, from about the same time.
    const rides = new Map<string, number>();
    p.best = p.best.filter(({ shot }) => {
      if (Math.abs(shot.year - year) > 1.5) return false;
      const n = rides.get(shot.sequence) ?? 0;
      rides.set(shot.sequence, n + 1);
      return n < 6;
    }).slice(0, 14).filter(({ shot }) => !hidden(blocks, shot, mx + nx * 0.4, mz + nz * 0.4)).slice(0, 8);
  }
  // Photos that serve many walls come first.
  const use = new Map<Shot, number>();
  for (const p of pieces) p.best.forEach(({ shot }, i) => use.set(shot, (use.get(shot) ?? 0) + p.width / (i + 1)));
  const picked = new Set([...use].sort((a, b) => b[1] - a[1]).slice(0, MOST).map(([c]) => c));
  for (const p of pieces) p.best = p.best.filter(({ shot }) => picked.has(shot));
  return [...picked];
}

type Walls = Map<string, [Spot, Spot][]>;
function walls(buildings: Building[]): Walls {
  const out: Walls = new Map();
  for (const { ring } of buildings)
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      for (let x = Math.floor(Math.min(a.x, b.x) / 20); x <= Math.max(a.x, b.x) / 20; x++)
        for (let z = Math.floor(Math.min(a.z, b.z) / 20); z <= Math.max(a.z, b.z) / 20; z++) {
          const k = `${x},${z}`;
          const list = out.get(k);
          if (list) list.push([a, b]);
          else out.set(k, [[a, b]]);
        }
    });
  return out;
}
/** Whether another building stands between a camera and a wall. */
function hidden(blocks: Walls, from: Spot, x: number, z: number) {
  const [dx, dz] = [x - from.x, z - from.z];
  for (let cx = Math.floor(Math.min(x, from.x) / 20); cx <= Math.max(x, from.x) / 20; cx++)
    for (let cz = Math.floor(Math.min(z, from.z) / 20); cz <= Math.max(z, from.z) / 20; cz++)
      for (const [a, b] of blocks.get(`${cx},${cz}`) ?? []) {
        const [ex, ez] = [b.x - a.x, b.z - a.z];
        const den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-6) continue;
        const t = ((a.x - from.x) * ez - (a.z - from.z) * ex) / den;
        const u = ((a.x - from.x) * dz - (a.z - from.z) * dx) / den;
        if (t > 0.15 && t < 1 && u > 0 && u < 1) return true;
      }
  return false;
}

// ---------- Reading a photo ----------

/** Parts of a photo that hide a wall. */
const HIDES = /vegetation|vehicle|human|animal|bridge|tunnel|ego|car-mount|void--dynamic|traffic-light|banner|terrain|flat--(road|sidewalk)/;

async function load(shot: Shot, url: string, parts: { value: string; geometry: string }[]): Promise<Loaded> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`street photo: HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob());
  const c = document.createElement('canvas');
  [c.width, c.height] = [bmp.width, bmp.height];
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0);
  const { data } = g.getImageData(0, 0, c.width, c.height);
  const [w, h] = [c.width, c.height];
  bmp.close();
  const mw = 512;
  const mh = Math.round((512 * h) / w);
  const m = document.createElement('canvas');
  [m.width, m.height] = [mw, mh];
  const q = m.getContext('2d', { willReadFrequently: true })!;
  const fill = (test: (v: string) => boolean, colour: string, grow: number) => {
    q.fillStyle = q.strokeStyle = colour;
    q.lineWidth = grow;
    for (const p of parts) {
      if (!test(p.value)) continue;
      const { layers } = new VectorTile(new PbfReader(Uint8Array.from(atob(p.geometry), (ch) => ch.charCodeAt(0))));
      const layer = Object.values(layers)[0];
      if (!layer) continue;
      q.beginPath();
      for (const line of layer.feature(0).loadGeometry()) {
        line.forEach((v, i) => (i ? q.lineTo((v.x / layer.extent) * mw, (v.y / layer.extent) * mh) : q.moveTo((v.x / layer.extent) * mw, (v.y / layer.extent) * mh)));
        q.closePath();
      }
      q.fill('evenodd');
      if (grow) q.stroke();
    }
  };
  fill((v) => v === 'nature--sky', '#0000ff', 7);
  fill((v) => HIDES.test(v), '#ff0000', 5);
  const px = q.getImageData(0, 0, mw, mh).data;
  const mask = new Uint8Array(mw * mh);
  let sum = 0;
  let n = 0;
  for (let i = 0; i < mask.length; i++) {
    mask[i] = px[i * 4]! > 100 ? 1 : px[i * 4 + 2]! > 100 ? 2 : 0;
    if (mask[i] || i % 7) continue;
    const j = (Math.floor(((i / mw) | 0) * (h / mh)) * w + Math.floor((i % mw) * (w / mw))) * 4;
    sum += data[j]! * 0.3 + data[j + 1]! * 0.59 + data[j + 2]! * 0.11;
    n++;
  }
  const light = n ? sum / n : 0;
  // Dark pictures are brightened a little; night pictures are no use.
  let edges = 0;
  for (let y = Math.floor(h * 0.2); y < h * 0.6; y += 3) for (let x = 2; x < w - 2; x += 3) edges += Math.abs(data[(y * w + x + 1) * 4 + 1]! - data[(y * w + x - 1) * 4 + 1]!) > 24 ? 1 : 0;
  return { crisp: edges / ((h * 0.4 * w) / 9), shot, data, w, h, mask, mw, mh, gain: light < 42 ? 0 : Math.max(0.8, Math.min(1.7, 112 / light)) };
}

// ---------- Straightening ----------

const maskAt = (p: Loaded) => p.mask[Math.min(p.mh - 1, Math.floor(seen.v * p.mh)) * p.mw + Math.min(p.mw - 1, Math.floor(seen.u * p.mw))]!;

/** The height of a building where it meets the sky, or null when no photo shows it. */
function roofline(p: Piece, loaded: Map<string, Loaded>): { top: number; sure: boolean } | null {
  const tops: number[] = [];
  let least = 0;
  for (const { shot } of p.best) {
    const pic = loaded.get(shot.id);
    if (!pic?.gain) continue;
    for (const t of [0.2, 0.5, 0.8]) {
      const [x, z] = [p.a.x + (p.c.x - p.a.x) * t, p.a.z + (p.c.z - p.a.z) * t];
      let clear = 0;
      for (let up = 2; up < 40; up += 0.4) {
        if (!project(shot, x, up, z) || seen.v < 0.01 || seen.v > 0.99) break;
        const what = maskAt(pic);
        if (what === 1) break;
        if (what === 2) {
          if (clear > 1) tops.push(up);
          break;
        }
        clear++;
        if (clear > 3) least = Math.max(least, Math.min(up, 26));
      }
    }
  }
  if (tops.length < 2) return least > 4 ? { top: least, sure: false } : null;
  tops.sort((a, b) => a - b);
  return { top: tops[tops.length >> 1]!, sure: true };
}

const breathe = () => new Promise((r) => setTimeout(r));

async function paint(pieces: Piece[], loaded: Map<string, Loaded>, track: Track, opts: { small: boolean; say?: (share: number) => void }): Promise<PhotoFronts> {
  const out: PhotoFronts = { pages: [], fronts: new Map(), share: 0, photos: loaded.size };
  const byBuilding = new Map<Building, Piece[]>();
  for (const p of pieces) {
    const list = byBuilding.get(p.b);
    if (list) list.push(p);
    else byBuilding.set(p.b, [p]);
  }
  for (const [b, list] of byBuilding) {
    const tops = list.map((p) => roofline(p, loaded)).filter((t) => t !== null);
    const sure = tops.filter((t) => t.sure).map((t) => t.top).sort((a, c) => a - c);
    const height = sure.length ? sure[sure.length >> 1]! : tops.length ? Math.max(...tops.map((t) => t.top)) : undefined;
    out.fronts.set(b, { height: height ? Math.max(3.2, Math.min(32, height)) : undefined, walls: new Map() });
  }
  const total = pieces.reduce((n, p) => n + p.width * (out.fronts.get(p.b)!.height ?? 9), 0);
  const pages = opts.small ? 2 : 6;
  // Pixels in a metre of wall
  const fine = Math.min(opts.small ? 16 : 30, Math.sqrt((pages * PAGE * PAGE * 0.8) / total));
  const ready: Ready[] = [];
  let good = 0;
  let count = 0;
  let since = performance.now();
  for (const [b, list] of byBuilding) {
    const front = out.fronts.get(b)!;
    const tints: [number, number, number][] = [];
    let last: Shot | null = null;
    for (const p of list) {
      if (performance.now() - since > 30) {
        opts.say?.(0.8 + (0.2 * count) / pieces.length);
        await breathe();
        since = performance.now();
      }
      count++;
      // Neighbouring pieces share a photo where they can, so there are fewer joins.
      const pics = p.best.map(({ shot, score }) => ({ pic: loaded.get(shot.id)!, score: score * (shot === last ? 1.5 : 1) })).filter((q) => q.pic?.gain).sort((q, r) => r.score - q.score).map((q) => q.pic);
      if (!pics.length) continue;
      const height = Math.min(front.height ?? 9, 24);
      const got = straighten(p, height, pics, fine);
      if (!got) continue;
      tints.push(got.tint);
      if (got.share < 0.4) continue;
      last = got.main;
      ready.push({ p, pic: got.pic, height, share: got.share });
      good += p.width * got.share;
    }
    if (tints.length) front.paint = `rgb(${[0, 1, 2].map((k) => Math.round(tints.reduce((n, t) => n + t[k]!, 0) / tints.length)).join()})`;
  }
  out.share = good / pieces.reduce((n, p) => n + p.width, 0);
  pack(ready, out);
  borrow(pieces, ready, out, track);
  return out;
}

const LIFT = Uint8ClampedArray.from({ length: 256 }, (_, v) => 255 * (v / 255) ** 0.72);

function straighten(p: Piece, height: number, pics: Loaded[], fine: number) {
  const w = Math.max(8, Math.round(p.width * fine));
  const h = Math.max(8, Math.round(height * fine));
  // Look at the wall in tiles of about half a metre. The wall itself looks the same from every place,
  // while cars, trees and pillars in front of it shift, so the views outvote them.
  const cols = Math.max(2, Math.round(p.width / 0.5));
  const rows = Math.max(4, Math.round(height / 0.5));
  const tiles = cols * rows;
  const views = pics.slice(0, 8).map((q) => {
    const tone = new Float32Array(tiles * 3);
    const shows = new Uint8Array(tiles);
    let n = 0;
    for (let k = 0; k < tiles; k++) {
      let hits = 0;
      for (let j = 0; j < 9; j++) {
        const t = ((k % cols) + ((j % 3) + 0.5) / 3) / cols;
        const up = (1 - (Math.floor(k / cols) + (Math.floor(j / 3) + 0.5) / 3) / rows) * height;
        if (!project(q.shot, p.a.x + (p.c.x - p.a.x) * t, up, p.a.z + (p.c.z - p.a.z) * t) || seen.v < 0.01 || seen.v > 0.99 || maskAt(q)) continue;
        const i = (Math.floor(seen.v * q.h) * q.w + Math.floor(seen.u * q.w)) * 4;
        for (let c = 0; c < 3; c++) tone[k * 3 + c]! += q.data[i + c]! * q.gain;
        hits++;
      }
      if (hits < 6) continue;
      for (let c = 0; c < 3; c++) tone[k * 3 + c]! /= hits;
      shows[k] = 1;
      n++;
    }
    return { q, tone, shows, clear: n / tiles, hue: [1, 1, 1], agree: 0, rank: 0 };
  }).filter((v) => v.clear > 0.15);
  if (!views.length) return null;
  const middle = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]!;
  const vote = new Float32Array(tiles * 3);
  const sure = new Uint8Array(tiles);
  for (let round = 0; round < 2; round++) {
    for (let k = 0; k < tiles; k++) {
      const by = views.filter((v) => v.shows[k]);
      sure[k] = by.length;
      if (by.length) for (let c = 0; c < 3; c++) vote[k * 3 + c] = middle(by.map((v) => v.tone[k * 3 + c]! * v.hue[c]!));
    }
    // Each photo has its own light: bring them to the common one.
    if (!round)
      for (const v of views)
        for (let c = 0; c < 3; c++) {
          const ratio: number[] = [];
          for (let k = 0; k < tiles; k++) if (v.shows[k] && sure[k]! > 2) ratio.push((vote[k * 3 + c]! + 8) / (v.tone[k * 3 + c]! + 8));
          if (ratio.length > 6) v.hue[c] = Math.max(0.5, Math.min(2, middle(ratio)));
        }
  }
  const off = (v: (typeof views)[number], k: number) => Math.abs(v.tone[k * 3]! * v.hue[0]! - vote[k * 3]!) + Math.abs(v.tone[k * 3 + 1]! * v.hue[1]! - vote[k * 3 + 1]!) + Math.abs(v.tone[k * 3 + 2]! * v.hue[2]! - vote[k * 3 + 2]!);
  const crispest = Math.max(...views.map((v) => v.q.crisp), 0.001);
  views.forEach((v, i) => {
    let n = 0;
    for (let k = 0; k < tiles; k++) if (v.shows[k] && (sure[k]! < 3 || off(v, k) < 75)) n++;
    v.agree = n / tiles;
    v.rank = (v.agree * Math.sqrt(v.q.crisp / crispest)) / (1 + i * 0.08);
  });
  views.sort((a, b) => b.rank - a.rank);
  // The best photo leads. Another steps in only where the best one is hidden or outvoted.
  const from = new Int8Array(tiles).fill(-1);
  for (let k = 0; k < tiles; k++) {
    let least = Infinity;
    views.forEach((v, i) => {
      if (!v.shows[k]) return;
      const cost = (sure[k]! > 2 ? Math.max(0, off(v, k) - 120) : 0) + i * 14;
      if (cost < least) {
        least = cost;
        from[k] = i;
      }
    });
    // Every view disagrees: something moving, or a wall that isn't where the map says.
    if (least > 170) from[k] = -1;
  }
  // No lone tiles
  const calm = from.slice();
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const k = y * cols + x;
      const round = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy]) => (x + dx! < 0 || x + dx! >= cols || y + dy! < 0 || y + dy! >= rows ? from[k]! : from[(y + dy!) * cols + x + dx!]!));
      const other = round.find((v) => v !== from[k] && v >= 0 && round.filter((u) => u === v).length >= 3);
      if (other !== undefined && views[other]!.shows[k]) calm[k] = other;
    }
  const pic = new ImageData(w, h);
  const { data } = pic;
  const done = new Uint8Array(w * h);
  let filled = 0;
  const sum: [number, number, number] = [0, 0, 0];
  for (let y = 0; y < h; y++) {
    const up = ((h - 0.5 - y) / h) * height;
    const row = Math.min(rows - 1, Math.floor((y / h) * rows)) * cols;
    for (let x = 0; x < w; x++) {
      const who = calm[row + Math.min(cols - 1, Math.floor((x / w) * cols))]!;
      if (who < 0) continue;
      const { q, hue } = views[who]!;
      const t = (x + 0.5) / w;
      if (!project(q.shot, p.a.x + (p.c.x - p.a.x) * t, up, p.a.z + (p.c.z - p.a.z) * t) || seen.v <= 0.004 || seen.v >= 0.996 || maskAt(q)) continue;
      const src = q.data;
      const [fx, fy] = [seen.u * q.w - 0.5, seen.v * q.h - 0.5];
      const [ix, iy] = [Math.max(0, Math.min(q.w - 2, Math.floor(fx))), Math.max(0, Math.min(q.h - 2, Math.floor(fy)))];
      const [ax, ay] = [fx - ix, fy - iy];
      const j = (iy * q.w + ix) * 4;
      const k = j + q.w * 4;
      const i = y * w + x;
      for (let c = 0; c < 3; c++) {
        const v = ((src[j + c]! * (1 - ax) + src[j + 4 + c]! * ax) * (1 - ay) + (src[k + c]! * (1 - ax) + src[k + 4 + c]! * ax) * ay) * hue[c]! * q.gain;
        data[i * 4 + c] = v;
        sum[c]! += Math.min(255, v);
      }
      data[i * 4 + 3] = 255;
      done[i] = 1;
      filled++;
    }
  }
  if (!filled) return null;
  spread(data, done, w, h);
  // The game's film look deepens shadows, which photos already have.
  for (let i = 0; i < data.length; i++) if (i % 4 < 3) data[i] = LIFT[data[i]!]!;
  return { pic, share: filled / (w * h), main: views[0]!.q.shot, tint: sum.map((v) => LIFT[Math.round(v / filled)]!) as [number, number, number] };
}

/** Fills what no photo shows with the colours around it. */
function spread(data: Uint8ClampedArray, from: Uint8Array, w: number, h: number) {
  type Level = { w: number; h: number; v: Float32Array };
  const base: Level = { w, h, v: new Float32Array(w * h * 4) };
  for (let i = 0; i < w * h; i++) if (from[i]) for (let c = 0; c < 4; c++) base.v[i * 4 + c] = c < 3 ? data[i * 4 + c]! : 1;
  const levels = [base];
  for (let l = base; l.w > 1 || l.h > 1; ) {
    const n: Level = { w: Math.ceil(l.w / 2), h: Math.ceil(l.h / 2), v: new Float32Array(Math.ceil(l.w / 2) * Math.ceil(l.h / 2) * 4) };
    for (let y = 0; y < l.h; y++) for (let x = 0; x < l.w; x++) for (let c = 0; c < 4; c++) n.v[((y >> 1) * n.w + (x >> 1)) * 4 + c]! += l.v[(y * l.w + x) * 4 + c]!;
    for (let i = 0; i < n.w * n.h; i++) {
      const k = n.v[i * 4 + 3]!;
      if (k > 1) for (let c = 0; c < 4; c++) n.v[i * 4 + c]! /= k;
    }
    levels.push(n);
    l = n;
  }
  for (let q = levels.length - 2; q >= 0; q--) {
    const l = levels[q]!;
    const n = levels[q + 1]!;
    for (let y = 0; y < l.h; y++)
      for (let x = 0; x < l.w; x++) {
        const i = (y * l.w + x) * 4;
        const k = l.v[i + 3]!;
        if (k >= 1) continue;
        // Between the four nearest of the coarser picture, so no blocks show.
        const [fx, fy] = [Math.max(0, Math.min(n.w - 1, x / 2 - 0.25)), Math.max(0, Math.min(n.h - 1, y / 2 - 0.25))];
        const [x0, y0] = [Math.floor(fx), Math.floor(fy)];
        const [x1, y1] = [Math.min(n.w - 1, x0 + 1), Math.min(n.h - 1, y0 + 1)];
        const [ax, ay] = [fx - x0, fy - y0];
        for (let c = 0; c < 3; c++) {
          const v = (n.v[(y0 * n.w + x0) * 4 + c]! * (1 - ax) + n.v[(y0 * n.w + x1) * 4 + c]! * ax) * (1 - ay) + (n.v[(y1 * n.w + x0) * 4 + c]! * (1 - ax) + n.v[(y1 * n.w + x1) * 4 + c]! * ax) * ay;
          l.v[i + c] = l.v[i + c]! * k + v * (1 - k);
        }
        l.v[i + 3] = 1;
      }
  }
  for (let i = 0; i < w * h; i++) {
    if (from[i]) continue;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = base.v[i * 4 + c]!;
    data[i * 4 + 3] = 255;
  }
}

/** Fronts no photo shows take the picture of another front a little way along the same street. */
function borrow(pieces: Piece[], ready: Ready[], out: PhotoFronts, track: Track) {
  const own = new Set(ready.map((r) => r.p));
  const lend = ready.filter((r) => r.share > 0.8 && r.p.width > 4);
  const pictureOf = ({ p }: Ready) => out.fronts.get(p.b)!.walls.get(p.wall)!.find((q) => q.t0 === p.t0)!;
  for (const p of pieces) {
    if (own.has(p)) continue;
    const road = track.samples[p.s]!;
    const facing = Math.abs((-(p.c.z - p.a.z) / p.width) * -road.hz + ((p.c.x - p.a.x) / p.width) * road.hx);
    if (facing < 0.6 || p.width < 3) continue;
    const from = lend.filter((r) => Math.abs(r.p.s - p.s) < 420 && Math.abs(r.p.s - p.s) > 25 && Math.abs(r.p.width - p.width) < 3);
    if (from.length < 4) continue;
    // Always the same one for the same wall
    const luck = Math.sin(p.a.x * 12.9898 + p.a.z * 78.233) * 43758.5453;
    const pic = pictureOf(from[Math.floor((luck - Math.floor(luck)) * from.length)]!);
    const front = out.fronts.get(p.b)!;
    front.height ??= pic.height;
    const list = front.walls.get(p.wall) ?? [];
    list.push({ ...pic, t0: p.t0, t1: p.t1 });
    front.walls.set(p.wall, list);
  }
}

/** Lays the pictures in rows on as few big pages as they need. */
function pack(ready: Ready[], out: PhotoFronts) {
  ready.sort((a, b) => b.pic.height - a.pic.height);
  let g: CanvasRenderingContext2D | null = null;
  let [x, y, row] = [0, 0, 0];
  for (const { p, pic, height } of ready) {
    if (g && x + pic.width + 4 > PAGE) [x, y, row] = [0, y + row, 0];
    if (!g || y + pic.height + 4 > PAGE) {
      const c = document.createElement('canvas');
      c.width = c.height = PAGE;
      out.pages.push(c);
      g = c.getContext('2d')!;
      [x, y, row] = [0, 0, 0];
    }
    // A margin of the same picture keeps neighbours from bleeding in at a distance.
    for (const [dx, dy] of [[0, 0], [4, 0], [0, 4], [4, 4], [2, 2]] as const) g.putImageData(pic, x + dx, y + dy);
    const wall = out.fronts.get(p.b)!.walls;
    const list = wall.get(p.wall) ?? [];
    list.push({ t0: p.t0, t1: p.t1, height, page: out.pages.length - 1, uv: [(x + 2) / PAGE, 1 - (y + 2 + pic.height) / PAGE, (x + 2 + pic.width) / PAGE, 1 - (y + 2) / PAGE] });
    wall.set(p.wall, list);
    x += pic.width + 4;
    row = Math.max(row, pic.height + 4);
  }
}
