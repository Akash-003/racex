// The track is a centreline sampled every metre. Everything in the simulation
// lives in track space: `s` = metres along the track, `x` = metres right of centre.
// The renderer turns track space into world space with `worldAt`.

export const ROAD_HALF_WIDTH = 7; // 4 lanes of 3.5 m
export const LANES = [-5.25, -1.75, 1.75, 5.25]; // left two oncoming, right two with us
export const SHOULDER = 3; // gravel beyond the asphalt before the hard edge

/** The same on a real street, where a kerb and footpath follow. */
export const STREET_SHOULDER = 1;
/** A street with less asphalt than this each side of its centre has one lane each way. */
export const TWO_LANES = 5.6;

/** Half the thickness of a pillar, and of the planted strip it stands in. */
export const POST = 0.75;
/** The strip is laid in pieces this long. */
export const STRIP_PIECE = 4;

export interface TrackSection {
  length: number; // metres
  curve: number; // curvature at the section's peak, 1/radius (positive = right turn)
  hill: number; // height change over the section, metres
}

export interface TrackSample {
  px: number;
  pz: number;
  py: number;
  hx: number; // heading (unit vector, forward)
  hz: number;
  curve: number;
}

/** Metres of road after the finish line. */
export const FINISH_RUNOFF = 400;

export type TrackTheme = 'coast' | 'canyon' | 'forest' | 'alpine' | 'city' | 'street';

export class Track {
  readonly samples: TrackSample[] = [];
  /** Which scenery the renderer builds around this road. */
  theme: TrackTheme = 'coast';
  /** Follows real roads, which may pass close to themselves. */
  real = false;
  /** Half the width of the asphalt at every metre, where it changes along the way. */
  widths: Float32Array | null = null;
  /** Pillars standing in the middle of the road, such as a metro line's: metres along it. */
  posts: number[] = [];
  /** The planted strip between the pillars, from and to, with gaps to change sides. */
  strips: [number, number][] = [];
  /** Auto-rickshaws share the road. */
  autos = false;
  readonly length: number;
  /** Where the race ends; the road keeps going past it so riders can slow down. */
  readonly finishLine: number;

  /** Made from bends and hills in order, or from ready samples one metre apart. */
  constructor(shape: TrackSection[] | { samples: TrackSample[] }) {
    if ('samples' in shape) this.samples = shape.samples;
    else this.lay(shape);
    this.length = this.samples.length - 1;
    this.finishLine = this.length - FINISH_RUNOFF;
  }

  private lay(sections: TrackSection[]) {
    let px = 0;
    let pz = 0;
    let py = 0;
    let heading = 0; // radians, 0 = +z
    for (const sec of sections) {
      const n = Math.max(1, Math.round(sec.length));
      for (let i = 0; i < n; i++) {
        const t = i / n;
        // Ease curvature and height in and out so bends and hills feel smooth.
        const ease = Math.sin(Math.PI * t);
        const curve = sec.curve * ease;
        const slope = (sec.hill / n) * (1 - Math.cos(2 * Math.PI * t));
        this.samples.push({ px, pz, py, hx: Math.sin(heading), hz: Math.cos(heading), curve });
        heading -= curve; // one metre per sample
        px += Math.sin(heading);
        pz += Math.cos(heading);
        py += slope;
      }
    }
  }

  sample(s: number): TrackSample {
    const i = Math.max(0, Math.min(this.samples.length - 1, Math.floor(s)));
    return this.samples[i]!;
  }

  /** World position of a point at track distance `s`, `x` metres right of centre. */
  worldAt(s: number, x: number, out: { x: number; y: number; z: number }) {
    const clamped = Math.max(0, Math.min(this.length - 0.001, s));
    const i = Math.floor(clamped);
    const f = clamped - i;
    const a = this.samples[i]!;
    const b = this.samples[Math.min(i + 1, this.samples.length - 1)]!;
    const hx = a.hx + (b.hx - a.hx) * f;
    const hz = a.hz + (b.hz - a.hz) * f;
    // Right of heading (hx, hz) on the ground plane is (-hz, hx).
    out.x = a.px + (b.px - a.px) * f - hz * x;
    out.z = a.pz + (b.pz - a.pz) * f + hx * x;
    out.y = a.py + (b.py - a.py) * f;
    return out;
  }

  /** Half the width of the asphalt. */
  half(s: number) {
    const w = this.widths;
    return w ? w[Math.max(0, Math.min(w.length - 1, Math.floor(s)))]! : ROAD_HALF_WIDTH;
  }

