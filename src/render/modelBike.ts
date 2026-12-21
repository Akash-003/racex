import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { wheelBlurTexture, type SportBike, type Wheel, type BikeMaterials } from './bike';

/**
 * Bikes made from real 3D models (Sketchfab, credited in CREDITS.txt), prepared offline by
 * tools/bikes/process.mjs: metres, front towards +z, tyres on y=0, brand marks removed,
 * and split into three groups: body, wheelF and wheelR. Paint materials carry extras.paint.
 */
export type ModelName = 'bmw' | 'ducati' | 'triple';

/** Where the rider's hands, seat and feet go on each model, in its own space. */
const MOUNTS: Record<ModelName, { seat: [number, number, number]; grip: [number, number, number]; peg: [number, number, number] }> = {
  bmw: { seat: [0, 0.84, -0.3], grip: [0.31, 0.9, 0.4], peg: [0.2, 0.42, -0.36] },
  ducati: { seat: [0, 0.86, -0.28], grip: [0.36, 0.98, 0.33], peg: [0.2, 0.42, -0.3] },
  triple: { seat: [0, 0.85, -0.3], grip: [0.37, 1.0, 0.32], peg: [0.2, 0.42, -0.3] },
};

interface Axle { centre: [number, number, number]; axis: [number, number, number] }

