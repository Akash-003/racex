import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { POST, STRIP_PIECE, ROAD_HALF_WIDTH, SHOULDER, type Track } from '../sim/track';
import type { Rng } from '../sim/sim';
import { outward, RoadIndex, type Spot, type Surroundings } from '../maps/surroundings';
import type { Assets } from './assets';
import { type Land, streetLamps } from './lands';
import { impostor, pbrMaterial, Planting, strip } from './world';
import { BAYS, type FacadeStyle, facadeTexture, FLOORS, kerbTexture, MOST_NAMES, nameBoard, nameSheet, paverTexture, railingTexture, wallTexture, SHOP_BAYS, shopTexture, signSheet } from './streetArt';

// The "Real street" look: the buildings, side streets, parks, water and railway lines the map shows
// around the real road, as wide as the real street is.

const E = ROAD_HALF_WIDTH + SHOULDER;
/** Width of the footpath, metres. */
const PATH = 2.4;
/** Length of road covered by one ground picture, metres. */
const CHUNK = 320;
/** How far out the ground is painted from the map. */
const PAINTED = 150;
const FLOOR = 3.2;
const SHOPFRONT = 3.8;

const places = new WeakMap<Track, Surroundings>();
/** Give a track its real surroundings, before its scenery is built. */
export const setSurroundings = (track: Track, s: Surroundings) => places.set(track, s);
const NOWHERE: Surroundings = { buildings: [], roads: [], rails: [], areas: [], shops: [], streets: [], southAsia: false };

interface Opts {
  shadows: boolean;
  mobile: boolean;
  rng: Rng;
}

const PAINT_SOUTH_ASIA = [0xf0e4c8, 0xe8d3a2, 0xf2efe6, 0xdcb893, 0xe3c0b4, 0xc9d6c4, 0xc6d3dc, 0xd99f7c, 0xeadb9d, 0xd8d4cb, 0xb9887a, 0xf5f1e7];
const PAINT_ELSEWHERE = [0xd8d0c0, 0xb98d72, 0x9d6f58, 0xc9c2b4, 0xa9a49b, 0xe0d9ca, 0x8f8780, 0xcbb79a, 0xbfae98];

/** Places on the map that hang no sign on a building. */
const UNSIGNED = ['bus', 'railway', 'parking', 'toilets', 'park', 'pitch', 'playground', 'garden', 'swimming', 'bicycle_parking', 'motorcycle_parking', 'drinking_water', 'waste_basket', 'recycling', 'monument', 'entrance', 'gate'];
const fromRing = (p: Spot, ring: Spot[]) =>
  Math.min(...ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const l = (b.x - a.x) ** 2 + (b.z - a.z) ** 2 || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / l));
    return Math.hypot(a.x + (b.x - a.x) * t - p.x, a.z + (b.z - a.z) * t - p.z);
  }));

/** Triangles sharing one material, gathered per stretch of road so what is out of sight isn't drawn. */
class Batch {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uv: number[] = [];
  private readonly col: number[] = [];
  private readonly idx: number[] = [];
  quad(c: readonly (readonly [number, number, number])[], n: readonly [number, number, number], uv: readonly [number, number, number, number], tint: THREE.Color) {
    const k = this.pos.length / 3;
    const [u0, v0, u1, v1] = uv;
    c.forEach((p) => {
      this.pos.push(...p);
      this.nor.push(...n);
      this.col.push(tint.r, tint.g, tint.b);
    });
    this.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    this.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  /** A flat roof. */
  cap(ring: Spot[], y: number, tint: THREE.Color) {
    const flat = ring.map((p) => new THREE.Vector2(p.x, p.z));
    const k = this.pos.length / 3;
    for (const p of ring) {
      this.pos.push(p.x, y, p.z);
      this.nor.push(0, 1, 0);
      this.uv.push(p.x / 8, p.z / 8);
      this.col.push(tint.r, tint.g, tint.b);
    }
    for (const t of THREE.ShapeUtils.triangulateShape(flat, [])) {
      // Facing up, whichever way the corners run.
      const [a, b, c] = [flat[t[0]!]!, flat[t[1]!]!, flat[t[2]!]!];
      const up = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) < 0;
      this.idx.push(k + t[0]!, k + t[up ? 1 : 2]!, k + t[up ? 2 : 1]!);
    }
  }
  build(group: THREE.Group, mat: THREE.Material, shadows: boolean) {
    if (!this.idx.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    const m = new THREE.Mesh(g, mat);
    m.castShadow = shadows;
    m.receiveShadow = true;
    group.add(m);
  }
}
class Batches {
  private readonly list = new Map<number, Batch>();
  constructor(readonly mat: THREE.Material) {}
  at(s: number) {
    const k = Math.floor(s / 240);
    let b = this.list.get(k);
    if (!b) this.list.set(k, (b = new Batch()));
    return b;
  }
  build(group: THREE.Group, shadows: boolean) {
    for (const b of this.list.values()) b.build(group, this.mat, shadows);
  }
}

export function buildStreet(group: THREE.Group, land: Land, assets: Assets, aniso: number, opts: Opts) {
  const { track } = land;
  const near = new RoadIndex(track);
  const map = places.get(track) ?? NOWHERE;
  const mouths = junctions(map, near, track);
  const taken = raiseBuildings(group, land, near, map, mouths, opts);
  paintGround(group, land, near, assets, aniso, map, opts);
  layFootpaths(group, track, map, mouths, taken);
  streetLamps(group, track, false);
  plantTrees(group, land, near, map, mouths, taken, assets, opts);
  if (map.southAsia) parkBikes(group, land, mouths, taken, opts);
  raiseBridges(group, land, near, map, opts);
  nameBoards(group, land, map, mouths);
  return null;
}

// ---------- Side streets ----------

/** Where side streets meet the road, per side: ranges of distance along it. */
type Mouths = Record<-1 | 1, [number, number][]>;

function junctions(map: Surroundings, near: RoadIndex, track: Track): Mouths {
  const out: Mouths = { [-1]: [], 1: [] };
  for (const { line, width, level, cls } of map.roads) {
    if (level !== 0 || cls === 'path') continue;
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i]!;
      const b = line[i + 1]!;
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      for (let d = 0; d < len; d += 3) {
        const hit = near.find(a.x + ((b.x - a.x) * d) / len, a.z + ((b.z - a.z) * d) / len, E + 3);
        const edge = hit ? track.edge(hit.s) : 0;
        if (!hit || hit.d < edge - 1 || hit.d > edge + 3) continue;
        const h = track.samples[hit.s]!;
        const sin = Math.abs(((b.x - a.x) * -h.hz + (b.z - a.z) * h.hx) / len);
        if (sin < 0.45) continue; // runs beside us
        const half = width / 2 / sin + 1;
        out[hit.x < 0 ? -1 : 1].push([hit.s - half, hit.s + half]);
      }
    }
  }
  for (const side of [-1, 1] as const) {
    const merged: [number, number][] = [];
    for (const r of out[side].sort((p, q) => p[0] - q[0])) {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1] + 4) last[1] = Math.max(last[1], r[1]);
      else merged.push(r);
    }
    out[side] = merged;
  }
  return out;
}
const open = (mouths: Mouths, side: number, s: number, pad = 0) => mouths[side < 0 ? -1 : 1].some(([a, b]) => s > a - pad && s < b + pad);

// ---------- Buildings ----------

