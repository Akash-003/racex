import * as THREE from 'three';
import type { CarKind } from '../sim/types';

// Traffic vehicles. Each body is one moulded shell: cross-sections along the car follow side
// profiles (sill, beltline, roofline), with the wheel arches cut into the lower edge. Windows,
// pillars, door seams, lamps and grille are painted onto the shell by the shader, so they
// follow its curves. Geometry is built once per type and shared; each car owns its paint and
// lamp uniforms, so brake lights and indicators work per car.

export type { CarKind };

/** A side profile: [z, value] pairs from the back to the front. */
type Curve = [number, number][];

interface Shell {
  front: number;
  back: number;
  halfW: number;
  sill: number;
  belt: Curve; // bottom edge of the side windows
  top: Curve; // bonnet, windscreen, roof and tail
  roofW: number; // roof width as a share of the body width
  wheelZ: number[];
  wheelR: number;
  track: number; // half distance between wheel centres
  glass: [number, number]; // side windows, from and to
  pillars: number[]; // dividers between side windows
  doors: number[]; // door seams
  screen: [number, number]; // windscreen, foot and head
  rear: [number, number]; // rear window, foot and head (equal: none)
  lampY: number;
  lampH: number;
  tail: [number, number]; // tail lamps, bottom and top
  grille: [number, number, number]; // bottom, top, half width
  clad: number; // height of the black plastic round the bottom
  plateY: number;
  nose?: number; // how far the corners round off
  extra?: (g: THREE.Group, m: Paint) => void;
}

interface Paint {
  shell: THREE.MeshPhysicalMaterial;
  color: { value: THREE.Color };
  brake: { value: number };
  indL: { value: number };
  indR: { value: number };
}

const trimMat = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.65, metalness: 0.1 });
const chromeMat = new THREE.MeshStandardMaterial({ color: 0xd0d4da, roughness: 0.18, metalness: 1 });
const tyreMat = new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.92 });
const alloyMat = new THREE.MeshStandardMaterial({ color: 0x9da2aa, roughness: 0.3, metalness: 0.95 });
const hubMat = new THREE.MeshStandardMaterial({ color: 0x0c0c0e, roughness: 0.9 });
const boxMat = new THREE.MeshStandardMaterial({ color: 0xc4c7cc, roughness: 0.55 });
const markerMat = new THREE.MeshStandardMaterial({ color: 0x6a3a00, emissive: 0xff8a00, emissiveIntensity: 1.2 });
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

function wheelSet(g: THREE.Group, spec: Shell, kind: string) {
  const r = spec.wheelR;
  const w = r * 0.62;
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
      const hub = new THREE.Mesh(cached(`hub-${r}`, () => new THREE.CylinderGeometry(r * 0.64, r * 0.64, w * 0.5, 20).rotateZ(Math.PI / 2)), hubMat);
      hub.position.set(x, r, z);
      g.add(t, f, hub);
    }
  }
}


const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

/** Read a profile at z, with its corners eased over a few centimetres. */
function read(curve: Curve, z: number, soft: number) {
  const at = (q: number) => {
    if (q <= curve[0]![0]) return curve[0]![1];
    for (let i = 1; i < curve.length; i++) {
      const [z1, v1] = curve[i]!;
      if (q <= z1) {
        const [z0, v0] = curve[i - 1]!;
        return lerp(v0, v1, (q - z0) / (z1 - z0));
      }
    }
    return curve[curve.length - 1]![1];
  };
  return (at(z - soft) + 2 * at(z - soft / 2) + 2 * at(z) + 2 * at(z + soft / 2) + at(z + soft)) / 8;
}

/**
 * The shell mesh. `aZone` runs round each cross-section: below 0 is the underside, 0 to 1 the
 * side from sill to beltline, 1 to 2 the side windows, 2 to 3 the roof or bonnet.
 */
