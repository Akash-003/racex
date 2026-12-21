import * as THREE from 'three';
import { loft, type Section } from './loft';

// A sport bike built from side-profile extrusions with rounded bevels, so the
// bodywork reads as curved panels rather than boxes. Units are metres, +z forward.

type P = [number, number];

function profile(points: P[]) {
  const s = new THREE.Shape();
  // Points are (z, y). Shape space is (x, y), and the extrusion runs along +z, so
  // after rotating the geometry -90° about y, shape x becomes world z.
  points.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
  s.closePath();
  return s;
}

/** Extrude a smooth side-profile panel `width` wide, centred on x = offset. */
function panel(points: P[], width: number, mat: THREE.Material, bevel = 0.05, offset = 0) {
  const shape = profile(points);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, width - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel * 0.8,
    bevelSegments: 4,
    curveSegments: 12,
  });
  geo.translate(0, 0, -(width - bevel * 2) / 2);
  geo.rotateY(-Math.PI / 2);
  geo.translate(offset, 0, 0);
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  return m;
}

/** Smooth closed outline through control points (Catmull-Rom), for curvy panels. */
export function smooth(points: P[], n = 48): P[] {
  const curve = new THREE.CatmullRomCurve3(points.map(([z, y]) => new THREE.Vector3(z, y, 0)), true, 'centripetal');
  return curve.getPoints(n).map((v) => [v.x, v.y] as P);
}

/**
 * Clear-coated paint whose livery (a swept flash, tail stripe and black belly)
 * is drawn per pixel from the body's local position, so the edges stay crisp.
 */