/** Spots covered by buildings, for keeping trees out of houses. */
class Taken {
  private readonly cells = new Set<string>();
  private readonly fronts = new Set<string>();
  /** A building stands near the footpath from a to b. */
  addFront(side: number, a: number, b: number) {
    for (let k = Math.floor(a / 3); k <= b / 3; k++) this.fronts.add(`${side},${k}`);
  }
  front(side: number, s: number) {
    return this.fronts.has(`${side},${Math.floor(s / 3)}`);
  }
  add(x: number, z: number) {
    this.cells.add(`${Math.floor(x / 4)},${Math.floor(z / 4)}`);
  }
  has(x: number, z: number) {
    return this.cells.has(`${Math.floor(x / 4)},${Math.floor(z / 4)}`);
  }
}

function raiseBuildings(group: THREE.Group, land: Land, near: RoadIndex, map: Surroundings, mouths: Mouths, opts: Opts) {
  const { track } = land;
  const { rng } = opts;
  const taken = new Taken();
  const reach = opts.mobile ? 95 : 190;
  // Buildings stand where they really do, unless the road needs the room.
  const clearAt = (s: number) => track.edge(s) + 0.9;
  // First see how far each stretch of street front must step back, then move whole blocks together.
  const BIN = 20;
  const bins = Math.ceil(track.length / BIN) + 1;
  const push = { [-1]: new Float64Array(bins), 1: new Float64Array(bins) } as Record<-1 | 1, Float64Array>;
  const standing: { b: Surroundings['buildings'][number]; s: number; side: -1 | 1; d: number }[] = [];
  for (const b of map.buildings) {
    let hit: { s: number; x: number; d: number } | null = null;
    let left = false;
    let right = false;
    let first = Infinity;
    let last = -Infinity;
    b.ring.forEach((p, i) => {
      const q = b.ring[(i + 1) % b.ring.length]!;
      const n = Math.min(12, Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / 6));
      for (let k = 0; k < n; k++) {
        const h = near.find(p.x + ((q.x - p.x) * k) / n, p.z + ((q.z - p.z) * k) / n, reach);
        if (!h) continue;
        if (h.x < 0) left = true;
        else right = true;
        if (!hit || h.d < hit.d) hit = h;
        if (h.d < clearAt(h.s) + 10) {
          first = Math.min(first, h.s);
          last = Math.max(last, h.s);
        }
      }
    });
    const h = hit as { s: number; x: number; d: number } | null;
    const clear = clearAt(h?.s ?? 0);
    // Something standing across the road itself can't stay.
    if (!h || (left && right && h.d < clear) || h.s < 4 || h.s > track.length - 4) continue;
    const side = h.x < 0 ? -1 : 1;
    const need = clear - h.d;
    if (need > 20) continue;
    if (need > 0) push[side][Math.floor(h.s / BIN)] = Math.max(push[side][Math.floor(h.s / BIN)]!, need);
    if (last - first < 200) taken.addFront(side, first, last);
    standing.push({ b, s: h.s, side, d: h.d });
  }
  for (const side of [-1, 1] as const) {
    const p = push[side];
    const wide = p.map((_, i) => Math.max(p[i - 1] ?? 0, p[i]!, p[i + 1] ?? 0));
    p.forEach((_, i) => (p[i] = Math.max(p[i]!, ((wide[i - 1] ?? 0) + wide[i]! + (wide[i + 1] ?? 0)) / 3)));
  }

  const wallMat = (style: FacadeStyle) => new THREE.MeshStandardMaterial({ map: facadeTexture(style, rng), vertexColors: true, roughness: style === 'offices' ? 0.35 : 0.9, metalness: style === 'offices' ? 0.15 : 0, envMapIntensity: 0.6 });
  const styles: Record<FacadeStyle, Batches> = { flats: new Batches(wallMat('flats')), balconies: new Batches(wallMat('balconies')), offices: new Batches(wallMat('offices')), plain: new Batches(wallMat('plain')) };
  const shops = new Batches(new THREE.MeshStandardMaterial({ map: shopTexture(rng), vertexColors: true, roughness: 0.6, envMapIntensity: 0.6 }));
  const roofs = new Batches(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide }));
  const sheet = signSheet(map.southAsia);
  const signs = new Batches(new THREE.MeshStandardMaterial({ map: sheet.map, vertexColors: true, roughness: 0.55, emissive: 0xffffff, emissiveMap: sheet.map, emissiveIntensity: 0.12 }));
  // Real shop names go on the building they belong to, nearest the road first.
  type Named = { name: string; x: number; z: number; id: number };
  const named = new Map<Surroundings['buildings'][number], Named[]>();
  const known = map.shops.filter((p) => p.name && UNSIGNED.every((k) => p.kind !== k)).map((p) => ({ ...p, d: near.find(p.x, p.z, 60)?.d ?? 99 })).sort((a, b) => a.d - b.d);
  const names: string[] = [];
  for (const p of known) {
    if (names.length >= MOST_NAMES) break;
    let best = 9;
    let home: Surroundings['buildings'][number] | null = null;
    for (const { b, s, d } of standing) {
      if (d > clearAt(s) + 14 || Math.abs(b.ring[0]!.x - p.x) > 90 || Math.abs(b.ring[0]!.z - p.z) > 90) continue;
      const away = within(p, [b.ring]) ? 0 : fromRing(p, b.ring);
      if (away < best) {
        best = away;
        home = b;
      }
    }
    if (!home) continue;
    const at = { name: p.name, x: p.x, z: p.z, id: names.push(p.name.toUpperCase()) - 1 };
    const list = named.get(home);
    if (list) list.push(at);
    else named.set(home, [at]);
  }
  const real = nameSheet(names);
  const realSigns = new Batches(new THREE.MeshStandardMaterial({ map: real.map, vertexColors: true, roughness: 0.55, emissive: 0xffffff, emissiveMap: real.map, emissiveIntensity: 0.12 }));
  // Real fronts are photos, which already have the daylight in them.
  const photos = (map.photos?.pages ?? []).map((page) => {
    const tex = new THREE.CanvasTexture(page);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = opts.mobile ? 4 : 8;
    return new Batches(new THREE.MeshBasicMaterial({ map: tex, vertexColors: true }));
  });
  const tanks: THREE.Matrix4[] = [];
  const white = new THREE.Color(1, 1, 1);
  const shade = new THREE.Color();
  const roofTint = new THREE.Color();
  const paints = map.southAsia ? PAINT_SOUTH_ASIA : PAINT_ELSEWHERE;
  const m4 = new THREE.Matrix4();

  for (const { b, s, side, d } of standing) {
    const h = track.samples[s]!;
    const clear = clearAt(s);
    const shift = push[side][Math.floor(s / BIN)]! * Math.max(0, 1 - Math.max(0, d - clear) / 90);
    const mx = -h.hz * side * shift;
    const mz = h.hx * side * shift;
    const ring = outward(b.ring).map((p) => ({ x: p.x + mx, z: p.z + mz }));
    let sum = 0;
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]!;
      sum += p.x * q.z - q.x * p.z;
    });
    const size = Math.abs(sum) / 2;
    let cx = 0;
    let cz = 0;
    for (const p of ring) {
      cx += p.x / ring.length;
      cz += p.z / ring.length;
      taken.add(p.x, p.z);
    }
    taken.add(cx, cz);
    // The same building always gets the same height and paint, whoever builds the track.
    const luck = lucky(b.ring[0]!.x * 0.37 + b.ring[0]!.z * 0.71);
    const luck2 = lucky(b.ring[0]!.x * 1.13 - b.ring[0]!.z * 0.53);
    const front = d < clear + 18;
    // Most heights are missing from the map: guess floors from the size of the plot.
    const guess = (size < 45 ? 1 : size < 120 ? 2 : size < 300 ? 2.6 : size < 900 ? 3.4 : 3) + luck * (size < 45 ? 1 : 2.4) + (front && size > 100 ? 1 : 0);
    const photo = map.photos?.fronts.get(b);
    const floors = b.known ? Math.max(1, Math.round(b.height / FLOOR)) : Math.floor(guess);
    const y = land.height(s, side * Math.max(E + 1, d - track.edge(s) + E)) + track.samples[s]!.py;
    const base = y - 4; // foundations, where the ground falls away
    const top = y + (photo?.height ? photo.height : b.known ? Math.max(3, b.height) : floors * FLOOR + 0.4);
    shade.set(b.colour && /^#[0-9a-f]{3,6}$/i.test(b.colour) ? b.colour : paints[Math.floor(luck2 * paints.length)]!);
    shade.multiplyScalar(0.72 + luck * 0.2);
    if (photo?.paint) shade.set(photo.paint);
    const big = size > 700 || floors > 6;
    const style: FacadeStyle = big && luck2 < 0.6 ? 'offices' : luck2 < 0.5 ? 'balconies' : 'flats';
    const trade = front ? map.shops.filter((p) => Math.hypot(p.x + mx - cx, p.z + mz - cz) < 45) : [];
    const parapet = photo?.height ? top : top + 0.9;
    const mine = [...(named.get(b) ?? [])];
    // The names hang on the longest wall that faces the road.
    let sign = -1;
    let longest = 3;
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]!;
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      if (len > longest && ((-(q.z - p.z) * h.hz - (q.x - p.x) * h.hx) / len) * side > 0.55) {
        longest = len;
        sign = i;
      }
    });
    let run = Math.floor(luck * BAYS);
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]!;
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      if (len < 0.25) return;
      const n = [-(q.z - p.z) / len, 0, (q.x - p.x) / len] as const;
      // Does this wall look at the road?
      const facing = (n[0] * h.hz - n[2] * h.hx) * side;
      const street = front && facing > 0.55;
      let from = base;
      const pictured = photo?.walls.get(i);
      if (pictured) {
        styles.plain.at(s).quad([[p.x, base, p.z], [q.x, base, q.z], [q.x, y, q.z], [p.x, y, p.z]], n, [0, 0, 0.02, 0.02], shade);
        let t = 0;
        const at = (k: number, yy: number) => [p.x + (q.x - p.x) * k, yy, p.z + (q.z - p.z) * k] as const;
        const drawn = (a: number, c: number, low: number) => {
          if (c - a > 0.001 && parapet - low > 0.05) styles[style].at(s).quad([at(a, low), at(c, low), at(c, parapet), at(a, parapet)], n, [0, (low - y) / FLOOR / FLOORS, Math.max(1, Math.round(((c - a) * len) / 3)) / BAYS, (parapet - y) / FLOOR / FLOORS], shade);
        };
        for (const piece of [...pictured].sort((a, c) => a.t0 - c.t0)) {
          drawn(t, piece.t0, y);
          const high = Math.min(parapet, y + piece.height);
          photos[piece.page]!.at(s).quad([at(piece.t0, y), at(piece.t1, y), at(piece.t1, high), at(piece.t0, high)], n, [piece.uv[0], piece.uv[1], piece.uv[2], piece.uv[1] + ((piece.uv[3] - piece.uv[1]) * (high - y)) / piece.height], white);
          drawn(piece.t0, piece.t1, high);
          t = piece.t1;
        }
        drawn(t, 1, y);
        return;
      }
      if (street && d < clear + 14 && len > 3 && (mine.length || trade.length > 1 || luck < 0.3) && top - y > 3) {
        const bays = Math.max(1, Math.round(len / 4));
        const u = Math.floor(luck2 * SHOP_BAYS + i);
        shops.at(s).quad([[p.x, y, p.z], [q.x, y, q.z], [q.x, y + SHOPFRONT, q.z], [p.x, y + SHOPFRONT, p.z]], n, [u / SHOP_BAYS, 0, (u + bays) / SHOP_BAYS, 1], white);
        styles.plain.at(s).quad([[p.x, base, p.z], [q.x, base, q.z], [q.x, y, q.z], [p.x, y, p.z]], n, [0, 0, 0.02, 0.02], shade);
        from = y + SHOPFRONT;
        const used = new Set<number>();
        if (i === sign)
          for (const shop of mine) {
            // Its own place along the front, or the nearest free one.
            const t = ((shop.x + mx - p.x) * (q.x - p.x) + (shop.z + mz - p.z) * (q.z - p.z)) / len ** 2;
            const want = Math.max(0, Math.min(bays - 1, Math.floor(t * bays)));
            const bay = Array.from({ length: bays }, (_, n) => n).filter((n) => !used.has(n)).sort((a, c) => Math.abs(a - want) - Math.abs(c - want))[0];
            if (bay === undefined) break;
            used.add(bay);
            const { u: su, v, w, h: sh } = real.box(shop.id);
            const at = (t: number, yy: number) => [p.x + (q.x - p.x) * t + n[0] * 0.24, yy, p.z + (q.z - p.z) * t + n[2] * 0.24] as const;
            const [t0, t1] = [(bay + 0.03) / bays, (bay + 0.97) / bays];
            realSigns.at(s).quad([at(t0, y + 2.85), at(t1, y + 2.85), at(t1, y + 3.85), at(t0, y + 3.85)], n, [su, v, su + w, v + sh], white);
          }
        for (let k = 0; k < bays; k++) {
          // Where the map knows the shops, few signs are made up.
          if (used.has(k) || (mine.length && lucky(cx + k * 2.9) < 0.75)) continue;
          const shop = trade.length ? trade[Math.floor(lucky(cx + k * 7.7 + i) * trade.length)]! : null;
          const options = shop ? sheet.of(shop.kind) : [];
          const pool = options.length ? options : sheet.of('shop');
          if (lucky(cz + k * 3.1) < 0.18) continue;
          const id = pool[Math.floor(lucky(cx * 0.7 + k * 5.3 + i) * pool.length)]!;
          const { u: su, v, w, h: sh } = sheet.box(id);
          const [t0, t1] = [(k + 0.06) / bays, (k + 0.94) / bays];
          const out = 0.22;
          const at = (t: number, yy: number) => [p.x + (q.x - p.x) * t + n[0] * out, yy, p.z + (q.z - p.z) * t + n[2] * out] as const;
          signs.at(s).quad([at(t0, y + 2.85), at(t1, y + 2.85), at(t1, y + 3.85), at(t0, y + 3.85)], n, [su, v, su + w, v + sh], white);
        }
      }
      const wall = street || facing > 0.2 || luck2 > 0.7 || big ? styles[style] : styles.plain;
      const bays = Math.round(len / 3);
      const u0 = bays ? run / BAYS : 0;
      const u1 = bays ? (run + bays) / BAYS : 0.02;
      run += bays;
      const v = (yy: number) => (yy - y - (from > y ? SHOPFRONT : 0)) / FLOOR / FLOORS;
      wall.at(s).quad([[p.x, from, p.z], [q.x, from, q.z], [q.x, parapet, q.z], [p.x, parapet, p.z]], n, [u0, v(from), u1, v(parapet)], shade);
    });
    roofTint.setRGB(0.34, 0.33, 0.31).multiplyScalar(0.8 + luck * 0.5);
    roofs.at(s).cap(ring, top, roofTint);
    if (map.southAsia && size > 50 && !big && luck < 0.55 && d < 90) {
      const k = 0.8 + luck2 * 0.4;
      tanks.push(m4.clone().makeScale(k, k, k).setPosition(cx * 0.6 + ring[0]!.x * 0.4, top, cz * 0.6 + ring[0]!.z * 0.4));
    }
  }
  for (const w of Object.values(styles)) w.build(group, opts.shadows);
  shops.build(group, false);
  roofs.build(group, false);
  signs.build(group, false);
  realSigns.build(group, false);
  for (const page of photos) page.build(group, false);
  if (tanks.length) {
    // Water tanks on the roofs
    const geo = new THREE.CylinderGeometry(0.75, 0.8, 1.7, 14).translate(0, 1.7, 0);
    const im = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.6 }), tanks.length);
    tanks.forEach((m, i) => im.setMatrixAt(i, m));
    im.computeBoundingSphere();
    group.add(im);
  }
  void mouths;
  return taken;
}
/** A steady "random" number for a place, 0 to 1. */
function lucky(v: number) {
  const h = Math.sin(v * 12.9898 + 4.1) * 43758.5453;
  return h - Math.floor(h);
}

