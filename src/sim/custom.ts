import { Track, type TrackSample, type TrackTheme, STRIP_PIECE } from './track';

// Tracks players make from real roads. The road is stored as points in whole centimetres, so
// every device rebuilds exactly the same track from the same data.

/** Metres between stored road points, and between stored heights. */
export const POINT_GAP = 10;
export const HEIGHT_GAP = 40;
/** Metres between stored road widths. */
export const WIDTH_GAP = 20;
/** Half widths a street may have, metres. */
export const NARROWEST = 3.8;
export const WIDEST = 8;
/** How long a track may be, start to finish, metres. */
export const MIN_LENGTH = 2000;
export const MAX_LENGTH = 8000;

export type CustomLook = Extract<TrackTheme, 'street' | 'city' | 'forest' | 'alpine'>;
export const CUSTOM_LOOKS: CustomLook[] = ['street', 'city', 'forest', 'alpine'];

export interface CustomTrack {
  id: string;
  name: string;
  /** The area it runs through, such as "Indiranagar, Bengaluru". */
  place: string;
  look: CustomLook;
  /** Where the track's 0, 0 lies on the map. */
  origin: { lng: number; lat: number };
  /** The points the player chose, to edit the track later. */
  stops: [number, number][];
  /** The road: x, z, x, z... in centimetres, one point every POINT_GAP. */
  road: number[];
  /** Height in centimetres, one every HEIGHT_GAP. */
  heights: number[];
  /** Half the width of the road in centimetres, one every WIDTH_GAP. Tracks made before widths were kept have none. */
  widths?: number[];
  /** Pillars of a metro line in the middle of the road, metres along it. */
  posts?: number[];
  /** Street names, and how far along each one starts, metres. */
  streets: [number, string][];
  /** Bends on the way. */
  corners: number;
  made: number;
}

/** A smooth curve through evenly spaced values. */
function through(v: (i: number) => number, i: number, t: number) {
  const a = v(i - 1);
  const b = v(i);
  const c = v(i + 1);
  const d = v(i + 2);
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}

export function customTrack(def: Pick<CustomTrack, 'road' | 'heights' | 'look' | 'widths' | 'posts'> & Partial<Pick<CustomTrack, 'origin'>>): Track {
  const n = def.road.length / 2;
  // Past the ends the road runs straight on.
  const reach = (get: (i: number) => number, count: number) => (i: number) =>
    i < 0 ? get(0) + (get(0) - get(1)) * -i : i >= count ? get(count - 1) + (get(count - 1) - get(count - 2)) * (i - count + 1) : get(i);
  const x = reach((i) => def.road[i * 2]! / 100, n);
  const z = reach((i) => def.road[i * 2 + 1]! / 100, n);
  const h = reach((i) => def.heights[i]! / 100, def.heights.length);
  const length = (n - 1) * POINT_GAP;
  const samples: TrackSample[] = [];
  for (let s = 0; s <= length; s++) {
    const i = Math.floor(s / POINT_GAP);
    const t = s / POINT_GAP - i;
    const j = Math.floor(s / HEIGHT_GAP);
    samples.push({ px: through(x, i, t), pz: through(z, i, t), py: through(h, j, s / HEIGHT_GAP - j), hx: 0, hz: 1, curve: 0 });
  }
  const at = (i: number) => samples[Math.max(0, Math.min(length, i))]!;
  const turn = new Float64Array(length + 1);
  for (let i = 0; i <= length; i++) {
    const a = at(i - 3);
    const b = at(i + 3);
    const l = Math.hypot(b.px - a.px, b.pz - a.pz) || 1;
    samples[i]!.hx = (b.px - a.px) / l;
    samples[i]!.hz = (b.pz - a.pz) / l;
  }
  for (let i = 0; i <= length; i++) {
    const a = at(i - 1);
    const b = at(i + 1);
    // Right turns are positive, as in the built-in tracks. The angle over two metres is tiny.
    turn[i] = (a.hz * b.hx - a.hx * b.hz) / -2;
  }
  for (let i = 0; i <= length; i++) {
    let sum = 0;
    for (let k = -6; k <= 6; k++) sum += turn[Math.max(0, Math.min(length, i + k))]!;
    samples[i]!.curve = sum / 13;
  }
  const track = new Track({ samples });
  track.theme = def.look;
  track.real = true;
  track.autos = def.look === 'street' && !!def.origin && southAsia(def.origin);
  const { widths } = def;
  if (widths && def.look === 'street') {
    track.posts = def.posts ?? [];
    track.strips = stripsBetween(track.posts);
    track.widths = Float32Array.from(samples, (_, s) => {
      const i = Math.min(widths.length - 1, Math.floor(s / WIDTH_GAP));
      const a = widths[i]!;
      return (a + ((widths[i + 1] ?? a) - a) * (s / WIDTH_GAP - Math.floor(s / WIDTH_GAP))) / 100;
    });
  }
  return track;
}

