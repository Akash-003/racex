import * as THREE from 'three';
import { loft, type Section } from './loft';
import type { CarKind } from '../sim/types';

// Traffic vehicles. Each type is a painted lower body and a real glass greenhouse (lofted
// sections), a painted roof, bumpers, grille, number plates, mirrors and alloy wheels.
// Geometry is built once per type and shared; each car instance owns its paint and
// lamp materials so brake lights and indicators work per car.

export type { CarKind };

interface Spec {
  body: Section[];
  glass?: Section[];
  roof?: Section[];
  wheelZ: number[];
  wheelR: number;
  track: number; // half distance between wheel centres
  front: number; // z of front face
  back: number; // z of rear face
  lampY: number;
  halfW: number;
  plateY: number;
  extra?: (g: THREE.Group, m: Mats) => void;
}

interface Mats {
  paint: THREE.MeshPhysicalMaterial;
  tail: THREE.MeshStandardMaterial;
  indL: THREE.MeshStandardMaterial;
  indR: THREE.MeshStandardMaterial;
}

const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x0c1218, roughness: 0.04, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.4 });
const trimMat = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.65, metalness: 0.1 });
const chromeMat = new THREE.MeshStandardMaterial({ color: 0xd0d4da, roughness: 0.18, metalness: 1 });
const tyreMat = new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.92 });
const alloyMat = new THREE.MeshStandardMaterial({ color: 0xaeb3bb, roughness: 0.28, metalness: 0.95 });
const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d6, emissiveIntensity: 2.5, roughness: 0.1 });
const boxMat = new THREE.MeshStandardMaterial({ color: 0xc4c7cc, roughness: 0.7 });
let plateTex: THREE.Texture[] | null = null;

function plateTextures() {
  const out: THREE.Texture[] = [];
  for (let i = 0; i < 6; i++) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 32;
    const g = c.getContext('2d')!;
    g.fillStyle = i % 2 ? '#f2d24a' : '#f4f4f0';
    g.fillRect(0, 0, 128, 32);
    g.strokeStyle = '#222';
    g.lineWidth = 2;
    g.strokeRect(2, 2, 124, 28);
    g.fillStyle = '#16161a';
    g.font = 'bold 20px sans-serif';
    const L = 'ABCDEFGHJKLMNPRSTUVWXYZ';
    const txt = `${L[(i * 7) % L.length]}${L[(i * 3 + 5) % L.length]}${10 + i * 13} ${L[(i * 11) % L.length]}${L[(i * 5 + 2) % L.length]}${L[(i + 9) % L.length]}`;
    g.fillText(txt, 10, 24);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    out.push(t);
  }
  return out;
}

const geoCache = new Map<string, THREE.BufferGeometry>();
function cached(key: string, make: () => THREE.BufferGeometry) {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g;
}

function wheelSet(g: THREE.Group, spec: Spec, kind: string) {
  const r = spec.wheelR;
  const w = r * 0.7;
  const tyre = cached(`tyre-${r}`, () => {
    const prof: THREE.Vector2[] = [];
    const hw = w / 2;
    prof.push(new THREE.Vector2(r * 0.62, -hw));
    for (let i = 0; i <= 8; i++) {
      const a = -Math.PI / 2 + (i / 8) * Math.PI;
      prof.push(new THREE.Vector2(r - hw * 0.35 + Math.cos(a) * hw * 0.35, Math.sin(a) * hw));
    }
    prof.push(new THREE.Vector2(r * 0.62, hw));
    const geo = new THREE.LatheGeometry(prof, 24);
    geo.rotateZ(Math.PI / 2);
    return geo;
  });
  const face = cached(`alloy-${r}`, () => {
    // Five-spoke alloy: a disc with five windows cut out
    const sh = new THREE.Shape();
    sh.absarc(0, 0, r * 0.63, 0, Math.PI * 2, false);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const hole = new THREE.Path();
      const a0 = a + 0.2;
      const a1 = a + (Math.PI * 2) / 5 - 0.2;
      hole.absarc(0, 0, r * 0.52, a0, a1, false);
      hole.absarc(0, 0, r * 0.2, a1, a0, true);
      sh.holes.push(hole);
    }
    const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 2, curveSegments: 20 });
    geo.rotateY(Math.PI / 2);
    return geo;
  });
  const truckish = kind === 'truck' || kind === 'bus';
  for (const z of spec.wheelZ) {
    for (const x of [-spec.track, spec.track]) {
      const t = new THREE.Mesh(tyre, tyreMat);
      t.position.set(x, r, z);
      t.castShadow = true;
      const f = new THREE.Mesh(face, truckish ? trimMat : alloyMat);
      f.position.set(x + Math.sign(x) * (w / 2 - 0.03), r, z);
      if (x < 0) f.rotation.y = Math.PI;
      g.add(t, f);
    }
  }
}