/** Hang the wheel's parts on a pivot at its true axle (fitted offline to the tyre), so it spins true. */
function wheelFrom(group: THREE.Object3D, lean: THREE.Group, axle: Axle | undefined, halfWidth: number): Wheel {
  const centre = axle ? new THREE.Vector3(...axle.centre) : new THREE.Box3().setFromObject(group).getCenter(new THREE.Vector3());
  const w = new THREE.Group() as Wheel;
  const spin = new THREE.Group();
  w.position.copy(centre);
  if (axle) w.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(...axle.axis).normalize());
  w.add(spin);
  lean.add(w);
  w.updateMatrixWorld(true);
  spin.attach(group);
  // Spin-blur discs over each side of the rim, faded in at speed (see spinWheel). They sit just
  // inside the tyre's sidewall and fade out when seen edge-on (from behind or in front), where a
  // flat disc would show as a dark line beside the tyre.
  const tyreR = axle ? axle.centre[1] : 0.29;
  const axis = new THREE.Vector3();
  const toCam = new THREE.Vector3();
  const facing = (mesh: THREE.Mesh) => {
    mesh.onBeforeRender = (_r, _s, camera) => {
      const mat = mesh.material as THREE.MeshBasicMaterial;
      axis.set(1, 0, 0).transformDirection(w.matrixWorld);
      mesh.getWorldPosition(toCam);
      toCam.subVectors(camera.position, toCam).normalize();
      mat.opacity = ((mat.userData.base as number | undefined) ?? 0) * THREE.MathUtils.smoothstep(Math.abs(axis.dot(toCam)), 0.3, 0.6);
    };
  };
  const blur = new THREE.MeshBasicMaterial({ map: wheelBlurTexture(), color: 0x2a2b2e, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  for (const sx of [-1, 1]) {
    const d = new THREE.Mesh(new THREE.CircleGeometry(tyreR * 0.74, 40), blur);
    d.rotation.y = Math.PI / 2;
    d.position.x = sx * halfWidth * 0.8;
    facing(d);
    w.add(d);
  }
  // And a smeared band over each tyre sidewall, so the tread blurs too.
  const tyreBlur = new THREE.MeshBasicMaterial({ color: 0x0d0d0f, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  for (const sx of [-1, 1]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(tyreR * 0.74, tyreR * 0.95, 48), tyreBlur);
    ring.rotation.y = Math.PI / 2;
    ring.position.x = sx * halfWidth * 0.85;
    facing(ring);
    w.add(ring);
  }
  w.userData = { spin, spokes: [], blur, angle: 0, tyreBlur };
  return w;
}

export function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

let FLAME_GEO: { outer: THREE.BufferGeometry; inner: THREE.BufferGeometry } | null = null;
const FLAME_MATS = {
  outer: new THREE.MeshBasicMaterial({ color: 0x2f7dff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
  inner: new THREE.MeshBasicMaterial({ color: 0xbfefff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
  glow: new THREE.SpriteMaterial({ map: glowTexture(), color: 0x4aa8ff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
};
/** A blue afterburner cone pointing back from the exhaust outlet; the view flickers its length. */
function nitroFlame(at: [number, number, number], size: number) {
  FLAME_GEO ??= {
    // Base at the origin, tip one unit back along -z.
    outer: new THREE.ConeGeometry(0.5, 1, 16, 1, true).translate(0, 0.5, 0).rotateX(-Math.PI / 2),
    inner: new THREE.ConeGeometry(0.28, 0.6, 12, 1, true).translate(0, 0.3, 0).rotateX(-Math.PI / 2),
  };
  const g = new THREE.Group();
  g.position.set(at[0], at[1], at[2] - 0.01);
  const outer = new THREE.Mesh(FLAME_GEO.outer, FLAME_MATS.outer);
  const inner = new THREE.Mesh(FLAME_GEO.inner, FLAME_MATS.inner);
  const glow = new THREE.Sprite(FLAME_MATS.glow);
  glow.scale.setScalar(size * 3.2);
  const cones = new THREE.Group();
  cones.scale.set(size * 1.4, size * 1.4, size * 7);
  cones.add(outer, inner);
  g.add(cones, glow);
  g.visible = false;
  g.userData.cones = cones;
  g.userData.size = size;
  return g;
}

export function buildModelBike(gltf: GLTF, name: ModelName, color: number, accentColor: number): SportBike {
  const root = new THREE.Group();
  const lean = new THREE.Group();
  root.add(lean);
  const model = gltf.scene.clone(true);
  lean.add(model);
  lean.updateMatrixWorld(true);

  // Each bike gets its own paint; everything else is shared between bikes.
  const paintCache = new Map<THREE.Material, THREE.Material>();
  let paint: THREE.MeshPhysicalMaterial | undefined;
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    const m = mesh.material as THREE.MeshStandardMaterial;
    if (m.userData?.paint) {
      let p = paintCache.get(m);
      if (!p) {
        const phys = new THREE.MeshPhysicalMaterial();
        // Copy the standard properties only: a plain standard material lacks the physical ones.
        THREE.MeshStandardMaterial.prototype.copy.call(phys, m);
        phys.color.setHex(color);
        phys.metalness = 0.5;
        phys.roughness = 0.35;
        phys.clearcoat = 1;
        phys.clearcoatRoughness = 0.05;
        p = phys;
        paintCache.set(m, p);
        paint ??= phys;
      }
      mesh.material = p;
    }
  });
  const find = (n: string) => model.getObjectByName(n)!;
  const extras = (gltf.parser.json.extras ?? {}) as { axleF?: Axle; axleR?: Axle; exhaust?: { at: [number, number, number]; size: number } };
  const frontWheel = wheelFrom(find('wheelF'), lean, extras.axleF, 0.065);
  const rearWheel = wheelFrom(find('wheelR'), lean, extras.axleR, 0.09);
  const radius = (gltf.parser.json.extras?.wheelRadius as number | undefined) ?? 0.29;
  // The model's front end does not steer; the fork group is kept for the shared interface.
  const fork = new THREE.Group();
  lean.add(fork);
  const accent = new THREE.MeshPhysicalMaterial({ color: accentColor });
  const mt = MOUNTS[name];
  const v = (a: [number, number, number], side = 1) => new THREE.Vector3(a[0] * side, a[1], a[2]);
  const materials: BikeMaterials = { paint: paint ?? new THREE.MeshPhysicalMaterial({ color }), accent };
  const flame = extras.exhaust ? nitroFlame(extras.exhaust.at, Math.min(0.12, extras.exhaust.size)) : undefined;
  if (flame) lean.add(flame);
  return {
    flame,
    root,
    lean,
    frontWheel,
    rearWheel,
    wheelRadius: radius,
    fork,
    materials,
    mounts: { seat: v(mt.seat), gripL: v(mt.grip, 1), gripR: v(mt.grip, -1), pegL: v(mt.peg, 1), pegR: v(mt.peg, -1) },
  };
}
