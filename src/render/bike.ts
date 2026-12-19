import * as THREE from 'three';
import { loft } from './loft';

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
function liveryMaterial(color: number, accentColor: number) {
  const m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.3, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.06 });
  const uAccent = { value: new THREE.Color(accentColor) };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uAccent = uAccent;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBody;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBody = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBody;\nuniform vec3 uAccent;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float z = vBody.z; float y = vBody.y; float ax = abs(vBody.x);
          float line = 0.5 + (z - 0.1) * 0.34;
          float aa = 0.006;
          float flash = smoothstep(line - aa, line + aa, y) * (1.0 - smoothstep(line + 0.09 - aa, line + 0.09 + aa, y)) * step(-0.08, z) * smoothstep(0.05, 0.09, ax);
          float tl = 0.9 + (-0.45 - z) * 0.15;
          float tail = smoothstep(tl - aa, tl + aa, y) * (1.0 - smoothstep(tl + 0.035 - aa, tl + 0.035 + aa, y)) * step(z, -0.45) * smoothstep(0.03, 0.05, ax);
          float belly = 1.0 - smoothstep(0.36, 0.37, y - (z > 0.6 ? (z - 0.6) * 0.5 : 0.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, uAccent, max(flash, tail));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03), belly * step(-0.1, z));
          float nose = smoothstep(1.035, 1.04, z);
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

function makeWheel(radius: number, width: number, rimColor: THREE.Material) {
  const g = new THREE.Group();
  const tyre = new THREE.Mesh(new THREE.TorusGeometry(radius - width * 0.42, width * 0.48, 12, 32), shared.tyre);
  tyre.rotation.y = Math.PI / 2;
  tyre.castShadow = true;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(radius - width * 0.85, 0.022, 8, 32), rimColor);
  rim.rotation.y = Math.PI / 2;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, width * 0.9, 16), shared.brushed);
  hub.rotation.z = Math.PI / 2;
  g.add(tyre, rim, hub);
  // Five split spokes
  const spokeLen = radius - width * 0.85 - 0.05;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    for (const off of [-0.08, 0.08]) {
      const sp = new THREE.Mesh(new THREE.BoxGeometry(0.018, spokeLen, 0.03), rimColor);
      sp.position.set(0, Math.cos(a + off) * (spokeLen / 2 + 0.05), Math.sin(a + off) * (spokeLen / 2 + 0.05));
      sp.rotation.x = -(a + off);
      g.add(sp);
    }
  }
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, 0.01, 28), shared.metal);
  disc.rotation.z = Math.PI / 2;
  disc.position.x = width * 0.38;
  g.add(disc);
  return g;
}

export interface SportBike {
  root: THREE.Group; // yaw and position on the road
  lean: THREE.Group; // roll around the contact patch
  frontWheel: THREE.Group;
  rearWheel: THREE.Group;
  fork: THREE.Group; // steers
  materials: BikeMaterials;
  /** Points the rider's hands, seat and feet go to, in lean-group space. */
  mounts: { seat: THREE.Vector3; gripL: THREE.Vector3; gripR: THREE.Vector3; pegL: THREE.Vector3; pegR: THREE.Vector3 };
}

