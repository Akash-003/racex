import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { SportBike, Wheel, BikeMaterials } from './bike';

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

function wheelFrom(group: THREE.Object3D, lean: THREE.Group): Wheel {
  const box = new THREE.Box3().setFromObject(group);
  const centre = box.getCenter(new THREE.Vector3());
  const w = new THREE.Group() as Wheel;
  const spin = new THREE.Group();
  w.position.copy(centre);
  w.add(spin);
  lean.add(w);
  w.updateMatrixWorld(true);
  spin.attach(group);
  w.userData = { spin, spokes: [], blur: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0 }), angle: 0 };
  return w;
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
  const frontWheel = wheelFrom(find('wheelF'), lean);
  const rearWheel = wheelFrom(find('wheelR'), lean);
  const radius = (gltf.parser.json.extras?.wheelRadius as number | undefined) ?? 0.29;
  // The model's front end does not steer; the fork group is kept for the shared interface.
  const fork = new THREE.Group();
  lean.add(fork);
  const accent = new THREE.MeshPhysicalMaterial({ color: accentColor });
  const mt = MOUNTS[name];
  const v = (a: [number, number, number], side = 1) => new THREE.Vector3(a[0] * side, a[1], a[2]);
  const materials: BikeMaterials = { paint: paint ?? new THREE.MeshPhysicalMaterial({ color }), accent };
  return {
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