function build(kind: CarKind, spec: Spec, m: Mats) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(cached(`${kind}-body`, () => loft(spec.body, () => 0xffffff, { rings: 48, around: 32 })), m.paint);
  body.castShadow = true;
  g.add(body);
  if (spec.glass) g.add(new THREE.Mesh(cached(`${kind}-glass`, () => loft(spec.glass!, () => 0xffffff, { rings: 24, around: 28 })), glassMat));
  if (spec.roof) {
    const roof = new THREE.Mesh(cached(`${kind}-roof`, () => loft(spec.roof!, () => 0xffffff, { rings: 16, around: 28 })), m.paint);
    roof.castShadow = true;
    g.add(roof);
  }
  wheelSet(g, spec, kind);
  // Bumpers
  const bw = spec.halfW * 2 - 0.08;
  for (const [z, d] of [
    [spec.front, 1],
    [spec.back, -1],
  ] as const) {
    const bumper = new THREE.Mesh(cached(`bumper-${bw}`, () => new THREE.BoxGeometry(bw, 0.18, 0.14)), trimMat);
    bumper.position.set(0, spec.wheelR * 0.9, z - d * 0.04);
    g.add(bumper);
    const plate = new THREE.Mesh(cached('plate', () => new THREE.PlaneGeometry(0.52, 0.13)), new THREE.MeshStandardMaterial({ map: plateTex![(Math.random() * 6) | 0], roughness: 0.5 }));
    plate.position.set(0, spec.plateY, z + d * 0.035);
    if (d < 0) plate.rotation.y = Math.PI;
    g.add(plate);
  }
  // Grille between the headlights
  const grille = new THREE.Mesh(cached(`grille-${kind}`, () => new THREE.BoxGeometry(spec.halfW * 0.8, 0.16, 0.03)), trimMat);
  grille.position.set(0, spec.lampY - 0.06, spec.front + 0.005);
  g.add(grille);
  // Lamps: headlights, tail/brake lights, amber indicators
  const lampGeo = cached('lamp', () => new THREE.BoxGeometry(0.3, 0.09, 0.04));
  const indGeo = cached('ind', () => new THREE.BoxGeometry(0.1, 0.06, 0.045));
  for (const side of [-1, 1]) {
    const x = side * (spec.halfW - 0.24);
    const h = new THREE.Mesh(lampGeo, headMat);
    h.position.set(x, spec.lampY, spec.front);
    const t = new THREE.Mesh(lampGeo, m.tail);
    t.position.set(x, spec.lampY + 0.05, spec.back);
    const indF = new THREE.Mesh(indGeo, side < 0 ? m.indR : m.indL);
    indF.position.set(side * (spec.halfW - 0.07), spec.lampY, spec.front - 0.02);
    const indB = new THREE.Mesh(indGeo, side < 0 ? m.indR : m.indL);
    indB.position.set(side * (spec.halfW - 0.07), spec.lampY + 0.05, spec.back + 0.01);
    g.add(h, t, indF, indB);
  }
  spec.extra?.(g, m);
  return g;
}

function mirrors(g: THREE.Group, halfW: number, y: number, z: number, m: Mats) {
  for (const side of [-1, 1]) {
    const mir = new THREE.Mesh(cached('mirror', () => new THREE.BoxGeometry(0.2, 0.12, 0.08)), m.paint);
    mir.position.set(side * (halfW + 0.06), y, z);
    g.add(mir);
  }
}

// Shorthand: body section with a squarish cross-section
const S = (z: number, y0: number, y1: number, w: number, top = 0.92, n = 4.5): Section => ({ z, y0, y1, w, n, top });