  /** How far from the centre the hard edge is. */
  edge(s: number) {
    return this.widths ? this.half(s) + STREET_SHOULDER : ROAD_HALF_WIDTH + SHOULDER;
  }

  /** The centres of the lanes: two each way, or one each way on a narrow street. */
  lanes(s: number): readonly number[] {
    if (!this.widths) return LANES;
    const h = this.half(s);
    return h < TWO_LANES ? [-h / 2, h / 2] : LANES.map((x) => (x * h) / ROAD_HALF_WIDTH);
  }

  /**
   * `worldAt` for scenery, which is laid out beside a road of the usual width:
   * the point the same distance beyond the edge of the road as it is here.
   */
  roadside(s: number, x: number, out: { x: number; y: number; z: number }) {
    if (!this.widths) return this.worldAt(s, x, out);
    const d = Math.abs(x);
    const h = this.half(s);
    const real = d <= ROAD_HALF_WIDTH ? (d * h) / ROAD_HALF_WIDTH : h + Math.min(d - ROAD_HALF_WIDTH, SHOULDER) * (STREET_SHOULDER / SHOULDER) + Math.max(0, d - ROAD_HALF_WIDTH - SHOULDER);
    return this.worldAt(s, x < 0 ? -real : real, out);
  }

  headingAt(s: number) {
    const a = this.sample(s);
    return Math.atan2(a.hx, a.hz);
  }
}

/** Coastal highway: about 7 km of sweepers, a few tight bends and rolling hills. */
export function coastalHighway(): Track {
  const R = (radius: number) => 1 / radius;
  const first: TrackSection[] = [
    { length: 320, curve: 0, hill: 0 },
    { length: 260, curve: R(220), hill: 6 },
    { length: 200, curve: 0, hill: -4 },
    { length: 300, curve: -R(260), hill: 10 },
    { length: 180, curve: 0, hill: 0 },
    { length: 160, curve: R(120), hill: -8 },
    { length: 140, curve: -R(140), hill: 0 },
    { length: 400, curve: 0, hill: 14 },
    { length: 280, curve: R(300), hill: -14 },
    { length: 220, curve: -R(180), hill: 4 },
    { length: 160, curve: 0, hill: 0 },
    { length: 180, curve: R(110), hill: 0 },
    { length: 260, curve: 0, hill: -8 },
    { length: 340, curve: -R(320), hill: 8 },
    { length: 200, curve: R(200), hill: 0 },
    { length: 220, curve: 0, hill: 6 },
    { length: 180, curve: -R(130), hill: -6 },
    { length: 400, curve: 0, hill: 0 },
  ];
  // The second half mirrors the first half's bends with gentler hills.
  const second = first.slice(1, 13).map((sec) => ({ length: sec.length, curve: -sec.curve * 0.9, hill: -sec.hill * 0.6 }));
  return new Track([...first, ...second, { length: 700, curve: 0, hill: 0 }]);
}

/** Red Canyon: about 6 km through a desert gorge, tighter bends and bigger climbs. */
export function redCanyon(): Track {
  const R = (radius: number) => 1 / radius;
  const t = new Track([
    { length: 300, curve: 0, hill: 0 },
    { length: 220, curve: -R(150), hill: 10 },
    { length: 160, curve: R(95), hill: 6 },
    { length: 240, curve: 0, hill: 18 },
    { length: 180, curve: R(80), hill: -6 },
    { length: 200, curve: -R(110), hill: -14 },
    { length: 300, curve: 0, hill: -10 },
    { length: 260, curve: R(240), hill: 12 },
    { length: 140, curve: -R(75), hill: 0 },
    { length: 140, curve: R(75), hill: 0 },
    { length: 340, curve: 0, hill: 22 },
    { length: 220, curve: -R(130), hill: -8 },
    { length: 200, curve: R(160), hill: -16 },
    { length: 180, curve: -R(90), hill: 4 },
    { length: 280, curve: 0, hill: -12 },
    { length: 240, curve: R(120), hill: 8 },
    { length: 160, curve: -R(85), hill: 6 },
    { length: 320, curve: 0, hill: -14 },
    { length: 220, curve: -R(200), hill: 0 },
    { length: 180, curve: R(100), hill: -6 },
    { length: 260, curve: 0, hill: 4 },
    { length: 200, curve: -R(140), hill: 0 },
    { length: 600, curve: 0, hill: 0 },
  ]);
  t.theme = 'canyon';
  return t;
}