/** Side decals: a racing-number board (top half) and an original team script (bottom half). */
function decalTexture(num: number, accent: string) {
  const { c, g } = canvas(512, 512);
  g.clearRect(0, 0, 512, 512);
  // Number board
  g.fillStyle = '#f4f4f2';
  g.beginPath();
  g.ellipse(256, 128, 150, 110, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#111';
  g.font = 'italic 900 170px "Arial Black", Impact, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(num), 256, 136);
  // Team script with a small stripe
  g.font = 'italic 900 96px "Arial Black", Impact, sans-serif';
  g.fillStyle = '#ffffff';
  g.fillText('RACEX', 256, 360);
  g.fillStyle = accent;
  g.fillRect(70, 430, 372, 14);
  g.font = 'bold 40px Arial, sans-serif';
  g.fillStyle = '#ffffff';
  g.fillText('COASTAL RACING', 256, 482);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function liveryMaterial(color: number, accentColor: number, num = 21, kick = 0) {
  // Metallic base under a deep clear coat, like a race fairing.
  const m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.38, metalness: 0.55, clearcoat: 1, clearcoatRoughness: 0.04 });
  const uAccent = { value: new THREE.Color(accentColor) };
  const accentCss = '#' + new THREE.Color(accentColor).getHexString();
  const uKick = { value: kick };
  const uDecal = { value: decalTexture(num, accentCss === '#111111' ? '#e8c44a' : accentCss) };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uAccent = uAccent;
    sh.uniforms.uDecal = uDecal;
    sh.uniforms.uKick = uKick;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBody;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBody = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBody;\nuniform vec3 uAccent;\nuniform sampler2D uDecal;\nuniform float uKick;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float z = vBody.z; float y = vBody.y; float ax = abs(vBody.x);
          float line = 0.5 + (z - 0.1) * 0.34;
          float aa = 0.006;
          float flash = smoothstep(line - aa, line + aa, y) * (1.0 - smoothstep(line + 0.09 - aa, line + 0.09 + aa, y)) * step(-0.08, z) * smoothstep(0.05, 0.09, ax);
          float tl = 0.9 + (-0.45 - z) * (0.15 + 0.32 * uKick);
          float tail = smoothstep(tl - aa, tl + aa, y) * (1.0 - smoothstep(tl + 0.035 - aa, tl + 0.035 + aa, y)) * step(z, -0.45) * smoothstep(0.03, 0.05, ax);
          float belly = 1.0 - smoothstep(0.36, 0.37, y - (z > 0.6 ? (z - 0.6) * 0.5 : 0.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, uAccent, max(flash, tail));
          // Carbon-fibre twill on the belly pan
          vec2 cg = vec2(z + y, z - y) * 160.0;
          float weave = mod(floor(cg.x) + floor(cg.y * 0.5), 2.0);
          vec3 carbon = mix(vec3(0.018), vec3(0.06, 0.062, 0.068), weave * (0.6 + 0.4 * fract(cg.x)));
          diffuseColor.rgb = mix(diffuseColor.rgb, carbon, belly * step(-0.1, z));
          // Side decals: number board on the fairing, team script on the tail. Reads correctly from each side.
          float side = sign(vBody.x);
          vec2 nb = vec2((side > 0.0 ? 0.98 - uKick * 0.08 - z : z - 0.48 + uKick * 0.08) / 0.5, (y - 0.6 - uKick * 0.07) / 0.36);
          if (ax > 0.08 && nb.x > 0.0 && nb.x < 1.0 && nb.y > 0.0 && nb.y < 1.0 && z > 0.45 - uKick * 0.08) {
            vec4 d = texture2D(uDecal, vec2(nb.x, 0.5 + nb.y * 0.5));
            diffuseColor.rgb = mix(diffuseColor.rgb, d.rgb, d.a);
          }
          vec2 tb = vec2((side > 0.0 ? -0.5 - z : z + 1.0) / 0.5, (y - 0.86 - uKick * max(0.0, -0.55 - z) * 0.42) / 0.2);
          if (ax > 0.03 && tb.x > 0.0 && tb.x < 1.0 && tb.y > 0.0 && tb.y < 1.0) {
            vec4 d = texture2D(uDecal, vec2(tb.x, tb.y * 0.5));
            diffuseColor.rgb = mix(diffuseColor.rgb, d.rgb, d.a);
          }
          // Side vents behind the front wheel: dark slatted gills (superbike only)
          float vz = z + (y - 0.5) * 0.55;
          float vent = uKick * step(0.12, ax) * step(0.2, vz) * step(vz, 0.42) * step(0.5, y) * step(y, 0.68);
          float slat = smoothstep(0.45, 0.5, fract(vz * 28.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012) + slat * 0.05, vent);
          float nose = smoothstep(1.035, 1.04, z) * (1.0 - uKick * step(0.846, y));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02), nose);
        }`,
      );
  };
  m.customProgramCacheKey = () => 'livery';
  return m;
}

export interface BikeMaterials {
  paint: THREE.MeshPhysicalMaterial;
  accent: THREE.MeshPhysicalMaterial;
}

const shared = {
  dark: new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.55, metalness: 0.3 }),
  metal: new THREE.MeshStandardMaterial({ color: 0xb8bcc6, roughness: 0.25, metalness: 1 }),
  brushed: new THREE.MeshStandardMaterial({ color: 0x7d828c, roughness: 0.4, metalness: 0.9 }),
  tyre: new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.9, metalness: 0 }),
  glass: new THREE.MeshPhysicalMaterial({ color: 0x223040, roughness: 0.05, metalness: 0, transmission: 0, transparent: true, opacity: 0.55, clearcoat: 1 }),
  seat: new THREE.MeshStandardMaterial({ color: 0x1d1e22, roughness: 0.85 }),
  seatV: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }),
  glassV: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.05, transparent: true, opacity: 0.6, clearcoat: 1 }),
  head: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff0d0, emissiveIntensity: 4 }),
  tail: new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff1a1a, emissiveIntensity: 3 }),
};

// ---------- Wheels ----------

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}

/** Tyre texture: u runs around the tyre, v across it (sidewall, tread, sidewall). */
function tyreTexture() {
  const { c, g } = canvas(1024, 128);
  g.fillStyle = '#2a2a2d';
  g.fillRect(0, 0, 1024, 128);
  // Worn, slightly lighter tread band in the middle
  g.fillStyle = '#323236';
  g.fillRect(0, 40, 1024, 48);
  // Sport-tyre grooves: long sweeping slashes alternating sides
  g.strokeStyle = '#121214';
  g.lineWidth = 3;
  for (let i = 0; i < 24; i++) {
    const x = i * (1024 / 24);
    const side = i % 2 ? 1 : -1;
    g.beginPath();
    g.moveTo(x, 64 + side * 4);
    g.quadraticCurveTo(x + 16, 64 + side * 14, x + 30, 64 + side * 22);
    g.stroke();
  }
  // Sidewall lettering (both walls)
  g.fillStyle = '#4a4a50';
  g.font = 'bold 15px sans-serif';
  for (const y of [22, 116]) for (let x = 20; x < 1024; x += 256) g.fillText('RX SPORT  180/55 ZR17', x, y);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** Drilled brake rotor: metal ring with holes (alpha) and a dark carrier. */
function rotorTexture() {
  const { c, g } = canvas(256, 256);
  g.clearRect(0, 0, 256, 256);
  g.fillStyle = '#d8dce2';
  g.beginPath();
  g.arc(128, 128, 127, 0, Math.PI * 2);
  g.arc(128, 128, 84, 0, Math.PI * 2, true);
  g.fill();
  // Machined rings
  g.strokeStyle = 'rgba(120,124,132,0.5)';
  for (let r = 88; r < 126; r += 4) {
    g.beginPath();
    g.arc(128, 128, r, 0, Math.PI * 2);
    g.stroke();
  }
  // Drill holes
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const r = 96 + (i % 3) * 9;
    g.beginPath();
    g.arc(128 + Math.cos(a) * r, 128 + Math.sin(a) * r, 3.2, 0, Math.PI * 2);
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  // Carrier with bobbins
  g.fillStyle = '#2b2d33';
  g.beginPath();
  g.arc(128, 128, 84, 0, Math.PI * 2);
  g.arc(128, 128, 30, 0, Math.PI * 2, true);
  g.fill('evenodd');
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    g.beginPath();
    g.ellipse(128 + Math.cos(a) * 58, 128 + Math.sin(a) * 58, 16, 9, a, 0, Math.PI * 2);
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** What spokes look like spinning fast: a soft smear with the rim lip still crisp. */
function blurTexture() {
  const { c, g } = canvas(256, 256);
  const grad = g.createRadialGradient(128, 128, 10, 128, 128, 128);
  grad.addColorStop(0, 'rgba(255,255,255,0.0)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.3, 'rgba(255,255,255,0.32)');
  grad.addColorStop(0.86, 'rgba(255,255,255,0.3)');
  grad.addColorStop(0.92, 'rgba(255,255,255,0.9)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  // faint streaks
  g.strokeStyle = 'rgba(0,0,0,0.12)';
  for (let r = 40; r < 110; r += 7) {
    g.beginPath();
    g.arc(128, 128, r, Math.random() * 6, Math.random() * 6 + 2);
    g.stroke();
  }
  return new THREE.CanvasTexture(c);
}

let TYRE_TEX: THREE.Texture | null = null;
let ROTOR_TEX: THREE.Texture | null = null;
let BLUR_TEX: THREE.Texture | null = null;
/** The shared spin-blur disc texture, for wheels built elsewhere. */
export function wheelBlurTexture() {
  BLUR_TEX ??= blurTexture();
  return BLUR_TEX;
}

export interface Wheel extends THREE.Group {
  userData: { spin: THREE.Group; spokes: THREE.Material[]; blur: THREE.MeshBasicMaterial; angle: number; tyreBlur?: THREE.MeshBasicMaterial };
}

function makeWheel(radius: number, width: number, rimMat: THREE.MeshPhysicalMaterial, rotorSide: number): Wheel {
  TYRE_TEX ??= tyreTexture();
  ROTOR_TEX ??= rotorTexture();
  BLUR_TEX ??= blurTexture();
  const g = new THREE.Group() as Wheel;
  const spin = new THREE.Group();
  g.add(spin);
  const rimR = radius - width * 0.62; // 17-inch rim inside a ~120 mm tall tyre
  // Tyre: a lathe profile (radius, axial) with round shoulders, axis along X
  const hw = width / 2;
  const prof: THREE.Vector2[] = [];
  prof.push(new THREE.Vector2(rimR + 0.005, -hw * 0.78));
  for (let i = 0; i <= 16; i++) {
    const a = -Math.PI / 2 + (i / 16) * Math.PI; // around the crown
    const rr = radius - hw * 0.62 + Math.cos(a) * hw * 0.62;
    prof.push(new THREE.Vector2(rr, Math.sin(a) * hw));
  }
  prof.push(new THREE.Vector2(rimR + 0.005, hw * 0.78));
  const tyreGeo = new THREE.LatheGeometry(prof, 48);
  tyreGeo.rotateZ(Math.PI / 2);
  const tyre = new THREE.Mesh(tyreGeo, new THREE.MeshStandardMaterial({ map: TYRE_TEX, roughness: 0.88, metalness: 0, side: THREE.DoubleSide }));
  tyre.castShadow = true;
  // Rim barrel with lips
  const rimProf = [
    new THREE.Vector2(rimR + 0.012, -hw * 0.8),
    new THREE.Vector2(rimR, -hw * 0.74),
    new THREE.Vector2(rimR - 0.012, -hw * 0.6),
    new THREE.Vector2(rimR - 0.012, hw * 0.6),
    new THREE.Vector2(rimR, hw * 0.74),
    new THREE.Vector2(rimR + 0.012, hw * 0.8),
  ];
  const rimGeo = new THREE.LatheGeometry(rimProf, 48);
  rimGeo.rotateZ(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, rimMat);
  // Machined lip: a thin bright ring on each face
  const lipMat = new THREE.MeshStandardMaterial({ color: 0xd9dde3, metalness: 1, roughness: 0.18 });
  for (const sx of [-1, 1]) {
    const lip = new THREE.Mesh(new THREE.TorusGeometry(rimR + 0.006, 0.005, 6, 48), lipMat);
    lip.rotation.y = Math.PI / 2;
    lip.position.x = sx * hw * 0.8;
    spin.add(lip);
  }
  // Hub and three split Y spokes, extruded with bevels
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, width * 0.85, 18), new THREE.MeshStandardMaterial({ color: 0x9aa0a8, metalness: 0.9, roughness: 0.3 }));
  hub.rotation.z = Math.PI / 2;
  const spokeMat = rimMat.clone();
  spokeMat.transparent = true;
  const spokeShape = new THREE.Shape();
  spokeShape.moveTo(-0.014, 0.04);
  spokeShape.lineTo(0.014, 0.04);
  spokeShape.lineTo(0.009, rimR - 0.006);
  spokeShape.lineTo(-0.009, rimR - 0.006);
  spokeShape.closePath();
  const spokeGeo = new THREE.ExtrudeGeometry(spokeShape, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 2 });
  spokeGeo.translate(0, 0, -0.006);
  spokeGeo.rotateY(Math.PI / 2); // flat face toward the side of the bike
  const spokes = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    for (const off of [-0.17, 0.17]) {
      const sp = new THREE.Mesh(spokeGeo, spokeMat);
      sp.rotation.x = (i / 3) * Math.PI * 2 + off;
      spokes.add(sp);
    }
  }
  // Brake rotor (drilled, alpha) on one side
  const rotor = new THREE.Mesh(
    new THREE.CircleGeometry(radius * 0.6, 40),
    new THREE.MeshStandardMaterial({ map: ROTOR_TEX, alphaTest: 0.5, metalness: 0.9, roughness: 0.32, side: THREE.DoubleSide }),
  );
  rotor.rotation.y = Math.PI / 2;
  rotor.position.x = rotorSide * hw * 0.62;
  spin.add(tyre, rim, hub, spokes, rotor);
  // Blur discs: faded in at speed, the spokes fade out
  const blur = new THREE.MeshBasicMaterial({ map: BLUR_TEX, color: (rimMat.color as THREE.Color).clone().multiplyScalar(0.8), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  for (const sx of [-1, 1]) {
    const d = new THREE.Mesh(new THREE.CircleGeometry(rimR, 40), blur);
    d.rotation.y = Math.PI / 2;
    d.position.x = sx * 0.012;
    g.add(d);
  }
  g.userData = { spin, spokes: [spokeMat], blur, angle: 0 };
  return g;
}

/**
 * Turn a wheel by its road speed. Past about 7 turns a second the eye can't follow the spokes
 * (and at 60 fps they would seem to stop or run backwards), so they fade into a blur disc and
 * the visible turning is held at a rate that still reads as forward.
 */
export function spinWheel(w: Wheel, speed: number, radius: number, dt: number) {
  const rps = speed / (2 * Math.PI * radius);
  const blurK = THREE.MathUtils.smoothstep(rps, 4, 9);
  const model = !w.userData.spokes.length;
  // Model wheels turn at true road speed; past a few turns a second their rims and tread
  // vanish under blur discs, as on video of a real bike, so the strobing never shows.
  const shown = model ? rps : Math.min(rps, 7.5);
  w.userData.angle = (w.userData.angle + shown * Math.PI * 2 * dt) % (Math.PI * 2);
  w.userData.spin.rotation.x = w.userData.angle;
  if (model) {
    const k = THREE.MathUtils.smoothstep(rps, 2.5, 6);
    w.userData.blur.userData.base = k * 0.96;
    if (w.userData.tyreBlur) w.userData.tyreBlur.userData.base = k * 0.75;
    return;
  }
  w.userData.blur.opacity = blurK * 0.85;
  for (const m of w.userData.spokes) m.opacity = 1 - blurK * 0.8;
}

/** Twin-piston caliper clamped over the rotor; it does not turn with the wheel. */
function caliper(radius: number, x: number, angle: number, at = new THREE.Vector3()) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.12, 0.06), new THREE.MeshStandardMaterial({ color: 0xc7302a, metalness: 0.4, roughness: 0.35 }));
  m.position.set(x, at.y + Math.cos(angle) * radius * 0.5, at.z + Math.sin(angle) * radius * 0.5);
  m.rotation.x = -angle;
  m.castShadow = true;
  return m;
}

export interface SportBike {
  root: THREE.Group; // yaw and position on the road
  lean: THREE.Group; // roll around the contact patch
  frontWheel: Wheel;
  rearWheel: Wheel;
  wheelRadius: number;
  fork: THREE.Group; // steers
  materials: BikeMaterials;
  /** Points the rider's hands, seat and feet go to, in lean-group space. */
  mounts: { seat: THREE.Vector3; gripL: THREE.Vector3; gripR: THREE.Vector3; pegL: THREE.Vector3; pegR: THREE.Vector3 };
  /** Nitro flame at the exhaust outlet, shown while nitro burns. */
  flame?: THREE.Group;
}

export type BikeStyle = 'super' | 'naked' | 'tourer';

const BASE_HULL: Section[] = [
      { z: -1.1, y0: 1.02, y1: 1.06, w: 0.012, n: 2.4 },
      { z: -1.02, y0: 0.98, y1: 1.1, w: 0.05, n: 2.6 },
      { z: -0.82, y0: 0.9, y1: 1.04, w: 0.075, n: 2.8 },
      { z: -0.58, y0: 0.84, y1: 0.97, w: 0.09, n: 3 },
      { z: -0.34, y0: 0.8, y1: 0.93, w: 0.11, n: 3 },
      { z: -0.14, y0: 0.74, y1: 0.99, w: 0.15, n: 3.2, top: 0.8 },
      { z: 0.05, y0: 0.66, y1: 1.08, w: 0.165, n: 3.2, top: 0.7 },
      { z: 0.28, y0: 0.5, y1: 1.1, w: 0.17, n: 3.2, top: 0.62 },
      { z: 0.48, y0: 0.38, y1: 1.06, w: 0.175, n: 3, top: 0.66 },
      { z: 0.68, y0: 0.42, y1: 1.04, w: 0.17, n: 2.8, top: 0.72 },
      { z: 0.86, y0: 0.56, y1: 1.0, w: 0.14, n: 2.6, top: 0.8 },
      { z: 1.0, y0: 0.72, y1: 0.94, w: 0.08, n: 2.4 },
      { z: 1.1, y0: 0.82, y1: 0.87, w: 0.015, n: 2.2 },
    ];
/**
 * Litre-class superbike: a sharp beak nose with a ram-air mouth, a tall narrow cowl,
 * deep side panels, and a short tail kicked up high behind the seat.
 */
const SUPER_HULL: Section[] = [
  { z: -1.0, y0: 1.12, y1: 1.17, w: 0.012, n: 2.2 },
  { z: -0.95, y0: 1.05, y1: 1.2, w: 0.045, n: 2.3 },
  { z: -0.8, y0: 0.96, y1: 1.12, w: 0.068, n: 2.4 },
  { z: -0.62, y0: 0.87, y1: 1.0, w: 0.088, n: 2.6 },
  { z: -0.34, y0: 0.8, y1: 0.93, w: 0.11, n: 2.8 },
  { z: -0.14, y0: 0.74, y1: 0.99, w: 0.15, n: 3, top: 0.8 },
  { z: 0.05, y0: 0.6, y1: 1.08, w: 0.165, n: 3, top: 0.7 },
  { z: 0.24, y0: 0.37, y1: 1.1, w: 0.176, n: 2.6, top: 0.6 },
  { z: 0.42, y0: 0.42, y1: 1.08, w: 0.178, n: 2.5, top: 0.56 },
  { z: 0.6, y0: 0.63, y1: 1.06, w: 0.172, n: 2.4, top: 0.52 },
  { z: 0.78, y0: 0.67, y1: 1.03, w: 0.15, n: 2.3, top: 0.52 },
  { z: 0.92, y0: 0.7, y1: 0.99, w: 0.105, n: 2.2, top: 0.58 },
  { z: 1.04, y0: 0.75, y1: 0.93, w: 0.055, n: 2.1 },
  { z: 1.14, y0: 0.825, y1: 0.86, w: 0.014, n: 2 },
];
const HULLS: Record<BikeStyle, Section[]> = {
  super: SUPER_HULL,
  // Naked: tank and tail only, the engine and frame on show
  naked: [
    ...BASE_HULL.slice(0, 5),
    { z: -0.14, y0: 0.8, y1: 1.0, w: 0.14, n: 3.2, top: 0.8 },
    { z: 0.05, y0: 0.78, y1: 1.1, w: 0.165, n: 3.2, top: 0.72 },
    { z: 0.28, y0: 0.8, y1: 1.12, w: 0.16, n: 3.2, top: 0.68 },
    { z: 0.44, y0: 0.86, y1: 1.07, w: 0.11, n: 2.8 },
    { z: 0.52, y0: 0.93, y1: 1.0, w: 0.02, n: 2.4 },
  ],
  // Sport-tourer: fuller fairing, taller and wider
  tourer: BASE_HULL.map((sec) => ({ ...sec, w: sec.w * 1.14, y1: sec.y1 + (sec.z > 0.2 && sec.z < 1.0 ? 0.05 : 0) })),
};
/** Bar shape per style, in fork space: grip x, bar height, sweep. */
const BARS: Record<BikeStyle, { x: number; y: number; sweep: number }> = {
  super: { x: 0.3, y: -0.005, sweep: 0.25 },
  naked: { x: 0.36, y: 0.1, sweep: 0.06 },
  tourer: { x: 0.32, y: 0.06, sweep: 0.15 },
};

export function buildSportBike(color: number, accentColor: number, style: BikeStyle = 'super', rimHex?: number, num = 21): SportBike {
  const paint = liveryMaterial(color, accentColor, num, style === 'super' ? 1 : 0);
  const screenLift = style === 'tourer' ? 0.2 : 0;
  const accent = new THREE.MeshPhysicalMaterial({ color: accentColor, roughness: 0.3, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.1 });
  const root = new THREE.Group();
  const lean = new THREE.Group();
  root.add(lean);

  const R = 0.31;
  const rimMat = new THREE.MeshPhysicalMaterial({ color: 0x1b1c20, metalness: 0.6, roughness: 0.35, clearcoat: 0.6 });
  if (rimHex !== undefined) rimMat.color.setHex(rimHex);
  const rearWheel = makeWheel(R, 0.19, rimMat, -1);
  rearWheel.position.set(0, R, -0.7);
  lean.add(caliper(R, -0.095 * 0.62 - 0.02, -2.2, new THREE.Vector3(0, R, -0.7)));
  const frontWheel = makeWheel(R - 0.01, 0.13, rimMat, 1);

  // Steering assembly: forks raked back ~24°, wheel at the bottom.
  const fork = new THREE.Group();
  fork.position.set(0, 1.02, 0.4);
  fork.rotation.x = -0.42; // bottom of the fork sits ahead of the steering head
  for (const x of [-0.09, 0.09]) {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.78, 12), shared.metal);
    tube.position.set(x, -0.39, 0);
    tube.rotation.x = 0;
    fork.add(tube);
    const slider = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.34, 14), new THREE.MeshStandardMaterial({ color: 0xc9a04a, metalness: 0.9, roughness: 0.25 }));
    slider.position.set(x, -0.62, 0);
    fork.add(slider);
  }
  // Handlebars: low clip-ons, a wide flat bar on the naked bike, in between on the tourer
  const bars = BARS[style];
  for (const side of [-1, 1]) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, bars.x - 0.04, 8), shared.dark);
    bar.rotation.z = Math.PI / 2 + side * bars.sweep;
    bar.position.set((side * (bars.x + 0.02)) / 2, bars.y + 0.02, -0.04);
    fork.add(bar);
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.11, 10), shared.seat);
    grip.rotation.z = Math.PI / 2 + side * bars.sweep;
    grip.position.set(side * bars.x, bars.y, -0.05);
    fork.add(grip);
  }
  if (style === 'naked') {
    // Round headlight and a small fly screen on the forks
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.1, 24), shared.dark);
    lamp.rotation.x = Math.PI / 2 - 0.42;
    lamp.position.set(0, -0.12, 0.12);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.075, 24), shared.head);
    lens.position.set(0, -0.12 + 0.02, 0.18);
    lens.rotation.x = 0.42;
    fork.add(lamp, lens);
  }
  // The wheel hangs from the fork; keep it upright relative to the bike.
  const wheelMount = new THREE.Group();
  wheelMount.position.set(0, -0.78, 0);
  wheelMount.rotation.x = 0.42;
  wheelMount.add(frontWheel);
  fork.add(wheelMount);
  frontWheel.position.set(0, 0, 0);
  wheelMount.add(caliper(R, 0.065 * 0.62 + 0.02, -1.9));
  const fender = panel(smooth([[0.18, 0.06], [0.05, 0.14], [-0.12, 0.12], [-0.2, 0.05], [-0.05, 0.1], [0.1, 0.1]], 24), 0.15, paint, 0.02);
  fender.position.set(0, 0.24, 0.02);
  wheelMount.add(fender);
  lean.add(rearWheel, fork);

  // Bodywork: one smooth lofted hull from tail to nose, painted per vertex.
  const hull = loft(
    HULLS[style],
    () => 0xffffff,
    { rings: 72, around: 36 },
  );
  const body = new THREE.Mesh(hull, paint);
  body.castShadow = true;
  lean.add(body);
  // Seat
  const seat = new THREE.Mesh(
    loft(
      [
        { z: -0.66, y0: 0.9, y1: 0.98, w: 0.05, n: 2.4 },
        { z: -0.55, y0: 0.9, y1: 0.99, w: 0.11, n: 3 },
        { z: -0.3, y0: 0.88, y1: 0.97, w: 0.14, n: 3 },
        { z: -0.12, y0: 0.88, y1: 0.98, w: 0.15, n: 3 },
        { z: -0.06, y0: 0.9, y1: 0.97, w: 0.06, n: 2.4 },
      ],
      () => 0x1d1e22,
      { rings: 20, around: 20 },
    ),
    shared.seatV,
  );
  seat.castShadow = true;
  // Windscreen: a thin curved shell over the cowl
  const screen = new THREE.Mesh(
    loft(
      style === 'super' ? [
        { z: 0.48, y0: 1.07, y1: 1.15, w: 0.11, n: 2.2 },
        { z: 0.64, y0: 1.05, y1: 1.11, w: 0.13, n: 2.2 },
        { z: 0.82, y0: 1.01, y1: 1.04, w: 0.12, n: 2.4 },
      ] : [
        { z: 0.56, y0: 1.1, y1: 1.22 + screenLift, w: 0.13 + screenLift * 0.3, n: 2.2 },
        { z: 0.7, y0: 1.04, y1: 1.16 + screenLift * 0.6, w: 0.19 + screenLift * 0.3, n: 2.2 },
        { z: 0.86, y0: 0.98, y1: 1.06, w: 0.2, n: 2.4 },
      ],
      () => 0x2a3a4c,
      { rings: 12, around: 20 },
    ),
    shared.glassV,
  );
  lean.add(seat);
  if (style !== 'naked') lean.add(screen);
  if (style === 'tourer') {
    // Hard panniers and a top box
    const caseMat = new THREE.MeshStandardMaterial({ color: 0x1b1c20, roughness: 0.5, metalness: 0.2 });
    for (const side of [-1, 1]) {
      const pannier = new THREE.Mesh(
        loft([{ z: -0.98, y0: 0.6, y1: 0.95, w: 0.12, n: 4 }, { z: -0.92, y0: 0.56, y1: 0.98, w: 0.14, n: 5 }, { z: -0.5, y0: 0.56, y1: 0.98, w: 0.14, n: 5 }, { z: -0.44, y0: 0.6, y1: 0.95, w: 0.12, n: 4 }], () => 0xffffff, { rings: 8, around: 20 }),
        caseMat,
      );
      pannier.position.x = side * 0.27;
      pannier.castShadow = true;
      lean.add(pannier);
    }
    const topBox = new THREE.Mesh(loft([{ z: -1.12, y0: 1.06, y1: 1.3, w: 0.16, n: 4 }, { z: -0.84, y0: 1.04, y1: 1.34, w: 0.19, n: 4.5 }, { z: -0.72, y0: 1.06, y1: 1.3, w: 0.17, n: 4 }], () => 0xffffff, { rings: 8, around: 20 }), caseMat);
    topBox.castShadow = true;
    lean.add(topBox);
  }
  // Engine, frame and swingarm
  const engine = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.36, 0.46), shared.dark);
  engine.position.set(0, 0.52, 0.02);
  engine.castShadow = true;
  const cases = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.38, 20), shared.brushed);
  cases.rotation.z = Math.PI / 2;
  cases.position.set(0, 0.42, 0.0);
  lean.add(engine, cases);
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.72), shared.brushed);
    arm.position.set(side * 0.13, 0.42, -0.38);
    arm.rotation.x = 0.1;
    arm.castShadow = true;
    lean.add(arm);
  }
  // Twin-spar aluminium frame from the steering head to the swingarm pivot
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x9da3ad, metalness: 0.85, roughness: 0.38 });
  for (const side of [-1, 1]) {
    const spar = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(side * 0.06, 0.96, 0.38), new THREE.Vector3(side * 0.172, 0.8, 0.1), new THREE.Vector3(side * 0.165, 0.56, -0.14)]), 16, 0.032, 8, false),
      frameMat,
    );
    spar.castShadow = true;
    lean.add(spar);
    const clutch = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.03, 28), new THREE.MeshStandardMaterial({ color: 0x2c2e34, metalness: 0.7, roughness: 0.35 }));
    clutch.rotation.z = Math.PI / 2;
    clutch.position.set(side * 0.16, 0.44, 0.04);
    lean.add(clutch);
  }
  // Engine details: finned cylinder block, radiator, header pipes, chain drive, rear shock, pegs.
  const finMat = new THREE.MeshStandardMaterial({ color: 0x3a3c42, metalness: 0.7, roughness: 0.45 });
  for (let i = 0; i < 6; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.012, 0.18), finMat);
    fin.position.set(0, 0.62 + i * 0.028, 0.16);
    fin.rotation.x = -0.35;
    lean.add(fin);
  }
  const radiator = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, 0.04), new THREE.MeshStandardMaterial({ color: 0x202226, metalness: 0.5, roughness: 0.6 }));
  radiator.position.set(0, 0.68, 0.36);
  radiator.rotation.x = -0.25;
  lean.add(radiator);
  const headerMat = new THREE.MeshStandardMaterial({ color: 0x8a6a52, metalness: 0.95, roughness: 0.3 }); // heat-tinted steel
  for (let i = 0; i < 4; i++) {
    const x = -0.11 + i * 0.073;
    const path = new THREE.CatmullRomCurve3([
      new THREE.Vector3(x, 0.6, 0.3),
      new THREE.Vector3(x * 0.9, 0.42, 0.42),
      new THREE.Vector3(x * 0.6, 0.22, 0.3),
      new THREE.Vector3(x * 0.3 + 0.04, 0.2, 0.0),
      new THREE.Vector3(0.12, 0.3, -0.3),
    ]);
    const pipe = new THREE.Mesh(new THREE.TubeGeometry(path, 24, 0.017, 8, false), headerMat);
    pipe.castShadow = true;
    lean.add(pipe);
  }
  const link = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0.12, 0.3, -0.3), new THREE.Vector3(0.16, 0.5, -0.45), new THREE.Vector3(0.17, 0.6, -0.5)]), 12, 0.03, 10, false), shared.metal);
  lean.add(link);
  // Chain: front sprocket by the engine, rear sprocket on the wheel, two runs between
  const chainMat = new THREE.MeshStandardMaterial({ color: 0x55575d, metalness: 0.9, roughness: 0.5 });
  const sprocketR = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.012, 32), new THREE.MeshStandardMaterial({ color: 0xb0b4bc, metalness: 1, roughness: 0.3 }));
  sprocketR.rotation.z = Math.PI / 2;
  sprocketR.position.set(0.1, R, -0.7);
  const sprocketF = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.014, 16), chainMat);
  sprocketF.rotation.z = Math.PI / 2;
  sprocketF.position.set(0.1, 0.4, -0.08);
  lean.add(sprocketR, sprocketF);
  for (const [y0, y1] of [
    [0.4 + 0.045, R + 0.13],
    [0.4 - 0.045, R - 0.13],
  ] as const) {
    const a = new THREE.Vector3(0.1, y0, -0.08);
    const b = new THREE.Vector3(0.1, y1, -0.7);
    const run = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.014, a.distanceTo(b)), chainMat);
    run.position.copy(a).add(b).multiplyScalar(0.5);
    run.lookAt(b);
    lean.add(run);
  }
  // Rear shock: a yellow coil spring over a gold body, under the seat
  const shockA = new THREE.Vector3(0, 0.82, -0.2);
  const shockB = new THREE.Vector3(0, 0.45, -0.32);
  const coilPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 120; i++) {
    const t = i / 120;
    const a = t * Math.PI * 2 * 9;
    coilPts.push(new THREE.Vector3(Math.cos(a) * 0.035, t * shockA.distanceTo(shockB), Math.sin(a) * 0.035));
  }
  const coil = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coilPts), 240, 0.007, 6, false), new THREE.MeshStandardMaterial({ color: 0xf2c230, metalness: 0.3, roughness: 0.35 }));
  const shock = new THREE.Group();
  shock.add(coil);
  const damper = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, shockA.distanceTo(shockB), 10), shared.metal);
  damper.position.y = shockA.distanceTo(shockB) / 2;
  shock.add(damper);
  shock.position.copy(shockB);
  shock.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), shockA.clone().sub(shockB).normalize());
  lean.add(shock);
  // Rear-set footpegs and levers
  for (const side of [-1, 1]) {
    const peg = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.09, 8), shared.brushed);
    peg.rotation.z = Math.PI / 2;
    peg.position.set(side * 0.2, 0.5, -0.4);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.12, 0.16), shared.brushed);
    plate.position.set(side * 0.15, 0.55, -0.42);
    lean.add(peg, plate);
  }
  if (style === 'super') {
    // Short stubby side can low on the right, with a carbon heat shield and a black tip
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.082, 0.34, 18), shared.brushed);
    can.rotation.x = Math.PI / 2 - 0.22;
    can.position.set(0.2, 0.4, -0.3);
    const shield = new THREE.Mesh(new THREE.CylinderGeometry(0.086, 0.086, 0.2, 18, 1, true, -0.4, 1.6), shared.dark);
    shield.rotation.x = Math.PI / 2 - 0.22;
    shield.position.set(0.2, 0.41, -0.27);
    const canTip = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.068, 0.05, 18), shared.dark);
    canTip.rotation.x = Math.PI / 2 - 0.22;
    canTip.position.set(0.2, 0.36, -0.48);
    lean.add(can, shield, canTip);
  } else {
    // Under-tail exhaust can
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.085, 0.42, 16), shared.metal);
    can.rotation.x = Math.PI / 2 - 0.35;
    can.position.set(0.17, 0.62, -0.62);
    const canTip = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 16), shared.dark);
    canTip.rotation.x = Math.PI / 2 - 0.35;
    canTip.position.set(0.17, 0.55, -0.83);
    lean.add(can, canTip);
  }
  // Lights
  if (style === 'super') {
    // Twin slim slit headlights swept back along the beak, and winglets on the cowl
    for (const side of [-1, 1]) {
      const slit = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.02, 0.01), shared.head);
      slit.rotation.set(0, side * 1.1, side * -0.3);
      slit.position.set(side * 0.079, 0.87, 0.965);
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.036, 0.008), shared.dark);
      brow.rotation.copy(slit.rotation);
      brow.position.set(side * 0.076, 0.866, 0.962);
      lean.add(brow, slit);
      // Profile drawn as (z, outward), turned so 'outward' points away from the bike with a little dihedral
      const wing = panel([[-0.06, 0], [0.07, 0], [0.05, 0.06], [-0.05, 0.045]], 0.012, shared.dark, 0.004);
      wing.rotation.z = -side * (Math.PI / 2 - 0.18);
      wing.position.set(side * 0.14, 0.79, 0.8);
      lean.add(wing);
    }
    // Slim LED tail light under the kicked-up tail, and a short tail tidy
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.018, 0.03), shared.tail);
    tl.position.set(0, 1.11, -0.985);
    tl.rotation.x = -0.5;
    const tidy = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.012), shared.dark);
    tidy.rotation.x = 0.7;
    tidy.position.set(0, 1.0, -0.86);
    lean.add(tl, tidy);
  } else {
    for (const x of style === 'naked' ? [] : [-0.09, 0.09]) {
      const h = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), shared.head);
      h.scale.set(1, 0.55, 0.4);
      h.position.set(x * 0.7, 0.86, 1.05);
      lean.add(h);
    }
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.035, 0.03), shared.tail);
    tl.position.set(0, 0.985, -1.06);
    lean.add(tl);
  }
  // Mirrors
  for (const side of [-1, 1]) {
    const mirror = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 6), shared.dark);
    mirror.scale.set(1, 0.6, 0.4);
    if (style === 'naked') mirror.position.set(side * 0.33, 1.28, 0.36);
    else mirror.position.set(side * (style === 'tourer' ? 0.27 : 0.23), 1.08, 0.68);
    if (style === 'super') {
      // Angular housing on a short stalk off the cowl
      mirror.scale.set(1.5, 0.5, 0.45);
      mirror.position.set(side * 0.25, 1.1, 0.66);
      mirror.rotation.z = side * 0.12;
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.1, 6), shared.dark);
      stalk.rotation.z = side * 1.0;
      stalk.position.set(side * 0.2, 1.07, 0.67);
      lean.add(stalk);
    }
    lean.add(mirror);
  }

  // Grip position in lean space: the fork's bar position turned by the fork rake
  function gripPos(side: number) {
    const v = new THREE.Vector3(side * bars.x, bars.y, -0.05).applyAxisAngle(new THREE.Vector3(1, 0, 0), -0.42);
    return v.add(new THREE.Vector3(0, 1.02, 0.4));
  }
  const mounts = {
    seat: new THREE.Vector3(0, 0.95, -0.36),
    gripL: gripPos(1),
    gripR: gripPos(-1),
    pegL: new THREE.Vector3(0.24, 0.5, -0.4),
    pegR: new THREE.Vector3(-0.24, 0.5, -0.4),
  };
  return { root, lean, frontWheel, rearWheel, wheelRadius: R, fork, materials: { paint, accent }, mounts };
}
