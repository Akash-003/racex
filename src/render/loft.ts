import * as THREE from 'three';

// Lofted hulls: a smooth body skinned over cross-sections placed along z.
// Each section is a superellipse, so it can range from round (n=2) to boxy with
// soft corners (n≈4). Colour is painted per vertex by a callback, which lets one
// mesh carry the paint, a livery stripe and dark window bands.

export interface Section {
  z: number;
  y0: number; // bottom
  y1: number; // top
  w: number; // half width
  n?: number; // superellipse exponent
  /** Optional narrower top (tumblehome), as a share of `w` at the top edge. */
  top?: number;
}

export type Painter = (z: number, y: number, x: number, section: { y0: number; y1: number; w: number }) => number;

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

/** Catmull-Rom interpolate a number across sections. */
function cr(p0: number, p1: number, p2: number, p3: number, t: number) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

export function loft(sections: Section[], paint: Painter, opts: { rings?: number; around?: number } = {}) {
  const rings = opts.rings ?? 48;
  const around = opts.around ?? 28;
  const S = sections;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  const sample = (u: number) => {
    // u in [0, S.length-1]
    const i = Math.min(S.length - 2, Math.floor(u));
    const t = u - i;
    const a = S[Math.max(0, i - 1)]!;
    const b = S[i]!;
    const d = S[i + 1]!;
    const e = S[Math.min(S.length - 1, i + 2)]!;
    const f = (k: (s: Section) => number) => cr(k(a), k(b), k(d), k(e), t);
    return {
      z: f((s) => s.z),
      y0: f((s) => s.y0),
      y1: f((s) => s.y1),
      w: Math.max(0.001, f((s) => s.w)),
      n: lerp(b.n ?? 3, d.n ?? 3, t),
      top: lerp(b.top ?? 1, d.top ?? 1, t),
    };
  };
  for (let r = 0; r <= rings; r++) {
    const s = sample((r / rings) * (S.length - 1));
    const mid = (s.y0 + s.y1) / 2;
    const h = (s.y1 - s.y0) / 2;
    for (let k = 0; k < around; k++) {
      const a = (k / around) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const ex = 2 / s.n;
      const yy = mid + h * Math.sign(sa) * Math.abs(sa) ** ex;
      const taper = lerp(1, s.top, Math.max(0, (yy - mid) / h));
      const xx = s.w * taper * Math.sign(ca) * Math.abs(ca) ** ex;
      pos.push(xx, yy, s.z);
      c.setHex(paint(s.z, yy, xx, s));
      col.push(c.r, c.g, c.b);
    }
  }
  for (let r = 0; r < rings; r++) {
    for (let k = 0; k < around; k++) {
      const a = r * around + k;
      const b = r * around + ((k + 1) % around);
      const d = a + around;
      const e = b + around;
      idx.push(a, b, d, b, e, d);
    }
  }
  // Cap both ends
  for (const [ring, flip] of [
    [0, true],
    [rings, false],
  ] as const) {
    const s = sample((ring / rings) * (S.length - 1));
    const centre = pos.length / 3;
    pos.push(0, (s.y0 + s.y1) / 2, s.z);
    c.setHex(paint(s.z, (s.y0 + s.y1) / 2, 0, s));
    col.push(c.r, c.g, c.b);
    for (let k = 0; k < around; k++) {
      const a = ring * around + k;
      const b = ring * around + ((k + 1) % around);
      if (flip) idx.push(centre, b, a);
      else idx.push(centre, a, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}