export function buildSportBike(color: number, accentColor: number): SportBike {
  const paint = liveryMaterial(color, accentColor);
  const accent = new THREE.MeshPhysicalMaterial({ color: accentColor, roughness: 0.3, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.1 });
  const root = new THREE.Group();
  const lean = new THREE.Group();
  root.add(lean);

  const R = 0.31;
  const rearWheel = makeWheel(R, 0.19, accent);
  rearWheel.position.set(0, R, -0.7);
  const frontWheel = makeWheel(R - 0.01, 0.13, accent);

  // Steering assembly: forks raked back ~24°, wheel at the bottom.
  const fork = new THREE.Group();
  fork.position.set(0, 1.02, 0.4);
  fork.rotation.x = -0.42; // bottom of the fork sits ahead of the steering head
  for (const x of [-0.09, 0.09]) {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.78, 12), shared.metal);
    tube.position.set(x, -0.39, 0);
    tube.rotation.x = 0;
    fork.add(tube);
    const slider = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.28, 12), shared.dark);
    slider.position.set(x, -0.62, 0);
    fork.add(slider);
  }
  // Clip-on bars
  for (const side of [-1, 1]) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.26, 8), shared.dark);
    bar.rotation.z = Math.PI / 2 + side * 0.25;
    bar.position.set(side * 0.2, 0.02, -0.04);
    fork.add(bar);
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.11, 10), shared.seat);
    grip.rotation.z = Math.PI / 2 + side * 0.25;
    grip.position.set(side * 0.3, -0.005, -0.05);
    fork.add(grip);
  }
  // The wheel hangs from the fork; keep it upright relative to the bike.
  const wheelMount = new THREE.Group();
  wheelMount.position.set(0, -0.78, 0);
  wheelMount.rotation.x = 0.42;
  wheelMount.add(frontWheel);
  fork.add(wheelMount);
  frontWheel.position.set(0, 0, 0);
  const fender = panel(smooth([[0.18, 0.06], [0.05, 0.14], [-0.12, 0.12], [-0.2, 0.05], [-0.05, 0.1], [0.1, 0.1]], 24), 0.15, paint, 0.02);
  fender.position.set(0, 0.24, 0.02);
  wheelMount.add(fender);
  lean.add(rearWheel, fork);

  // Bodywork: one smooth lofted hull from tail to nose, painted per vertex.
  const hull = loft(
    [
      { z: -1.08, y0: 0.97, y1: 1.0, w: 0.012, n: 2.4 },
      { z: -1.0, y0: 0.92, y1: 1.04, w: 0.055, n: 2.6 },
      { z: -0.8, y0: 0.86, y1: 1.0, w: 0.085, n: 2.8 },
      { z: -0.55, y0: 0.8, y1: 0.95, w: 0.1, n: 3 },
      { z: -0.3, y0: 0.74, y1: 0.93, w: 0.12, n: 3 },
      { z: -0.12, y0: 0.5, y1: 0.97, w: 0.15, n: 3.2, top: 0.85 },
      { z: 0.05, y0: 0.32, y1: 1.07, w: 0.17, n: 3.2, top: 0.7 },
      { z: 0.3, y0: 0.28, y1: 1.09, w: 0.18, n: 3.2, top: 0.65 },
      { z: 0.52, y0: 0.34, y1: 1.04, w: 0.19, n: 3, top: 0.7 },
      { z: 0.72, y0: 0.46, y1: 1.04, w: 0.19, n: 2.8, top: 0.75 },
      { z: 0.9, y0: 0.6, y1: 1.0, w: 0.15, n: 2.6, top: 0.8 },
      { z: 1.02, y0: 0.74, y1: 0.93, w: 0.08, n: 2.4 },
      { z: 1.1, y0: 0.83, y1: 0.87, w: 0.015, n: 2.2 },
    ],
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
      [
        { z: 0.56, y0: 1.1, y1: 1.22, w: 0.13, n: 2.2 },
        { z: 0.7, y0: 1.04, y1: 1.16, w: 0.19, n: 2.2 },
        { z: 0.86, y0: 0.98, y1: 1.06, w: 0.2, n: 2.4 },
      ],
      () => 0x2a3a4c,
      { rings: 12, around: 20 },
    ),
    shared.glassV,
  );
  lean.add(seat, screen);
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
  // Under-tail exhaust can
  const can = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.085, 0.42, 16), shared.metal);
  can.rotation.x = Math.PI / 2 - 0.35;
  can.position.set(0.17, 0.62, -0.62);
  const canTip = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 16), shared.dark);
  canTip.rotation.x = Math.PI / 2 - 0.35;
  canTip.position.set(0.17, 0.55, -0.83);
  lean.add(can, canTip);
  // Lights
  for (const x of [-0.09, 0.09]) {
    const h = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), shared.head);
    h.scale.set(1, 0.55, 0.4);
    h.position.set(x * 0.7, 0.86, 1.05);
    lean.add(h);
  }
  const tl = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.035, 0.03), shared.tail);
  tl.position.set(0, 0.985, -1.06);
  lean.add(tl);
  // Mirrors
  for (const side of [-1, 1]) {
    const mirror = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 6), shared.dark);
    mirror.scale.set(1, 0.6, 0.4);
    mirror.position.set(side * 0.23, 1.08, 0.68);
    lean.add(mirror);
  }

  const mounts = {
    seat: new THREE.Vector3(0, 0.95, -0.36),
    gripL: new THREE.Vector3(0.3, 1.0, 0.4),
    gripR: new THREE.Vector3(-0.3, 1.0, 0.4),
    pegL: new THREE.Vector3(0.24, 0.5, -0.4),
    pegR: new THREE.Vector3(-0.24, 0.5, -0.4),
  };
  return { root, lean, frontWheel, rearWheel, fork, materials: { paint, accent }, mounts };
}