/** The planted strip follows the pillars, and opens after every sixth so riders can change sides. */
function stripsBetween(posts: number[]): [number, number][] {
  const out: [number, number][] = [];
  let run = 0;
  posts.forEach((s, i) => {
    const last = out[out.length - 1];
    if (last && s - posts[i - 1]! < 40 && run < 6) {
      last[1] = s + STRIP_PIECE;
      run++;
    } else {
      out.push([s - STRIP_PIECE, s + STRIP_PIECE]);
      run = 1;
    }
  });
  return out;
}
/** India and its neighbours, roughly. */
export const southAsia = ({ lng, lat }: { lng: number; lat: number }) => lng > 60 && lng < 97 && lat > 5 && lat < 37;

const num = (v: unknown, limit: number) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= limit;
/** Checks a track that comes from storage or from someone else. Returns null when it can't be raced. */
export function readCustom(raw: unknown): CustomTrack | null {
  const t = raw as CustomTrack;
  if (!t || typeof t !== 'object') return null;
  const whole = (v: unknown, from: number, to: number) => Array.isArray(v) && v.length >= from && v.length <= to && v.every((n) => Number.isInteger(n) && Math.abs(n) < 2e6);
  // The run-off past the finish is part of the road.
  const most = (MAX_LENGTH + 1000) / POINT_GAP;
  if (!whole(t.road, 2 * 120, 2 * most) || t.road.length % 2 || !whole(t.heights, 4, most)) return null;
  const length = (t.road.length / 2 - 1) * POINT_GAP;
  if (t.heights.length < length / HEIGHT_GAP) return null;
  for (let i = 2; i < t.road.length; i += 2) {
    const d = Math.hypot(t.road[i]! - t.road[i - 2]!, t.road[i + 1]! - t.road[i - 1]!) / 100;
    if (d < POINT_GAP * 0.8 || d > POINT_GAP * 1.1) return null;
  }
  if (!t.origin || !num(t.origin.lng, 180) || !num(t.origin.lat, 85) || !CUSTOM_LOOKS.includes(t.look)) return null;
  const text = (v: unknown, max: number) => String(v ?? '').replace(/[\p{C}<>]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max);
  return {
    id: text(t.id, 24).replace(/[^\w-]/g, '') || 'my-track',
    name: text(t.name, 28) || 'My track',
    place: text(t.place, 60),
    look: t.look,
    origin: { lng: t.origin.lng, lat: t.origin.lat },
    stops: (Array.isArray(t.stops) ? t.stops : []).filter((p) => Array.isArray(p) && num(p[0], 180) && num(p[1], 85)).slice(0, 30).map((p) => [p[0], p[1]]),
    road: t.road,
    heights: t.heights,
    ...(whole(t.widths, Math.floor(length / WIDTH_GAP), most) && t.widths!.every((w) => w >= NARROWEST * 100 && w <= WIDEST * 100) ? { widths: t.widths } : {}),
    ...(whole(t.posts, 1, 400) ? { posts: t.posts!.filter((s) => s >= 0 && s < length) } : {}),
    streets: (Array.isArray(t.streets) ? t.streets : []).filter((q) => Array.isArray(q) && num(q[0], 2e4)).slice(0, 60).map((q) => [q[0], text(q[1], 40)]),
    corners: Math.max(0, Math.min(500, Math.floor(Number(t.corners)) || 0)),
    made: Number(t.made) || 0,
  };
}