const SPECS: Record<CarKind, Spec> = {
  hatch: {
    body: [S(-1.98, 0.32, 0.92, 0.78, 0.9, 4), S(-1.85, 0.28, 0.98, 0.85), S(-1.2, 0.26, 1.0, 0.86), S(0.6, 0.26, 0.98, 0.86), S(1.3, 0.28, 0.84, 0.85, 0.9), S(1.85, 0.32, 0.72, 0.82, 0.88, 4), S(2.0, 0.38, 0.6, 0.76, 0.85, 3.5)],
    glass: [S(-1.85, 0.96, 1.08, 0.78, 0.8, 4), S(-1.7, 0.96, 1.42, 0.78, 0.72, 4), S(0.2, 0.96, 1.46, 0.79, 0.72, 4), S(0.95, 0.96, 1.0, 0.82, 0.85, 4)],
    roof: [S(-1.68, 1.38, 1.44, 0.7, 0.9, 4), S(0.15, 1.42, 1.48, 0.71, 0.9, 4)],
    wheelZ: [1.28, -1.25],
    wheelR: 0.31,
    track: 0.76,
    front: 2.0,
    back: -1.98,
    lampY: 0.8,
    halfW: 0.86,
    plateY: 0.5,
    extra: (g, m) => mirrors(g, 0.82, 1.02, 0.85, m),
  },
  sedan: {
    body: [S(-2.35, 0.34, 0.9, 0.8, 0.9, 4), S(-2.15, 0.3, 1.0, 0.88), S(-1.4, 0.28, 1.02, 0.9), S(1.1, 0.28, 0.98, 0.9), S(1.9, 0.3, 0.84, 0.88, 0.9), S(2.3, 0.34, 0.72, 0.82, 0.88, 4), S(2.38, 0.4, 0.62, 0.74, 0.85, 3.5)],
    glass: [S(-1.6, 0.98, 1.04, 0.8, 0.8, 4), S(-1.0, 0.98, 1.42, 0.8, 0.7, 4), S(0.35, 0.98, 1.46, 0.81, 0.7, 4), S(1.2, 0.98, 1.0, 0.84, 0.85, 4)],
    roof: [S(-0.95, 1.38, 1.44, 0.72, 0.9, 4), S(0.3, 1.42, 1.48, 0.72, 0.9, 4)],
    wheelZ: [1.45, -1.4],
    wheelR: 0.32,
    track: 0.8,
    front: 2.38,
    back: -2.35,
    lampY: 0.8,
    halfW: 0.9,
    plateY: 0.52,
    extra: (g, m) => mirrors(g, 0.86, 1.04, 1.05, m),
  },
  suv: {
    body: [S(-2.35, 0.42, 1.12, 0.88, 0.92, 4.5), S(-2.2, 0.38, 1.2, 0.95), S(1.3, 0.38, 1.16, 0.95), S(2.1, 0.42, 1.0, 0.93, 0.9), S(2.38, 0.48, 0.9, 0.86, 0.88, 4)],
    glass: [S(-2.2, 1.16, 1.3, 0.88, 0.85, 5), S(-2.05, 1.16, 1.78, 0.88, 0.8, 5), S(0.6, 1.16, 1.8, 0.88, 0.8, 5), S(1.35, 1.16, 1.2, 0.9, 0.88, 5)],
    roof: [S(-2.05, 1.74, 1.82, 0.82, 0.92, 5), S(0.55, 1.76, 1.84, 0.82, 0.92, 5)],
    wheelZ: [1.45, -1.45],
    wheelR: 0.38,
    track: 0.84,
    front: 2.38,
    back: -2.35,
    lampY: 0.98,
    halfW: 0.95,
    plateY: 0.62,
    extra: (g, m) => {
      mirrors(g, 0.92, 1.24, 1.15, m);
      for (const x of [-0.6, 0.6]) {
        const rail = new THREE.Mesh(cached('rail', () => new THREE.BoxGeometry(0.05, 0.05, 2.4)), chromeMat);
        rail.position.set(x, 1.86, -0.7);
        g.add(rail);
      }
    },
  },
  pickup: {
    body: [S(-2.7, 0.42, 1.12, 0.9, 0.95, 6), S(2.0, 0.42, 1.14, 0.95, 0.95, 5), S(2.55, 0.46, 1.0, 0.92, 0.9, 4.5), S(2.7, 0.5, 0.9, 0.86, 0.88, 4)],
    glass: [S(-0.5, 1.12, 1.26, 0.88, 0.85, 5), S(-0.4, 1.12, 1.84, 0.88, 0.8, 5), S(0.9, 1.12, 1.84, 0.88, 0.8, 5), S(1.6, 1.12, 1.16, 0.9, 0.88, 5)],
    roof: [S(-0.42, 1.8, 1.88, 0.84, 0.92, 5), S(0.85, 1.8, 1.88, 0.84, 0.92, 5)],
    wheelZ: [1.75, -1.65],
    wheelR: 0.4,
    track: 0.86,
    front: 2.7,
    back: -2.7,
    lampY: 1.0,
    halfW: 0.95,
    plateY: 0.66,
    extra: (g, m) => {
      mirrors(g, 0.92, 1.3, 1.2, m);
      // Open bed: dark floor inset from the top of the body
      const bed = new THREE.Mesh(cached('bed', () => new THREE.BoxGeometry(1.7, 0.04, 2.1)), trimMat);
      bed.position.set(0, 1.1, -1.55);
      g.add(bed);
    },
  },
  van: {
    body: [S(-2.6, 0.36, 1.25, 0.98, 0.96, 6), S(1.5, 0.34, 1.25, 1.0, 0.96, 6), S(2.3, 0.36, 1.1, 0.98, 0.92, 5), S(2.6, 0.42, 0.92, 0.92, 0.9, 4)],
    glass: [S(1.0, 1.22, 1.3, 0.95, 0.9, 6), S(1.15, 1.22, 2.0, 0.95, 0.9, 6), S(2.3, 1.22, 1.28, 0.97, 0.92, 6)],
    roof: [S(-2.6, 1.24, 2.1, 0.98, 0.95, 7), S(1.12, 1.24, 2.1, 0.98, 0.95, 7)],
    wheelZ: [1.75, -1.75],
    wheelR: 0.36,
    track: 0.88,
    front: 2.6,
    back: -2.6,
    lampY: 0.9,
    halfW: 1.0,
    plateY: 0.55,
    extra: (g, m) => mirrors(g, 1.0, 1.5, 1.6, m),
  },
  truck: {
    body: [S(2.4, 0.55, 1.6, 1.16, 0.96, 6), S(4.2, 0.55, 1.55, 1.18, 0.95, 6), S(4.5, 0.6, 1.3, 1.12, 0.9, 4.5)],
    glass: [S(3.3, 1.55, 1.62, 1.12, 0.95, 6), S(3.4, 1.55, 2.45, 1.12, 0.92, 6), S(4.35, 1.55, 1.6, 1.12, 0.92, 6)],
    roof: [S(2.4, 1.58, 2.62, 1.16, 0.95, 7), S(3.38, 1.58, 2.62, 1.16, 0.95, 7)],
    wheelZ: [3.6, -2.4, -3.5],
    wheelR: 0.5,
    track: 1.0,
    front: 4.5,
    back: -4.52,
    lampY: 1.0,
    halfW: 1.18,
    plateY: 0.75,
    extra: (g, m) => {
      mirrors(g, 1.2, 2.0, 3.9, m);
      const box = new THREE.Mesh(cached('cargo', () => new THREE.BoxGeometry(2.5, 2.55, 6.8)), boxMat);
      box.position.set(0, 2.15, -1.1);
      box.castShadow = true;
      const chassis = new THREE.Mesh(cached('chassis', () => new THREE.BoxGeometry(1.5, 0.3, 8.8)), trimMat);
      chassis.position.set(0, 0.72, -0.1);
      g.add(box, chassis);
    },
  },
  bus: {
    body: [S(-5.5, 0.4, 3.0, 1.26, 0.95, 8), S(5.3, 0.4, 3.0, 1.27, 0.95, 8), S(5.5, 0.45, 2.9, 1.2, 0.93, 6)],
    wheelZ: [3.6, -3.4],
    wheelR: 0.5,
    track: 1.05,
    front: 5.5,
    back: -5.5,
    lampY: 0.9,
    halfW: 1.27,
    plateY: 0.6,
    extra: (g, m) => {
      mirrors(g, 1.3, 2.3, 5.2, m);
      // Window band down both sides and a big windscreen
      for (const side of [-1, 1]) {
        const band = new THREE.Mesh(cached('busband', () => new THREE.BoxGeometry(0.04, 1.0, 9.6)), glassMat);
        band.position.set(side * 1.265, 2.05, -0.2);
        g.add(band);
      }
      const ws = new THREE.Mesh(cached('busws', () => new THREE.BoxGeometry(2.3, 1.3, 0.04)), glassMat);
      ws.position.set(0, 1.95, 5.51);
      g.add(ws);
    },
  },
};