// ---------- Ground ----------

const GROUND: Record<string, string> = { green: '#6d8148', wood: '#57693a', water: '#4a6470', pitch: '#8f8a58', paved: '#8f8b84', sand: '#c2ae86' };

/** The ground carries a picture of the map: side streets, parks and water, with real detail over it. */
function paintGround(group: THREE.Group, land: Land, near: RoadIndex, assets: Assets, aniso: number, map: Surroundings, opts: Opts) {
  const { track } = land;
  const size = opts.mobile ? 512 : 1024;
  const cols = [0, 1.2, 3, 7, 13, 22, 36, 56, 82, 115, PAINTED];
  const detail = assets.pbr.gravel.map.clone();
  detail.needsUpdate = true;
  detail.anisotropy = aniso;
  const boxed = <T extends { line?: Spot[]; rings?: Spot[][]; ring?: Spot[] }>(items: T[]) =>
    items.map((item) => {
      const b = [Infinity, Infinity, -Infinity, -Infinity] as [number, number, number, number];
      for (const p of item.line ?? item.ring ?? item.rings!.flat()) {
        b[0] = Math.min(b[0], p.x);
        b[1] = Math.min(b[1], p.z);
        b[2] = Math.max(b[2], p.x);
        b[3] = Math.max(b[3], p.z);
      }
      return { item, b };
    });
  const areas = boxed(map.areas);
  const order = ['paved', 'green', 'wood', 'sand', 'pitch', 'water'];
  areas.sort((p, q) => order.indexOf(p.item.kind) - order.indexOf(q.item.kind));
  const roads = boxed(map.roads.filter((r) => r.level === 0)).sort((p, q) => p.item.width - q.item.width);
  const houses = boxed(map.buildings);
  // Where the map shows few buildings, the open ground is soil and grass rather than paving.
  const open = map.buildings.length / (track.length / 100) < 14;
  const p = { x: 0, y: 0, z: 0 };
  for (let from = 0; from < track.length; from += CHUNK) {
    const to = Math.min(track.length - 0.01, from + CHUNK);
    let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
    const rows = Math.ceil((to - from) / 8) + 1;
    const pos: number[] = [];
    const idx: number[] = [];
    const covers: boolean[] = [];
    for (const side of [-1, 1]) {
      const k0 = pos.length / 3;
      for (let r = 0; r < rows; r++) {
        const s = Math.min(to, from + r * 8);
        for (const c of cols) {
          const x = side * (E + c);
          track.roadside(s, x, p);
          pos.push(p.x, p.y + land.height(s, x), p.z);
          // Ground that reaches another part of the road stops there: that part lays its own.
          const other = c > 6 ? near.find(p.x, p.z, E + c) : null;
          covers.push(!!other && (other.d < track.edge(other.s) + 0.5 || other.d < track.edge(s) + c - 14));
          x0 = Math.min(x0, p.x);
          z0 = Math.min(z0, p.z);
          x1 = Math.max(x1, p.x);
          z1 = Math.max(z1, p.z);
        }
      }
      for (let r = 0; r + 1 < rows; r++)
        for (let c = 0; c + 1 < cols.length; c++) {
          const a = k0 + r * cols.length + c;
          const d = a + cols.length;
          if (covers[a] || covers[a + 1] || covers[d] || covers[d + 1]) continue;
          if (side > 0) idx.push(a, a + 1, d, a + 1, d + 1, d);
          else idx.push(a, d, a + 1, a + 1, d, d + 1);
        }
    }
    const span = Math.max(x1 - x0, z1 - z0);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    const k = size / span;
    g.fillStyle = open ? '#83805a' : '#8c8780';
    g.fillRect(0, 0, size, size);
    g.setTransform(k, 0, 0, k, -x0 * k, -z0 * k);
    const seen = (b: number[], pad: number) => b[2]! > x0 - pad && b[0]! < x1 + pad && b[3]! > z0 - pad && b[1]! < z1 + pad;
    const trace = (line: Spot[], close = false) => {
      line.forEach((q, i) => (i ? g.lineTo(q.x, q.z) : g.moveTo(q.x, q.z)));
      if (close) g.closePath();
    };
    for (const { item, b } of areas) {
      if (!seen(b, 0)) continue;
      g.beginPath();
      for (const r of item.rings) trace(r, true);
      g.fillStyle = GROUND[item.kind]!;
      g.fill('evenodd');
    }
    g.lineJoin = g.lineCap = 'round';
    for (const pass of [0, 1, 2])
      for (const { item, b } of roads) {
        if (!seen(b, 20) || (pass === 2 && item.width < 9)) continue;
        g.beginPath();
        trace(item.line);
        g.strokeStyle = pass === 0 ? '#a39c90' : pass === 1 ? (item.cls === 'path' ? '#a89f8e' : '#5b5b5e') : 'rgba(235,232,222,0.8)';
        g.lineWidth = pass === 0 ? item.width + 2.6 : pass === 1 ? item.width : 0.35;
        g.setLineDash(pass === 2 ? [3, 4.5] : []);
        g.stroke();
      }
    g.setLineDash([]);
    // Soft shade where walls meet the ground
    g.strokeStyle = 'rgba(30,26,22,0.3)';
    g.lineWidth = 2.4;
    for (const { item, b } of houses) {
      if (!seen(b, 3)) continue;
      g.beginPath();
      trace(item.ring, true);
      g.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = aniso;
    tex.flipY = false;
    const uv = new Float32Array((pos.length / 3) * 2);
    for (let i = 0; i < pos.length / 3; i++) {
      uv[i * 2] = (pos[i * 3]! - x0) / span;
      uv[i * 2 + 1] = (pos[i * 3 + 2]! - z0) / span;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // On the inside of a bend the ground folds over itself, so it shows from both sides.
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, envMapIntensity: 0.5, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.detailMap = { value: detail };
      sh.uniforms.uSpan = { value: span };
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D detailMap; uniform float uSpan;')
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec3 det = texture2D(detailMap, vMapUv * uSpan / 3.5).rgb * 0.6 + texture2D(detailMap, vMapUv * uSpan / 17.0).rgb * 0.4;
          diffuseColor.rgb *= 0.45 + 1.35 * dot(det, vec3(0.45));`,
        );
    };
    mat.customProgramCacheKey = () => 'street-ground';
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    group.add(m);
  }
  // Beyond the painted part, plain land runs to the haze.
  const far = pbrMaterial(assets.pbr.gravel, 9, aniso, { envMapIntensity: 0.5, vertexColors: true });
  const wet = map.areas.filter((a) => a.kind === 'water');
  const dry = new THREE.Color(open ? 0x8fa67a : 0x8aa3ae);
  const sea = new THREE.Color(0x5f8796);
  for (const side of [-1, 1]) {
    const xs = [PAINTED - 0.5, 210, 320, 480, 700].map((c) => side * (E + c));
    if (side < 0) xs.reverse();
    const geo = strip(track, xs.map((x) => [x, 0]), { land: (s, x) => land.height(s, x) - 0.15, uv: 'world', step: 12 });
    const at = geo.attributes.position!;
    const over = Array.from({ length: at.count }, (_, i) => !!near.find(at.getX(i), at.getZ(i), PAINTED + E - 12));
    // Water that reaches the edge of the painted part goes on to the horizon.
    const paint: number[] = [];
    for (let i = 0; i < at.count; i += xs.length) {
      const inner = i + (side < 0 ? xs.length - 1 : 0);
      const tone = wet.some((a) => within({ x: at.getX(inner), z: at.getZ(inner) }, a.rings)) ? sea : dry;
      for (let k = 0; k < xs.length; k++) paint.push(tone.r, tone.g, tone.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(paint, 3));
    const keep: number[] = [];
    const ix = geo.index!;
    for (let i = 0; i < ix.count; i += 3) if (!over[ix.getX(i)] && !over[ix.getX(i + 1)] && !over[ix.getX(i + 2)]) keep.push(ix.getX(i), ix.getX(i + 1), ix.getX(i + 2));
    geo.setIndex(keep);
    group.add(new THREE.Mesh(geo, far));
  }
}

// ---------- Street furniture ----------

/** A band along the road for some stretches of it: profile points are [metres right of centre, height, v]. */
function band(track: Track, ranges: [number, number][], profile: [number, number, number][], metres: number) {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const p = { x: 0, y: 0, z: 0 };
  for (const [a, b] of ranges) {
    const n = Math.max(1, Math.ceil((b - a) / 4));
    const k0 = pos.length / 3;
    for (let r = 0; r <= n; r++) {
      const s = a + ((b - a) * r) / n;
      for (const [x, y, v] of profile) {
        track.roadside(s, x, p);
        pos.push(p.x, p.y + y, p.z);
        uv.push(s / metres, v);
      }
    }
    const w = profile.length;
    for (let r = 0; r < n; r++)
      for (let c = 0; c + 1 < w; c++) {
        const q = k0 + r * w + c;
        idx.push(q, q + 1, q + w, q + 1, q + w + 1, q + w);
      }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** What is left of the road once the side streets are taken out, in short pieces. */
function between(mouths: [number, number][], length: number) {
  const out: [number, number][] = [];
  let s = 0;
  for (const [a, b] of [...mouths, [length, length] as [number, number]]) {
    for (let from = s; from < Math.min(a, length) - 0.5; from += 240) out.push([from, Math.min(a, length, from + 240)]);
    s = Math.max(s, b);
  }
  return out;
}

function layFootpaths(group: THREE.Group, track: Track, map: Surroundings, mouths: Mouths, taken: Taken) {
  const kerb = new THREE.MeshStandardMaterial({ map: kerbTexture(map.southAsia), roughness: 0.85, side: THREE.DoubleSide });
  const paver = new THREE.MeshStandardMaterial({ map: paverTexture(), roughness: 0.95, side: THREE.DoubleSide });
  const railing = new THREE.MeshStandardMaterial({ map: railingTexture(), alphaTest: 0.4, metalness: 0.5, roughness: 0.5, side: THREE.DoubleSide });
  const wall = new THREE.MeshStandardMaterial({ map: wallTexture(), roughness: 0.95, side: THREE.DoubleSide });
  const H = 0.24;
  for (const side of [-1, 1] as const) {
    const parts = between(mouths[side], track.length - 1);
    if (!parts.length) continue;
    const add = (ranges: [number, number][], profile: [number, number, number][], metres: number, mat: THREE.Material) => {
      const m = new THREE.Mesh(band(track, ranges, profile, metres), mat);
      m.receiveShadow = true;
      group.add(m);
    };
    const x = (d: number) => side * (E + d);
    add(parts, [[x(0), -0.06, 0], [x(0.02), H, 0.7], [x(0.28), H, 1]], 2, kerb);
    add(parts, [[x(0.28), H - 0.01, 0], [x(PATH), H - 0.01, 1.7], [x(PATH + 0.05), 0, 1.75]], 1.25, paver);
    const fenced = parts.filter(([a, b], i) => b - a > 12 && lucky(i * 3.3 + side) < (map.southAsia ? 0.3 : 0.6));
    // Where no building stands at the footpath, plots end in a wall with a gate here and there.
    const plots: [number, number][] = [];
    for (const [a, b] of parts)
      for (let s = a + 1; s + 6 < b; s += 6) {
        if (taken.front(side, s) || taken.front(side, s + 6) || lucky(Math.floor(s / 6) * 2.3 + side) < 0.09 || lucky(Math.floor(s / 180) * 5.1 + side) < 0.25) continue;
        const last = plots[plots.length - 1];
        if (last && Math.abs(last[1] - s) < 0.01 && s - last[0] < 200) last[1] = s + 6;
        else plots.push([s, s + 6]);
      }
    if (plots.length && map.southAsia) add(plots, [[x(PATH + 0.3), 0, 0], [x(PATH + 0.3), 1.75, 0.9], [x(PATH + 0.22), 1.75, 0.92], [x(PATH + 0.22), 1.9, 0.96], [x(PATH + 0.6), 1.9, 1], [x(PATH + 0.55), 0, 0]], 6, wall);
    if (fenced.length) add(fenced, [[x(0.4), H, 0.05], [x(0.4), H + 0.95, 1]], 2, railing);
  }
}

function nameBoards(group: THREE.Group, land: Land, map: Surroundings, mouths: Mouths) {
  const { track } = land;
  const steel = new THREE.MeshStandardMaterial({ color: 0x6b7076, metalness: 0.6, roughness: 0.5 });
  const p = { x: 0, y: 0, z: 0 };
  map.streets.forEach(([from, name], i) => {
    const end = map.streets[i + 1]?.[0] ?? track.finishLine;
    const tex = nameBoard(name, map.southAsia);
    const face = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.15 });
    // At the start of the street and again along it. Riders keep to the right-hand lanes.
    for (let s = Math.max(90, from + 25); s < Math.min(end, track.finishLine - 40); s += 1100) {
      while (open(mouths, 1, s, 3) && s < end) s += 5;
      const g = new THREE.Group();
      const board = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.92), face);
      board.position.set(0, 3.1, 0.05);
      const back = new THREE.Mesh(new THREE.BoxGeometry(4.3, 1, 0.06), steel);
      back.position.y = 3.1;
      g.add(board, back);
      for (const lx of [-1.6, 1.6]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.6, 8), steel);
        leg.position.set(lx, 1.8, -0.02);
        g.add(leg);
      }
      track.roadside(s, E + 1.2, p);
      g.position.set(p.x, p.y + 0.1, p.z);
      g.rotation.y = track.headingAt(s) + Math.PI - 0.12;
      group.add(g);
    }
  });
}

/** Scooters and commuter bikes standing along the kerb in front of the shops. */
function parkBikes(group: THREE.Group, land: Land, mouths: Mouths, taken: Taken, opts: Opts) {
  const { track } = land;
  const { rng } = opts;
  const p = { x: 0, y: 0, z: 0 };
  const spots: { s: number; m: THREE.Matrix4 }[][] = [[], []];
  for (const side of [-1, 1] as const)
    for (let s = 20; s < track.length - 10; ) {
      if (!taken.front(side, s) || lucky(Math.floor(s / 24) * 4.7 + side * 1.3) < 0.45) {
        s += 8;
        continue;
      }
      // Rows of a few, all leaning the same way
      const nose = side * (1.1 + rng.next() * 0.3);
      for (let n = 3 + Math.floor(rng.next() * 7); n > 0; n--, s += rng.range(0.75, 1)) {
        if (open(mouths, side, s, 2)) break;
        track.roadside(s, side * (E + 1.25 + rng.next() * 0.2), p);
        const lean = new THREE.Euler(0, track.headingAt(s) + nose + rng.range(-0.12, 0.12), 0.16, 'YXZ');
        spots[rng.next() < 0.6 ? 0 : 1]!.push({ s, m: new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y + 0.23, p.z), new THREE.Quaternion().setFromEuler(lean), new THREE.Vector3(1, 1, 1)) });
      }
      s += rng.range(6, 16) * (opts.mobile ? 2.5 : 1);
    }
  const paint = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.25 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.7 });
  const colors = [0xe6e6e2, 0x9da2a8, 0x24272c, 0x8a1c1c, 0x23406e, 0x2b2d31, 0xc9c4b5, 0x5b2030].map((c) => new THREE.Color(c));
  [scooter(), commuter()].forEach(([body, rest], k) => {
    const at = spots[k]!;
    if (!at.length) return;
    for (const [geo, mat] of [[body, paint], [rest, dark]] as const) {
      for (const im of stretches(geo, mat, at)) {
        if (mat === paint) for (let i = 0; i < im.count; i++) im.setColorAt(i, colors[Math.floor(lucky(i * 1.9 + k) * colors.length)]!);
        im.castShadow = opts.shadows && mat === paint;
        group.add(im);
      }
    }
  });
}
/** Many copies of one thing along the track, in stretches so that only those in view are drawn. */
function stretches(geo: THREE.BufferGeometry, mat: THREE.Material, at: { s: number; m: THREE.Matrix4 }[]) {
  const parts = new Map<number, THREE.Matrix4[]>();
  for (const { s, m } of at) {
    const k = Math.floor(s / 160);
    parts.set(k, [...(parts.get(k) ?? []), m]);
  }
  return [...parts.values()].map((list) => {
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((m, i) => im.setMatrixAt(i, m));
    im.computeBoundingSphere();
    return im;
  });
}
type Vec = [number, number, number];
const slab = (size: Vec, at: Vec, tilt = 0) => new THREE.BoxGeometry(...size).rotateX(tilt).translate(...at);
const tyre = (r: number, z: number) => new THREE.TorusGeometry(r, 0.06, 4, 12).rotateY(Math.PI / 2).translate(0, r + 0.06, z);
const bar = (r: number, l: number, at: Vec, tilt = 0) => new THREE.CylinderGeometry(r, r, l, 7).rotateX(tilt).translate(...at);
/** Painted parts, then the dark ones. */
function scooter(): [THREE.BufferGeometry, THREE.BufferGeometry] {
  const round = (sx: number, sy: number, sz: number, at: Vec) => new THREE.SphereGeometry(1, 8, 5).scale(sx, sy, sz).translate(...at);
  return [
    mergeGeometries([round(0.19, 0.24, 0.44, [0, 0.56, -0.42]), slab([0.36, 0.55, 0.07], [0, 0.6, 0.4], -0.25), slab([0.3, 0.07, 0.55], [0, 0.3, 0.08]), round(0.09, 0.12, 0.27, [0, 0.42, 0.66]), round(0.15, 0.13, 0.14, [0, 0.98, 0.4])]),
    mergeGeometries([tyre(0.2, 0.66), tyre(0.2, -0.6), slab([0.26, 0.1, 0.72], [0, 0.81, -0.38]), slab([0.66, 0.035, 0.035], [0, 1.02, 0.34]), bar(0.03, 0.62, [0, 0.62, 0.5], -0.3), slab([0.2, 0.1, 0.06], [0, 0.66, -0.87]), bar(0.012, 0.2, [0.3, 1.13, 0.34]), bar(0.012, 0.2, [-0.3, 1.13, 0.34])]),
  ];
}
function commuter(): [THREE.BufferGeometry, THREE.BufferGeometry] {
  return [
    mergeGeometries([new THREE.SphereGeometry(1, 8, 5).scale(0.15, 0.15, 0.32).translate(0, 0.86, 0.14), slab([0.2, 0.16, 0.34], [0, 0.72, -0.42]), slab([0.12, 0.04, 0.4], [0, 0.68, 0.66]), new THREE.SphereGeometry(0.13, 10, 7).translate(0, 0.94, 0.55)]),
    mergeGeometries([tyre(0.27, 0.68), tyre(0.27, -0.64), slab([0.24, 0.1, 0.72], [0, 0.86, -0.42]), slab([0.26, 0.34, 0.36], [0, 0.45, 0.04]), slab([0.7, 0.035, 0.035], [0, 1.08, 0.38]), bar(0.035, 0.8, [0, 0.7, 0.55], -0.36), bar(0.045, 0.8, [0.17, 0.34, -0.45], Math.PI / 2), slab([0.05, 0.05, 1], [0, 0.62, -0.1])]),
  ];
}

function plantTrees(group: THREE.Group, land: Land, near: RoadIndex, map: Surroundings, mouths: Mouths, taken: Taken, assets: Assets, opts: Opts) {
  const { track } = land;
  const { rng } = opts;
  // The tree leans, so its foot is off to one side in the pictures: bring that to where it is planted.
  const parts = impostor(assets.impostors.island_tree_02_LOD0!, 0.8);
  parts[0]!.geo.translate(0.07, 0, 0);
  parts[1]!.geo.translate(0, 0, 0.9);
  const trees = new Planting(parts);
  /** How far the branches of a tree of size 1 reach. */
  const REACH = 3.1;
  const grass = new Planting(impostor(assets.impostors.grasspatch!, 1, 1, 0.12));
  const color = new THREE.Color();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const plant = (set: Planting, x: number, y: number, z: number, k: number, tall: number, yaw = rng.next() * 6.28) => {
    q.setFromAxisAngle(up, yaw);
    set.add(m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(k, k * tall, k)), color);
  };
  const p = { x: 0, y: 0, z: 0 };
  const country = map.buildings.length / (track.length / 100) < 14;
  // Street trees in the footpath, in rows with gaps as real streets have.
  for (const side of [-1, 1])
    for (let s = 24; s < track.length - 10; s += rng.range(9, 15)) {
      if (lucky(Math.floor(s / 130) * 1.7 + side) < 0.3 || rng.next() < (taken.front(side, s) ? 0.7 : 0.25) || open(mouths, side, s, 2)) continue;
      // Rain trees and figs: dark, broad and old. They keep off the shopfronts.
      const old = map.southAsia && !taken.front(side, s) && rng.next() < 0.6;
      const [cr, cg, cb] = map.southAsia ? [0.55, 0.98, 0.4] : [0.8, 1.15, 0.55];
      color.setRGB(cr!, cg!, cb!).multiplyScalar(rng.range(0.85, 1.25));
      // Tall enough for the branches to clear a rider's head, and the trunk stays behind the kerb.
      const k = old ? rng.range(3.4, 4.4) : rng.range(2.9, 3.5);
      track.roadside(s, side * (E + 0.7 + k * 0.36 + rng.range(0, 0.4)), p);
      // Where the ride comes back past itself, this may be the other stretch of road.
      const hit = near.find(p.x, p.z, 40);
      if (hit && hit.d < track.edge(hit.s) + (Math.abs(hit.s - s) > 30 ? k * REACH : 0.6 + k * 0.3)) continue;
      // It leans along the street, a little away from the traffic.
      const along = rng.next() < 0.5 ? 1 : -1;
      const yaw = track.headingAt(s) + (along > 0 ? 0 : Math.PI) - side * along * rng.range(0.1, 0.4);
      plant(trees, p.x, p.y + 0.1 - k * 0.06, p.z, k, rng.range(1, 1.2), yaw);
    }
  // Parks and woods
  const woods = map.areas.filter((a) => a.kind === 'green' || a.kind === 'wood').map((a) => ({ ...a, box: a.rings.flat().reduce((b, v) => [Math.min(b[0]!, v.x), Math.min(b[1]!, v.z), Math.max(b[2]!, v.x), Math.max(b[3]!, v.z)], [Infinity, Infinity, -Infinity, -Infinity]) }));
  const wet = map.areas.filter((a) => a.kind === 'water');
  const tries = Math.floor(track.length * (opts.mobile ? 0.7 : 1.5));
  for (let i = 0; i < tries; i++) {
    const s = rng.range(10, track.length - 10);
    const side = rng.next() < 0.5 ? -1 : 1;
    const d = 3.5 + Math.pow(rng.next(), 1.5) * (opts.mobile ? 80 : 130);
    track.roadside(s, side * (E + d), p);
    if (taken.has(p.x, p.z)) continue;
    const hit = near.find(p.x, p.z, 200);
    if (!hit || hit.d < track.edge(hit.s) + 3) continue;
    const park = woods.some((a) => p.x > a.box[0]! && p.x < a.box[2]! && p.z > a.box[1]! && p.z < a.box[3]! && within(p, a.rings));
    // Gardens and courtyards have the odd tree too.
    if (!park && rng.next() > (country ? 0.5 : 0.12)) continue;
    if (wet.some((a) => within(p, a.rings))) continue;
    if (map.roads.some((r) => r.level === 0 && r.width > 3 && beside(p, r.line, r.width / 2 + 1))) continue;
    color.setRGB(0.8, 1.12, 0.55).multiplyScalar(rng.range(0.8, 1.2));
    const k = rng.range(1.4, 3.2);
    const y = p.y + land.height(s, side * (E + d));
    // Low branches must not hang over the road.
    const low = k < 2.6 || y < track.samples[hit.s]!.py - 0.4;
    if (hit.d < track.edge(hit.s) + 0.6 + k * (low ? REACH : 0.4)) continue;
    plant(trees, p.x, y - k * 0.08, p.z, k, rng.range(0.9, 1.25));
    if (park && d < 30 && hit.d > track.edge(hit.s) + 5.5) plant(grass, p.x + 1, y - 0.05, p.z + 1, rng.range(1.2, 2), 0.6);
  }
  trees.build(group, opts.shadows);
  grass.build(group, false);
}
function within(p: Spot, rings: Spot[][]) {
  let inside = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i]!;
      const b = ring[j]!;
      if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
    }
  return inside;
}
function beside(p: Spot, line: Spot[], reach: number) {
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    if (p.x < Math.min(a.x, b.x) - reach || p.x > Math.max(a.x, b.x) + reach || p.z < Math.min(a.z, b.z) - reach || p.z > Math.max(a.z, b.z) + reach) continue;
    const l = (b.x - a.x) ** 2 + (b.z - a.z) ** 2 || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / l));
    if (Math.hypot(a.x + (b.x - a.x) * t - p.x, a.z + (b.z - a.z) * t - p.z) < reach) return true;
  }
  return false;
}

// ---------- Railway viaducts and flyovers ----------

/** Elevated railways beside and above the road, and roads that cross over it. */
/** A clipped hedge with a rough surface. */
function hedge(w: number, h: number, d: number) {
  const geo = new THREE.BoxGeometry(w, h, d, 3, 2, 8);
  const p = geo.attributes.position!;
  const tint: number[] = [];
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    // Whole waves along the piece, so the next one joins up
    const turn = (z / d) * Math.PI * 2;
    const wave = Math.sin(x * 9.1 + turn * 5) * Math.sin(y * 7.7 + turn * 3);
    p.setXYZ(i, x * (1 + wave * 0.1), y + (y > 0 ? wave * 0.13 : 0), z);
    c.setHSL(0.28 + wave * 0.02, 0.4, 0.17 + wave * 0.05 + (y / h) * 0.12);
    tint.push(c.r, c.g, c.b);
  }
  // Leaves the same size on every side
  const n = geo.attributes.normal!;
  for (let i = 0; i < p.count; i++) geo.attributes.uv!.setXY(i, (Math.abs(n.getX(i)) > 0.5 || Math.abs(n.getY(i)) > 0.5 ? p.getZ(i) : p.getX(i)) * 1.2, (Math.abs(n.getY(i)) > 0.5 ? p.getX(i) : p.getY(i)) * 1.2);
  geo.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
  geo.computeVertexNormals();
  return geo;
}
/** Small leaves, light on dark. */
function leaves() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#4a4f42';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 900; i++) {
    const at = (k: number) => ((Math.sin(i * k) * 43758.5453) % 1 + 1) % 1;
    const light = 70 + at(3.7) * 185;
    g.fillStyle = `rgb(${light} ${light} ${light * 0.8})`;
    g.beginPath();
    g.ellipse(at(12.9) * 128, at(78.2) * 128, 4, 2, at(5.1) * 3.14, 0, 6.3);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}
/** Two steel rails on posts down both sides of the strip. */
function rails(w: number, d: number) {
  const bars: THREE.BufferGeometry[] = [];
  for (const x of [-w / 2, w / 2]) {
    for (const y of [0.85, 1.2]) bars.push(new THREE.BoxGeometry(0.05, 0.05, d).translate(x, y, 0));
    for (let z = -d / 2; z <= d / 2 + 0.01; z += d / 2) bars.push(new THREE.BoxGeometry(0.06, 0.85, 0.06).translate(x, 0.8, z));
  }
  return mergeGeometries(bars);
}
function raiseBridges(group: THREE.Group, land: Land, near: RoadIndex, map: Surroundings, opts: Opts) {
  const { track } = land;
  const concrete = new THREE.MeshStandardMaterial({ color: 0xaaa69d, roughness: 0.9, emissive: 0x8b877e, emissiveIntensity: 0.42 });
  const pillars: THREE.Matrix4[] = [];
  const beams: { x: number; z: number; y: number; yaw: number; w: number }[] = [];
  interface Pt { x: number; y: number; z: number; s: number; off: number }
  const pace = 8;
  const walk = (line: Spot[], up: number): Pt[] => {
    const out: Pt[] = [];
    let left = 0;
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i]!;
      const b = line[i + 1]!;
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      for (; left < len; left += pace) {
        const x = a.x + ((b.x - a.x) * left) / len;
        const z = a.z + ((b.z - a.z) * left) / len;
        const hit = near.find(x, z, 220);
        out.push({ x, z, y: hit ? track.samples[hit.s]!.py + up : NaN, s: hit?.s ?? -1, off: hit?.x ?? Infinity });
      }
      left -= len;
    }
    return out;
  };
  const sweep = (pts: Pt[], half: number, thick: number) => {
    // The road underneath sets the level, smoothed so the deck runs true.
    const y = pts.map((_, i) => {
      const part = pts.slice(Math.max(0, i - 8), i + 9);
      return part.reduce((n, q) => n + q.y, 0) / part.length;
    });
    const section: [number, number][] = [[-half, 0], [-half, 1], [-half + 0.25, 1], [-half + 0.25, 0.1], [half - 0.25, 0.1], [half - 0.25, 1], [half, 1], [half, 0], [half * 0.45, -thick], [-half * 0.45, -thick], [-half, 0]];
    const pos: number[] = [];
    const idx: number[] = [];
    pts.forEach((p, i) => {
      const a = pts[Math.max(0, i - 1)]!;
      const b = pts[Math.min(pts.length - 1, i + 1)]!;
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const nx = -(b.z - a.z) / l;
      const nz = (b.x - a.x) / l;
      for (const [u, v] of section) pos.push(p.x + nx * u, y[i]! + v, p.z + nz * u);
      if (i) for (let k = 0; k + 1 < section.length; k++) {
        const q = i * section.length + k;
        const r = q - section.length;
        idx.push(r, q, r + 1, r + 1, q, q + 1);
      }
      if (i % 5 !== 2) return;
      // A pillar on the road would stop the race, so there the deck rests on a beam between two.
      const foot = (x: number, z: number) => pillars.push(new THREE.Matrix4().makeScale(1, y[i]! - thick - (p.y - 20), 1).setPosition(x, p.y - 20, z));
      const own = track.posts.some((s) => Math.abs(s - p.s) < 45);
      if (own && Math.abs(p.off) < track.edge(p.s) + 2.6) return;
      if (Math.abs(p.off) < track.edge(p.s) + 2.6) {
        const h = track.samples[p.s]!;
        const out = track.edge(p.s) + 1.3;
        for (const side of [-1, 1]) foot(h.px - h.hz * side * out, h.pz + h.hx * side * out);
        beams.push({ x: h.px, z: h.pz, y: y[i]! - thick - 0.7, yaw: Math.atan2(h.hx, h.hz), w: out * 2 + 1.8 });
      } else foot(p.x, p.z);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    const flat = g.toNonIndexed();
    flat.computeVertexNormals();
    g.dispose();
    const m = new THREE.Mesh(flat, concrete);
    m.castShadow = m.receiveShadow = opts.shadows;
    group.add(m);
  };

  // Each direction of a railway is its own line on the map: draw one deck for the pair.
  const drawn = new Set<string>();
  const cell = (x: number, z: number) => `${Math.round(x / 9)},${Math.round(z / 9)}`;
  for (const r of map.rails) {
    if (r.level < 1) continue;
    let run: Pt[] = [];
    const mine: string[] = [];
    const flush = () => {
      if (run.length > 4) sweep(run, 4.6, 1.9);
      run = [];
    };
    for (const p of walk(r.line, 11)) {
      let twin = false;
      for (const dx of [-9, 0, 9]) for (const dz of [-9, 0, 9]) twin ||= drawn.has(cell(p.x + dx, p.z + dz));
      if (Number.isNaN(p.y) || twin) flush();
      else run.push(p);
      mine.push(cell(p.x, p.z));
    }
    flush();
    for (const k of mine) drawn.add(k);
  }
  for (const r of map.roads) {
    if (r.level < 1 || r.width < 6) continue;
    const pts = walk(r.line, 6.6 * r.level).filter((p) => !Number.isNaN(p.y));
    const over = pts.findIndex((p) => Math.abs(p.off) < track.edge(p.s));
    if (over < 1 || over > pts.length - 2) continue;
    // Our own road is on the map as a bridge too where it is one: only roads that cross count.
    const h = track.samples[pts[over]!.s]!;
    const [a, b] = [pts[over - 1]!, pts[over + 1]!];
    if (Math.abs(((b.x - a.x) * h.hx + (b.z - a.z) * h.hz) / (Math.hypot(b.x - a.x, b.z - a.z) || 1)) > 0.75) continue;
    sweep(pts, r.width / 2 + 0.4, 1.2);
  }

  if (track.posts.length) {
    // Pillars down the middle, whitewashed at the foot, with a cap under the deck
    const lay = (geo: THREE.BufferGeometry, mat: THREE.Material, at: number[]) => {
      const p = { x: 0, y: 0, z: 0 };
      const place = (s: number) => {
        track.worldAt(s, 0, p);
        return new THREE.Matrix4().makeRotationY(track.headingAt(s)).setPosition(p.x, p.y, p.z);
      };
      for (const im of stretches(geo, mat, at.map((s) => ({ s, m: place(s) })))) {
        im.name = 'metro pillars';
        im.castShadow = opts.shadows;
        group.add(im);
      }
    };
    lay(new THREE.CylinderGeometry(POST, POST, 9.4, 12).translate(0, 4.7, 0), concrete, track.posts);
    lay(new THREE.CylinderGeometry(POST + 0.02, POST + 0.02, 2.1, 12).translate(0, 1.05, 0), new THREE.MeshStandardMaterial({ color: 0xf0eee6, roughness: 0.9 }), track.posts);
    lay(new THREE.CylinderGeometry(2.9, POST, 1.5, 4, 1).rotateY(Math.PI / 4).scale(1, 1, 0.5).translate(0, 8.6, 0), concrete, track.posts);
    // The strip between them: a kerb, a hedge and a rail, as on the real roads
    const pieces = track.strips.flatMap(([from, to]) => Array.from({ length: Math.round((to - from) / STRIP_PIECE) }, (_, i) => from + (i + 0.5) * STRIP_PIECE));
    const L = STRIP_PIECE + 0.04; // no slits in bends
    lay(new THREE.BoxGeometry(POST * 2, 0.4, L).translate(0, 0.2, 0), new THREE.MeshStandardMaterial({ color: 0x8f8b82, roughness: 0.95 }), pieces);
    lay(hedge(POST * 1.5, 0.7, L).translate(0, 0.65, 0), new THREE.MeshStandardMaterial({ vertexColors: true, map: leaves(), roughness: 1 }), pieces);
    lay(rails(POST * 2 - 0.08, L), new THREE.MeshStandardMaterial({ color: 0x74787a, roughness: 0.6, metalness: 0.3 }), pieces);
  }
  if (pillars.length) {
    const im = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.85, 0.85, 1, 14).translate(0, 0.5, 0), concrete, pillars.length);
    pillars.forEach((m, i) => im.setMatrixAt(i, m));
    im.computeBoundingSphere();
    im.castShadow = opts.shadows;
    group.add(im);
  }
  if (beams.length) {
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1.4, 1.8), concrete, beams.length);
    beams.forEach((b, i) => im.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(b.x, b.y, b.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.yaw), new THREE.Vector3(b.w, 1, 1))));
    im.computeBoundingSphere();
    group.add(im);
  }
}