/** Timber Valley: about 6.5 km of long, flowing bends between wooded hills. */
export function timberValley(): Track {
  const R = (radius: number) => 1 / radius;
  const t = new Track([
    { length: 340, curve: 0, hill: 0 },
    { length: 320, curve: R(260), hill: 5 },
    { length: 300, curve: -R(220), hill: -6 },
    { length: 260, curve: 0, hill: 7 },
    { length: 280, curve: -R(190), hill: 0 },
    { length: 260, curve: R(170), hill: -8 },
    { length: 420, curve: 0, hill: -5 },
    { length: 300, curve: R(240), hill: 9 },
    { length: 200, curve: -R(130), hill: 3 },
    { length: 200, curve: R(140), hill: -4 },
    { length: 380, curve: 0, hill: 10 },
    { length: 340, curve: -R(280), hill: -9 },
    { length: 240, curve: R(180), hill: 0 },
    { length: 300, curve: 0, hill: -6 },
    { length: 260, curve: -R(160), hill: 5 },
    { length: 300, curve: R(210), hill: 4 },
    { length: 360, curve: 0, hill: -7 },
    { length: 280, curve: R(200), hill: 0 },
    { length: 260, curve: -R(170), hill: 6 },
    { length: 700, curve: 0, hill: 0 },
  ]);
  t.theme = 'forest';
  return t;
}

/** Frost Pass: about 5.5 km over a snowbound pass: tight bends, a long climb and a fast descent. */
export function frostPass(): Track {
  const R = (radius: number) => 1 / radius;
  const t = new Track([
    { length: 280, curve: 0, hill: 4 },
    { length: 200, curve: R(110), hill: 14 },
    { length: 180, curve: -R(80), hill: 12 },
    { length: 220, curve: 0, hill: 16 },
    { length: 180, curve: -R(95), hill: 12 },
    { length: 200, curve: R(85), hill: 14 },
    { length: 260, curve: 0, hill: 18 },
    { length: 240, curve: R(150), hill: 10 },
    { length: 160, curve: -R(75), hill: 6 },
    { length: 160, curve: R(75), hill: 0 },
    { length: 300, curve: 0, hill: -10 },
    { length: 220, curve: -R(120), hill: -16 },
    { length: 200, curve: R(100), hill: -14 },
    { length: 320, curve: 0, hill: -22 },
    { length: 200, curve: -R(90), hill: -10 },
    { length: 220, curve: R(130), hill: -14 },
    { length: 260, curve: 0, hill: -12 },
    { length: 200, curve: R(95), hill: -6 },
    { length: 220, curve: -R(110), hill: -8 },
    { length: 300, curve: -R(260), hill: 0 },
    { length: 640, curve: 0, hill: 0 },
  ]);
  t.theme = 'alpine';
  return t;
}

/** Midnight City: about 6 km of downtown expressway, nearly flat, with long straights and hard corners. */
export function midnightCity(): Track {
  const R = (radius: number) => 1 / radius;
  const t = new Track([
    { length: 420, curve: 0, hill: 0 },
    { length: 200, curve: R(120), hill: 0 },
    { length: 380, curve: 0, hill: 5 },
    { length: 180, curve: -R(100), hill: 0 },
    { length: 300, curve: 0, hill: -5 },
    { length: 200, curve: -R(130), hill: 0 },
    { length: 460, curve: 0, hill: 0 },
    { length: 200, curve: R(110), hill: 4 },
    { length: 260, curve: 0, hill: 0 },
    { length: 220, curve: R(140), hill: -4 },
    { length: 340, curve: 0, hill: 0 },
    { length: 180, curve: -R(95), hill: 0 },
    { length: 180, curve: R(105), hill: 3 },
    { length: 480, curve: 0, hill: 0 },
    { length: 220, curve: -R(150), hill: -3 },
    { length: 300, curve: 0, hill: 0 },
    { length: 200, curve: R(115), hill: 0 },
    { length: 260, curve: 0, hill: 4 },
    { length: 200, curve: -R(125), hill: -4 },
    { length: 760, curve: 0, hill: 0 },
  ]);
  t.theme = 'city';
  return t;
}

export interface TrackInfo {
  id: string;
  name: string;
  blurb: string;
  build: () => Track;
}

export const TRACKS: TrackInfo[] = [
  { id: 'coast', name: 'Coastal Highway', blurb: 'Fast sweepers above the sea', build: coastalHighway },
  { id: 'forest', name: 'Timber Valley', blurb: 'Flowing bends through misty pines', build: timberValley },
  { id: 'canyon', name: 'Red Canyon', blurb: 'Tight bends through a desert gorge', build: redCanyon },
  { id: 'alpine', name: 'Frost Pass', blurb: 'A snowbound climb and a fast way down', build: frostPass },
  { id: 'city', name: 'Midnight City', blurb: 'Downtown straights under the lights', build: midnightCity },
];