function shellGeometry(c: Shell) {
  const soft = 0.09;
  const nose = c.nose ?? 0.3;
  const arch = c.wheelR * 1.17;
  // Rings: even along the body, denser at the rounded ends and round the wheel arches.
  const zs = new Set<number>();
  const add = (z: number) => z > c.back && z < c.front && zs.add(Math.round(z * 500) / 500);
  for (let z = c.back; z < c.front; z += 0.075) add(z);
  for (let i = 0; i <= 8; i++) {
    const e = nose * (1 - Math.cos((i / 8) * (Math.PI / 2)));
    add(c.back + 0.002 + e);
    add(c.front - 0.002 - e);
  }
  for (const w of c.wheelZ) for (let i = 0; i <= 14; i++) add(w + arch * Math.cos((i / 14) * Math.PI));
  const rings = [...zs].sort((a, b) => a - b);

  const pos: number[] = [];
  const zone: number[] = [];
  let around = 0;
  for (const z of rings) {
    // Plan view: the corners round off towards both ends.
    const end = Math.min(z - c.back, c.front - z);
    const k = clamp01(1 - end / nose);
    const w = c.halfW * (1 - 0.13 * k * k - 0.05 * k ** 6);
    const lip = 0.05 * k ** 5; // the ends tuck in at the top and bottom
    const top = read(c.top, z, soft) - lip;
    const belt = Math.min(read(c.belt, z, soft), top - 0.07);
    let sill = c.sill + lip;
    for (const wz of c.wheelZ) {
      const d = Math.abs(z - wz);
      if (d < arch) sill = Math.max(sill, c.wheelR + Math.sqrt(arch * arch - d * d));
    }
    sill = Math.min(sill, belt - 0.05);
    const tall = clamp01((top - belt - 0.07) / 0.35); // 0 over the bonnet, 1 in the cabin
    const beltX = w * 0.965;
    const roofX = w * lerp(0.86, c.roofW, tall);
    const edgeY = lerp(top - 0.035, top - 0.075, tall);
    const half: [number, number, number][] = [
      [0, sill, -1],
      [w * 0.6, sill, -0.6],
      [w * 0.955, sill, -0.05],
    ];
    const SIDE = 9;
    const full = belt - c.sill;
    for (let i = 0; i <= SIDE; i++) {
      const y = lerp(sill, belt, i / SIDE);
      const t = clamp01((y - c.sill) / full);
      // Widest a little above the middle, with a crease running along the shoulder.
      const bulge = t < 0.55 ? 1 - 0.05 * (1 - t / 0.55) ** 2 : 1 - 0.03 * ((t - 0.55) / 0.45) ** 2;
      const crease = 0.012 * Math.max(0, 1 - Math.abs(t - 0.8) / 0.1);
      half.push([w * bulge + crease, y, i / SIDE]);
    }
    const SIDEGLASS = 5;
    for (let i = 1; i <= SIDEGLASS; i++) {
      const t = i / SIDEGLASS;
      const bow = 0.03 * Math.sin(t * Math.PI) * tall;
      half.push([lerp(beltX - 0.012 * tall, roofX, t) + bow, lerp(belt, edgeY, t), 1 + t]);
    }
    const ROOF = 6;
    for (let i = 1; i <= ROOF; i++) {
      const t = i / ROOF;
      const a = t * (Math.PI / 2);
      half.push([roofX * Math.cos(a) ** 0.75 * (i === ROOF ? 0 : 1), edgeY + (top - edgeY) * Math.sin(a) ** 0.8, 2 + t]);
    }
    const loop = [...half, ...half.slice(1, -1).reverse().map(([x, y, v]) => [-x, y, v] as [number, number, number])];
    around = loop.length;
    for (const [x, y, v] of loop) {
      pos.push(x, y, z);
      zone.push(v);
    }
  }
  const idx: number[] = [];
  for (let r = 0; r < rings.length - 1; r++)
    for (let k = 0; k < around; k++) {
      const a = r * around + k;
      const b = r * around + ((k + 1) % around);
      idx.push(a, b, a + around, b, b + around, a + around);
    }
  // Close the ends.
  for (const [r, flip] of [
    [0, true],
    [rings.length - 1, false],
  ] as const) {
    const base = r * around;
    const m = pos.length / 3;
    let ys = 0;
    for (let k = 0; k < around; k++) ys += pos[(base + k) * 3 + 1]!;
    pos.push(0, ys / around, rings[r]! + (flip ? -0.015 : 0.015));
    zone.push(0.5);
    for (let k = 0; k < around; k++) {
      const a = base + k;
      const b = base + ((k + 1) % around);
      if (flip) idx.push(m, b, a);
      else idx.push(m, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aZone', new THREE.Float32BufferAttribute(zone, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const f = (n: number) => n.toFixed(4);
const seams = (list: number[], width: number) => list.map((z) => `1.0 - smoothstep(${f(width * 0.5)}, ${f(width)}, abs(p.z - ${f(z)}))`).reduce((a, b) => `max(${a}, ${b})`, '0.0');

/** Paints windows, seams, lamps and trim onto a shell. */
function shellMaterial(kind: CarKind, c: Shell): Paint {
  const paint: Paint = {
    shell: new THREE.MeshPhysicalMaterial({ roughness: 0.34, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.05 }),
    color: { value: new THREE.Color() },
    brake: { value: 0 },
    indL: { value: 0 },
    indR: { value: 0 },
  };
  const [g0, g1] = c.glass;
  const [s0, s1] = c.screen;
  const [r0, r1] = c.rear;
  const coach = kind === 'bus';
  const arches = c.wheelZ.map((z) => `length(vec2(p.z - ${f(z)}, p.y - ${f(c.wheelR)}))`).reduce((a, b) => `min(${a}, ${b})`);
  const code = `
    vec3 p = vCar; float ax = abs(p.x);
    float onSide = step(0.0, vZone) * step(vZone, 1.0);
    float toFront = ${f(c.front)} - p.z; float toBack = p.z - ${f(c.back)};
    // Glass: side windows between the beltline and the roof, then windscreen and rear window
    float upper = smoothstep(1.08, 1.12, vZone) * (1.0 - smoothstep(1.86, 1.9, vZone));
    float side = upper * smoothstep(${f(g0)}, ${f(g0 + 0.03)}, p.z) * (1.0 - smoothstep(${f(g1 - 0.03)}, ${f(g1)}, p.z));
    float divider = ${seams(c.pillars, 0.07)};
    float screen = smoothstep(2.1, 2.16, vZone) * smoothstep(${f(s1)}, ${f(s1 + 0.04)}, p.z) * (1.0 - smoothstep(${f(s0 - 0.04)}, ${f(s0)}, p.z));
    float back = ${r0 === r1 ? '0.0' : `smoothstep(2.12, 2.18, vZone) * smoothstep(${f(r0)}, ${f(r0 + 0.04)}, p.z) * (1.0 - smoothstep(${f(r1 - 0.04)}, ${f(r1)}, p.z))`};
    ${coach ? `screen = step(toFront, 0.2) * step(1.15, p.y) * step(p.y, 2.75) * step(ax, 1.12); back = step(toBack, 0.2) * step(1.75, p.y) * step(p.y, 2.7) * step(ax, 0.95);` : ''}
    float glass = max(side * (1.0 - divider), max(screen, back));
    float black = side * divider;
    // Seams between doors, bonnet and boot, and the door handles
    float seam = onSide * step(0.06, vZone) * (${seams(c.doors, 0.011)});
    float handle = onSide * smoothstep(0.8, 0.82, vZone) * (1.0 - smoothstep(0.86, 0.88, vZone)) * (${c.doors.slice(0, -1).map((z) => `step(${f(z + 0.07)}, p.z) * step(p.z, ${f(z + 0.25)})`).join(' + ') || '0.0'});
    // Black plastic along the bottom, in the arches and underneath
    float under = (1.0 - smoothstep(-0.04, -0.01, vZone)) * step(0.004, toFront) * step(0.004, toBack);
    float clad = max(under, 1.0 - smoothstep(${f(c.clad)}, ${f(c.clad + 0.008)}, p.y));
    float archD = ${arches};
    clad = max(clad, onSide * (1.0 - smoothstep(${f(c.wheelR * 1.17 + (c.clad > c.sill + 0.12 ? 0.07 : 0.018))}, ${f(c.wheelR * 1.17 + (c.clad > c.sill + 0.12 ? 0.078 : 0.026))}, archD)));
    // Grille and lower intake
    float nose = step(toFront, 0.22);
    float gr = nose * step(${f(c.grille[0])}, p.y) * step(p.y, ${f(c.grille[1])}) * step(ax, ${f(c.grille[2])} - (${f(c.grille[1])} - p.y) * 0.35);
    float bars = step(0.5, fract(p.y * 28.0));
    float intake = nose * step(${f(c.sill + 0.05)}, p.y) * step(p.y, ${f(c.sill + 0.17)}) * step(ax, ${f(c.halfW * 0.62)});
    black = max(black, max(gr, intake));
    // Lamps wrap round the corners
    float slant = (ax - ${f(c.halfW * 0.6)}) * 0.16;
    float head = step(toFront, 0.42) * step(${f(c.halfW * 0.56)}, ax) * step(${f(c.lampY - c.lampH / 2)} + slant, p.y) * step(p.y, ${f(c.lampY + c.lampH / 2)} + slant * 0.6);
    float tail = step(toBack, 0.3) * step(${f(c.halfW * 0.58)}, ax) * step(${f(c.tail[0])}, p.y) * step(p.y, ${f(c.tail[1])});
    float amberF = head * step(${f(c.halfW * 0.9)}, ax);
    float amberB = tail * step(p.y, ${f(c.tail[0] + (c.tail[1] - c.tail[0]) * 0.3)});
    float core = head * (1.0 - amberF) * smoothstep(0.35, 0.0, abs(fract((ax - ${f(c.halfW * 0.56)}) * ${f(2 / (c.halfW * 0.34))}) - 0.5));
    float lineTail = tail * (1.0 - amberB);
    black = max(black, clad);

    vec3 col = uPaint;
    col = mix(col, vec3(0.012), seam * 0.9);
    col = mix(col, vec3(0.5), handle * 0.6);
    col = mix(col, vec3(0.014, 0.015, 0.017), black);
    col = mix(col, vec3(0.05) * bars, gr * 0.8);
    col = mix(col, vec3(0.006, 0.009, 0.012), glass);
    col = mix(col, vec3(0.32, 0.34, 0.37), head);
    col = mix(col, vec3(0.16, 0.005, 0.005), tail);
    diffuseColor.rgb = col;
    carGloss = max(glass, max(head, tail));
    carMatt = max(black, seam) * (1.0 - carGloss);
    float ind = mix(uIndR, uIndL, step(0.0, p.x));
    carGlow = vec3(1.0, 0.93, 0.82) * core * 2.6 + vec3(1.0, 0.03, 0.015) * lineTail * (0.45 + uBrake * 3.0) + vec3(1.0, 0.4, 0.02) * max(amberF, amberB) * ind * 4.0;`;
  paint.shell.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uPaint: paint.color, uBrake: paint.brake, uIndL: paint.indL, uIndR: paint.indR });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aZone;\nvarying float vZone;\nvarying vec3 vCar;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvZone = aZone;\nvCar = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vZone;\nvarying vec3 vCar;\nuniform vec3 uPaint;\nuniform float uBrake;\nuniform float uIndL;\nuniform float uIndR;\nfloat carGloss;\nfloat carMatt;\nvec3 carGlow;')
      .replace('#include <color_fragment>', `{ ${code} }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(mix(roughnessFactor, 0.7, carMatt), 0.05, carGloss);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= (1.0 - carMatt) * (1.0 - carGloss);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += carGlow;')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat *= 1.0 - carMatt;');
  };
  paint.shell.customProgramCacheKey = () => `car-${kind}`;
  return paint;
}

function build(kind: CarKind, c: Shell, m: Paint) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(cached(`${kind}-shell`, () => shellGeometry(c)), m.shell);
  body.castShadow = true;
  g.add(body);
  wheelSet(g, c, kind);
  for (const [z, d] of [
    [c.front, 1],
    [c.back, -1],
  ] as const) {
    const plate = new THREE.Mesh(cached('plate', () => new THREE.PlaneGeometry(0.46, 0.115)), new THREE.MeshStandardMaterial({ map: plateTex![(Math.random() * 6) | 0], roughness: 0.5 }));
    plate.position.set(0, c.plateY, z + d * 0.022);
    if (d < 0) plate.rotation.y = Math.PI;
    g.add(plate);
  }
  c.extra?.(g, m);
  return g;
}

/** Door mirrors: a rounded housing on a short arm. */
function mirrors(g: THREE.Group, halfW: number, y: number, z: number, size = 1) {
  const house = cached('mirror', () => {
    const geo = new THREE.SphereGeometry(0.1, 14, 10);
    geo.scale(1.05, 0.72, 0.62);
    return geo;
  });
  const arm = cached('mirror-arm', () => new THREE.BoxGeometry(0.14, 0.03, 0.05));
  for (const side of [-1, 1]) {
    const mir = new THREE.Mesh(house, trimMat);
    mir.position.set(side * (halfW + 0.12 * size), y, z);
    mir.scale.setScalar(size);
    const a = new THREE.Mesh(arm, trimMat);
    a.position.set(side * (halfW + 0.03), y - 0.04 * size, z);
    g.add(mir, a);
  }
}

const SPECS: Record<Exclude<CarKind, 'auto'>, Shell> = {
  hatch: {
    front: 2.0, back: -1.98, halfW: 0.88, sill: 0.24, roofW: 0.76,
    belt: [[-1.98, 1.0], [-1.0, 0.98], [0.9, 0.9], [2.0, 0.72]],
    top: [[-1.98, 0.98], [-1.93, 1.04], [-1.55, 1.4], [-1.2, 1.46], [-0.2, 1.49], [0.12, 1.45], [1.02, 0.96], [1.7, 0.82], [2.0, 0.7]],
    wheelZ: [1.27, -1.27], wheelR: 0.32, track: 0.77,
    glass: [-1.5, 0.82], pillars: [-0.95, -0.12], doors: [-0.98, -0.1, 0.86],
    screen: [1.0, 0.16], rear: [-1.9, -1.55],
    lampY: 0.7, lampH: 0.14, tail: [0.78, 1.0], grille: [0.52, 0.62, 0.42], clad: 0.32, plateY: 0.47,
    extra: (g) => mirrors(g, 0.86, 0.98, 0.72),
  },
  sedan: {
    front: 2.38, back: -2.35, halfW: 0.92, sill: 0.24, roofW: 0.74,
    belt: [[-2.35, 0.96], [-1.2, 0.98], [1.0, 0.9], [2.38, 0.7]],
    top: [[-2.35, 0.98], [-2.25, 1.02], [-1.7, 1.05], [-0.95, 1.38], [-0.5, 1.45], [0.05, 1.46], [0.32, 1.42], [1.28, 0.95], [2.05, 0.82], [2.38, 0.68]],
    wheelZ: [1.45, -1.4], wheelR: 0.33, track: 0.81,
    glass: [-1.35, 1.05], pillars: [-0.85, 0.0], doors: [-0.95, 0.02, 1.02],
    screen: [1.25, 0.38], rear: [-1.66, -0.98],
    lampY: 0.68, lampH: 0.12, tail: [0.74, 0.9], grille: [0.46, 0.64, 0.4], clad: 0.3, plateY: 0.44,
    extra: (g) => mirrors(g, 0.9, 0.98, 0.92),
  },
  suv: {
    front: 2.38, back: -2.35, halfW: 0.96, sill: 0.34, roofW: 0.8,
    belt: [[-2.35, 1.2], [-1.5, 1.16], [1.0, 1.08], [2.38, 0.92]],
    top: [[-2.35, 1.12], [-2.3, 1.22], [-2.0, 1.66], [-1.7, 1.72], [0.1, 1.76], [0.45, 1.7], [1.28, 1.14], [2.05, 1.02], [2.38, 0.88]],
    wheelZ: [1.47, -1.45], wheelR: 0.38, track: 0.83,
    glass: [-2.0, 1.02], pillars: [-1.15, -0.1], doors: [-1.12, -0.08, 0.98],
    screen: [1.26, 0.5], rear: [-2.27, -1.98],
    lampY: 0.88, lampH: 0.12, tail: [0.92, 1.16], grille: [0.62, 0.82, 0.48], clad: 0.5, plateY: 0.58,
    extra: (g) => {
      mirrors(g, 0.94, 1.18, 0.92, 1.15);
      for (const x of [-0.66, 0.66]) {
        const rail = new THREE.Mesh(cached('rail', () => new THREE.CapsuleGeometry(0.022, 1.9, 4, 8).rotateX(Math.PI / 2)), chromeMat);
        rail.position.set(x * 0.95, 1.745, -0.78);
        g.add(rail);
      }
    },
  },
  pickup: {
    front: 2.7, back: -2.7, halfW: 0.97, sill: 0.42, roofW: 0.8,
    belt: [[-2.7, 1.1], [-0.6, 1.14], [1.2, 1.12], [2.7, 1.0]],
    top: [[-2.7, 1.17], [-0.78, 1.18], [-0.62, 1.72], [-0.4, 1.8], [0.5, 1.82], [0.8, 1.76], [1.62, 1.18], [2.4, 1.1], [2.7, 0.96]],
    wheelZ: [1.78, -1.65], wheelR: 0.41, track: 0.85,
    glass: [-0.52, 1.38], pillars: [0.35], doors: [-0.62, 0.36, 1.32],
    screen: [1.6, 0.86], rear: [-0.76, -0.62],
    lampY: 0.95, lampH: 0.16, tail: [0.78, 1.08], grille: [0.66, 0.96, 0.52], clad: 0.52, plateY: 0.6,
    extra: (g) => {
      mirrors(g, 0.95, 1.24, 1.22, 1.3);
      // Load bed: a dark liner let into the top, with a rail round it
      const bed = new THREE.Mesh(cached('bed', () => new THREE.BoxGeometry(1.5, 0.02, 1.72)), hubMat);
      bed.position.set(0, 1.19, -1.72);
      g.add(bed);
      for (const x of [-0.77, 0.77]) {
        const rail = new THREE.Mesh(cached('bedrail', () => new THREE.CapsuleGeometry(0.03, 1.75, 4, 8).rotateX(Math.PI / 2)), trimMat);
        rail.position.set(x, 1.2, -1.72);
        g.add(rail);
      }
    },
  },
  van: {
    front: 2.6, back: -2.6, halfW: 1.0, sill: 0.34, roofW: 0.86, nose: 0.22,
    belt: [[-2.6, 1.22], [1.4, 1.2], [2.6, 0.98]],
    top: [[-2.6, 1.98], [-2.45, 2.06], [0.7, 2.1], [1.0, 2.04], [2.0, 1.24], [2.4, 1.08], [2.6, 0.92]],
    wheelZ: [1.75, -1.65], wheelR: 0.36, track: 0.87,
    glass: [0.55, 1.72], pillars: [], doors: [-0.75, 0.48, 1.66],
    screen: [1.98, 1.08], rear: [0, 0],
    lampY: 0.88, lampH: 0.2, tail: [0.8, 1.25], grille: [0.56, 0.76, 0.5], clad: 0.5, plateY: 0.52,
    extra: (g) => {
      mirrors(g, 0.98, 1.34, 1.55, 1.4);
      // Rear door windows and the runner of the sliding door
      for (const x of [-0.38, 0.38]) {
        const win = new THREE.Mesh(cached('vanwin', () => new THREE.PlaneGeometry(0.56, 0.44)), hubMat);
        win.position.set(x, 1.58, -2.624);
        win.rotation.y = Math.PI;
        g.add(win);
      }
      for (const side of [-1, 1]) {
        const run = new THREE.Mesh(cached('runner', () => new THREE.BoxGeometry(0.02, 0.03, 1.6)), trimMat);
        run.position.set(side * 0.985, 1.14, -1.5);
        g.add(run);
      }
    },
  },
  truck: {
    front: 4.5, back: 2.45, halfW: 1.2, sill: 0.5, roofW: 0.9, nose: 0.3,
    belt: [[2.45, 1.52], [4.5, 1.5]],
    top: [[2.45, 2.72], [3.6, 2.74], [3.95, 2.66], [4.38, 1.62], [4.5, 1.42]],
    wheelZ: [3.55], wheelR: 0.5, track: 1.0,
    glass: [2.95, 4.12], pillars: [], doors: [2.85, 4.02],
    screen: [4.36, 3.98], rear: [0, 0],
    lampY: 0.86, lampH: 0.2, tail: [9, 9], grille: [1.02, 1.36, 0.8], clad: 0.7, plateY: 0.62,
    extra: (g, m) => {
      mirrors(g, 1.2, 1.95, 4.0, 2);
      const box = new THREE.Mesh(cached('cargo', () => new THREE.BoxGeometry(2.46, 2.5, 6.75)), boxMat);
      box.position.set(0, 2.18, -1.1);
      box.castShadow = true;
      const chassis = new THREE.Mesh(cached('chassis', () => new THREE.BoxGeometry(1.1, 0.26, 7.6)), trimMat);
      chassis.position.set(0, 0.78, -0.7);
      g.add(box, chassis);
      // Box trim: posts down the sides, edge rails, rear doors with bars, side guards and marker lamps
      const posts = cached('cargo-trim', () => {
        const parts: THREE.BufferGeometry[] = [];
        const bar = (w: number, h: number, d: number, x: number, y: number, z: number) => parts.push(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
        for (const x of [-1.235, 1.235]) {
          for (let i = 0; i <= 9; i++) bar(0.02, 2.44, 0.05, x, 2.18, -4.42 + i * 0.738);
          bar(0.05, 0.08, 6.78, x, 0.95, -1.1);
          bar(0.05, 0.08, 6.78, x, 3.42, -1.1);
        }
        bar(2.5, 0.08, 0.05, 0, 3.42, -4.48);
        bar(0.03, 2.4, 0.03, 0, 2.18, -4.485);
        for (const x of [-0.7, -0.3, 0.3, 0.7]) bar(0.035, 2.3, 0.035, x, 2.18, -4.5);
        return merge(parts);
      });
      const guard = cached('cargo-guard', () => {
        const parts: THREE.BufferGeometry[] = [];
        for (const x of [-1.12, 1.12]) for (const y of [0.5, 0.75]) parts.push(new THREE.BoxGeometry(0.04, 0.1, 2.9).translate(x, y, 0.5));
        parts.push(new THREE.BoxGeometry(2.2, 0.12, 0.08).translate(0, 0.5, -4.4));
        for (const x of [-1, 1]) parts.push(new THREE.BoxGeometry(0.5, 0.5, 0.03).translate(x, 0.45, -4.1));
        return merge(parts);
      });
      g.add(new THREE.Mesh(posts, chromeMat), new THREE.Mesh(guard, trimMat));
      const lamps = new THREE.Mesh(cached('cargo-lamps', () => merge([-1.225, 1.225].flatMap((x) => [-3.9, -1.9, 0.1, 2].map((z) => new THREE.BoxGeometry(0.05, 0.05, 0.1).translate(x, 1.02, z))))), markerMat);
      g.add(lamps);
      rearLamps(g, m, 0.95, 0.72, -4.45);
      rearWheels(g, [-2.35, -3.45], 0.5, 1.0);
    },
  },
  bus: {
    front: 5.5, back: -5.5, halfW: 1.27, sill: 0.34, roofW: 0.93, nose: 0.28,
    belt: [[-5.5, 1.42], [5.5, 1.42]],
    top: [[-5.5, 2.92], [-5.3, 3.04], [5.1, 3.06], [5.5, 2.9]],
    wheelZ: [3.5, -3.3], wheelR: 0.5, track: 1.05,
    glass: [-5.1, 5.2], pillars: [-3.6, -2.1, -0.6, 0.9, 2.4, 3.9], doors: [3.98, 5.02],
    screen: [9, 9], rear: [0, 0],
    lampY: 0.82, lampH: 0.18, tail: [0.8, 1.3], grille: [0.95, 1.08, 0.6], clad: 0.46, plateY: 0.58,
    extra: (g) => mirrors(g, 1.27, 2.2, 5.35, 2),
  },
};

/** Join small parts that share a material. */
function merge(parts: THREE.BufferGeometry[]) {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (const p of parts) {
    const base = pos.length / 3;
    pos.push(...(p.getAttribute('position').array as Float32Array));
    nor.push(...(p.getAttribute('normal').array as Float32Array));
    for (const i of p.index!.array) idx.push(base + i);
    p.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** Separate rear lamps for the truck, whose shell ends behind the cab. */
function rearLamps(g: THREE.Group, m: Paint, x: number, y: number, z: number) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x300202, emissive: 0xff1208, roughness: 0.2 });
  // Follows the brake value just before each draw.
  for (const side of [-1, 1]) {
    const lamp = new THREE.Mesh(cached('rearlamp', () => new THREE.BoxGeometry(0.36, 0.13, 0.05)), mat);
    lamp.position.set(side * x, y, z);
    lamp.onBeforeRender = () => {
      mat.emissiveIntensity = 0.6 + m.brake.value * 3.4;
    };
    g.add(lamp);
  }
}

function rearWheels(g: THREE.Group, zs: number[], r: number, track: number) {
  wheelSet(g, { wheelZ: zs, wheelR: r, track } as Shell, 'truck');
}

const autoGreen = new THREE.MeshStandardMaterial({ color: 0x0f6b38, roughness: 0.4, metalness: 0.15 });
const autoYellow = new THREE.MeshStandardMaterial({ color: 0xe9b50c, roughness: 0.75 });
const autoGlass = new THREE.MeshStandardMaterial({ color: 0x9fb4bb, roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.3 });
const khaki = new THREE.MeshStandardMaterial({ color: 0xa08a5a, roughness: 0.95 });
const skin = new THREE.MeshStandardMaterial({ color: 0x6e4630, roughness: 0.8 });

/** A Bengaluru auto-rickshaw: green tub, yellow canvas, one wheel in front. `m` lends its brake and signal lamps. */
function autoRickshaw(m: Paint) {
  const g = new THREE.Group();
  /** A side view, [z, y] points, as wide as the vehicle and drawn in towards the nose. */
  const side = (key: string, pts: [number, number][], width: number) =>
    cached(key, () => {
      const bevel = 0.04;
      const geo = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y))), { depth: width - bevel * 2, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2 });
      geo.translate(0, 0, -(width - bevel * 2) / 2).rotateY(-Math.PI / 2);
      const p = geo.attributes.position!;
      for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * (1 - 0.5 * THREE.MathUtils.smoothstep(p.getZ(i), 0.35, 1.3)));
      geo.computeVertexNormals();
      return geo;
    });
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, shadow = false) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = shadow;
    g.add(mesh);
    return mesh;
  };
  put(side('auto-tub', [[-1.22, 0.32], [-1.26, 0.8], [-0.36, 0.8], [-0.3, 0.4], [0.42, 0.4], [0.56, 0.9], [0.86, 0.9], [1.14, 0.68], [1.24, 0.42], [1.1, 0.34]], 1.3), autoGreen, true);
  put(side('auto-hood', [[-1.24, 0.86], [-1.2, 1.56], [-1.0, 1.72], [0.36, 1.74], [0.62, 1.64], [0.6, 1.58], [0.34, 1.64], [-0.66, 1.62], [-0.76, 0.86]], 1.32), autoYellow, true);
  put(cached('auto-screen', () => new THREE.PlaneGeometry(1.08, 0.74).rotateX(-0.06).translate(0, 1.26, 0.64)), autoGlass);
  put(
    cached('auto-dark', () =>
      merge([
        new THREE.BoxGeometry(0.62, 0.24, 0.02).rotateX(-0.06).translate(0, 1.32, -1.265), // rear window
        new THREE.BoxGeometry(1.24, 0.1, 0.06).translate(0, 0.38, -1.3), // bumper
        new THREE.BoxGeometry(1.1, 0.12, 0.3).translate(0, 0.86, -0.5), // back seat
        new THREE.BoxGeometry(0.42, 0.1, 0.3).translate(0, 0.72, 0.02), // driver's seat
        new THREE.BoxGeometry(0.62, 0.03, 0.03).translate(0, 1.02, 0.46), // handlebar
        ...[-0.55, 0.55].map((x) => new THREE.BoxGeometry(0.035, 0.8, 0.035).rotateX(-0.06).translate(x, 1.27, 0.62)),
        ...[-0.62, 0.62].map((x) => new THREE.BoxGeometry(0.03, 1.2, 0.03).translate(x, 1.02, -0.33)),
        ...[-0.68, 0.68].map((x) => new THREE.BoxGeometry(0.12, 0.13, 0.03).translate(x, 1.22, 0.62)),
        ...([[-0.52, -0.82], [0.52, -0.82], [0, 0.92]] as const).map(([x, z]) => new THREE.CylinderGeometry(0.22, 0.22, 0.12, 16).rotateZ(Math.PI / 2).translate(x, 0.22, z)),
      ]),
    ),
    trimMat,
  );
  put(cached('auto-driver', () => merge([new THREE.CapsuleGeometry(0.19, 0.34, 4, 10).translate(0, 1.05, 0.06), ...[-0.24, 0.24].map((x) => new THREE.CapsuleGeometry(0.055, 0.4, 3, 8).rotateX(1.2).translate(x, 1.1, 0.26))])), khaki);
  put(cached('auto-head', () => new THREE.SphereGeometry(0.115, 12, 9).translate(0, 1.46, 0.08)), skin);
  put(cached('auto-lamp', () => new THREE.SphereGeometry(0.1, 12, 8).scale(1, 1, 0.4).translate(0, 0.8, 1.02)), chromeMat);
  const plate = put(cached('auto-plate', () => new THREE.PlaneGeometry(0.4, 0.1).rotateY(Math.PI)), new THREE.MeshStandardMaterial({ map: plateTex![1], roughness: 0.5 }));
  plate.position.set(0, 0.55, -1.32);
  rearLamps(g, m, 0.5, 0.66, -1.28);
  return g;
}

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
  const paints: Paint[] = [];
  const variants = {} as Record<CarKind, THREE.Group>;
  for (const kind of Object.keys(SPECS) as (keyof typeof SPECS)[]) {
    const m = shellMaterial(kind, SPECS[kind]);
    paints.push(m);
    variants[kind] = build(kind, SPECS[kind], m);
    root.add(variants[kind]);
  }
  variants.auto = autoRickshaw(paints[0]!);
  root.add(variants.auto);
  return {
    root,
    variants,
    setColor(hex: number) {
      for (const p of paints) p.color.value.setHex(hex);
    },
    setLights(brake, signal, blink) {
      for (const p of paints) {
        p.brake.value = brake;
        // Cars face +z along their lane; "left" is the driver's left (+x in car space).
        p.indL.value = signal < 0 && blink ? 1 : 0;
        p.indR.value = signal > 0 && blink ? 1 : 0;
      }
    },
  };
}