export interface CarModel {
  root: THREE.Group;
  variants: Record<CarKind, THREE.Group>;
  setColor(hex: number): void;
  /** brake 0..1; signal -1 left, 1 right, 0 off; blink is a 0/1 flasher phase. */
  setLights(brake: number, signal: number, blink: boolean): void;
}

export function buildCar(): CarModel {
  plateTex ??= plateTextures();
  const root = new THREE.Group();
  const m: Mats = {
    paint: new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.28, metalness: 0.45, clearcoat: 1, clearcoatRoughness: 0.06 }),
    tail: new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff1a10, emissiveIntensity: 0.8 }),
    indL: new THREE.MeshStandardMaterial({ color: 0x6a3a00, emissive: 0xff8a00, emissiveIntensity: 0 }),
    indR: new THREE.MeshStandardMaterial({ color: 0x6a3a00, emissive: 0xff8a00, emissiveIntensity: 0 }),
  };
  const variants = {} as Record<CarKind, THREE.Group>;
  for (const kind of Object.keys(SPECS) as CarKind[]) {
    variants[kind] = build(kind, SPECS[kind], m);
    root.add(variants[kind]);
  }
  return {
    root,
    variants,
    setColor(hex: number) {
      m.paint.color.setHex(hex);
    },
    setLights(brake, signal, blink) {
      m.tail.emissiveIntensity = 0.8 + brake * 3.5;
      // Cars face +z along their lane; "left" is the driver's left (+x in car space).
      m.indL.emissiveIntensity = signal < 0 && blink ? 4 : 0;
      m.indR.emissiveIntensity = signal > 0 && blink ? 4 : 0;
    },
  };
}
