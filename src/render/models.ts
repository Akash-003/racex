import * as THREE from 'three';
import type { Weapon } from '../sim/types';

// Low-poly models built from primitives. Flat shading and a small palette keep
// them cheap on phones; step 4 can swap these for authored glTF models.

const mat = (color: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
  new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.6, metalness: 0.1, ...extra });

const DARK = mat(0x1b1d22, { roughness: 0.8 });
const CHROME = mat(0x9da1aa, { metalness: 0.7, roughness: 0.45 });
const TYRE = mat(0x111214, { roughness: 0.95 });
const SUIT = mat(0x24262d, { roughness: 0.7 });
const HEADLIGHT = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d0, emissiveIntensity: 3 });
const TAILLIGHT = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff2020, emissiveIntensity: 2.5 });
const GLASS = mat(0x1c2a3a, { metalness: 0.4, roughness: 0.15 });

function box(w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

function wheel(radius: number, width: number, z: number) {
  const g = new THREE.Group();
  const tyre = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 14), TYRE);
  tyre.rotation.z = Math.PI / 2;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.45, radius * 0.45, width + 0.02, 8), CHROME);
  hub.rotation.z = Math.PI / 2;
  g.add(tyre, hub);
  g.position.set(0, radius, z);
  tyre.castShadow = true;
  return g;
}

export interface BikeModel {
  root: THREE.Group; // positioned and yawed on the road
  lean: THREE.Group; // rolls around the contact line
  wheels: THREE.Group[];
}

export function buildBike(color: number): BikeModel {
  const paint = mat(color, { metalness: 0.35, roughness: 0.35 });
  const root = new THREE.Group();
  const lean = new THREE.Group();
  root.add(lean);
  const front = wheel(0.32, 0.14, 0.72);
  const rear = wheel(0.33, 0.2, -0.68);
  lean.add(front, rear);
  // Frame and bodywork
  const tank = box(0.36, 0.26, 0.6, paint, 0, 0.82, 0.12);
  tank.rotation.x = -0.12;
  const fairing = box(0.42, 0.42, 0.42, paint, 0, 0.78, 0.6);
  fairing.rotation.x = 0.5;
  const screen = box(0.3, 0.2, 0.05, GLASS, 0, 1.02, 0.66);
  screen.rotation.x = -0.6;
  const seat = box(0.3, 0.1, 0.5, DARK, 0, 0.86, -0.32);
  const tail = box(0.26, 0.16, 0.36, paint, 0, 0.9, -0.66);
  tail.rotation.x = 0.25;
  const engine = box(0.34, 0.32, 0.5, DARK, 0, 0.52, 0.02);
  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.6, 8), CHROME);
  exhaust.rotation.x = Math.PI / 2 - 0.2;
  exhaust.position.set(0.18, 0.5, -0.5);
  const fork = box(0.06, 0.6, 0.06, CHROME, 0, 0.58, 0.68);
  fork.rotation.x = 0.35;
  const head = box(0.18, 0.08, 0.04, HEADLIGHT, 0, 0.78, 0.83);
  const tailLight = box(0.14, 0.05, 0.04, TAILLIGHT, 0, 0.92, -0.85);
  lean.add(tank, fairing, screen, seat, tail, engine, exhaust, fork, head, tailLight);
  return { root, lean, wheels: [front, rear] };
}

export interface RiderModel {
  root: THREE.Group;
  torso: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  weapon: THREE.Group;
  setWeapon(w: Weapon): void;
}

function limb(len: number, thick: number, m: THREE.Material) {
  const g = new THREE.Group();
  const seg = box(thick, len, thick, m, 0, -len / 2, 0);
  g.add(seg);
  return g;
}

export function buildRider(color: number): RiderModel {
  const accent = mat(color, { metalness: 0.2, roughness: 0.4 });
  const root = new THREE.Group();
  const torso = new THREE.Group();
  torso.position.set(0, 1.02, -0.2);
  torso.rotation.x = 0.75; // tucked forward
  root.add(torso);
  torso.add(box(0.4, 0.55, 0.24, SUIT, 0, 0.28, 0));
  torso.add(box(0.42, 0.12, 0.26, accent, 0, 0.42, 0)); // shoulder stripe
  const helmet = new THREE.Mesh(new THREE.IcosahedronGeometry(0.17, 1), accent);
  helmet.position.set(0, 0.7, 0.04);
  helmet.castShadow = true;
  const visor = box(0.22, 0.08, 0.06, GLASS, 0, 0.7, 0.18);
  torso.add(helmet, visor);

  const armL = limb(0.55, 0.11, SUIT);
  armL.position.set(0.24, 0.5, 0);
  armL.rotation.x = -1.1;
  const armR = limb(0.55, 0.11, SUIT);
  armR.position.set(-0.24, 0.5, 0);
  armR.rotation.x = -1.1;
  const gloveL = box(0.12, 0.12, 0.12, DARK, 0, -0.58, 0);
  const gloveR = box(0.12, 0.12, 0.12, DARK, 0, -0.58, 0);
  armL.add(gloveL);
  armR.add(gloveR);
  torso.add(armL, armR);

  const legL = limb(0.62, 0.14, SUIT);
  legL.position.set(0.17, 0.98, -0.25);
  legL.rotation.x = -1.2;
  const legR = limb(0.62, 0.14, SUIT);
  legR.position.set(-0.17, 0.98, -0.25);
  legR.rotation.x = -1.2;
  root.add(legL, legR);

  // Weapon held in the right hand
  const weapon = new THREE.Group();
  weapon.position.set(0, -0.6, 0.05);
  armR.add(weapon);
  const club = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.06, 0.7, 6), mat(0x8a5a32));
  club.position.set(0, -0.3, 0);
  const chain = new THREE.Group();
  for (let i = 0; i < 7; i++) {
    const link = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.012, 4, 6), CHROME);
    link.position.set(0, -0.06 - i * 0.07, 0);
    link.rotation.y = i % 2 ? Math.PI / 2 : 0;
    chain.add(link);
  }
  weapon.add(club, chain);
  const setWeapon = (w: Weapon) => {
    club.visible = w === 'club';
    chain.visible = w === 'chain';
  };
  setWeapon('none');
  return { root, torso, armL, armR, legL, legR, weapon, setWeapon };
}

export interface CarModel {
  root: THREE.Group;
  variants: Record<'car' | 'van' | 'truck', THREE.Group>;
  paint: THREE.MeshStandardMaterial;
}

export function buildCar(): CarModel {
  const paint = mat(0xffffff, { metalness: 0.3, roughness: 0.4 });
  const root = new THREE.Group();
  const wheels = (g: THREE.Group, half: number, zs: number[], r = 0.34) => {
    for (const z of zs) {
      for (const x of [-half, half]) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.24, 10), TYRE);
        w.rotation.z = Math.PI / 2;
        w.position.set(x, r, z);
        g.add(w);
      }
    }
  };
  const lights = (g: THREE.Group, half: number, len: number, y: number) => {
    g.add(box(0.3, 0.12, 0.05, HEADLIGHT, half - 0.25, y, len / 2), box(0.3, 0.12, 0.05, HEADLIGHT, -half + 0.25, y, len / 2));
    g.add(box(0.3, 0.12, 0.05, TAILLIGHT, half - 0.25, y, -len / 2), box(0.3, 0.12, 0.05, TAILLIGHT, -half + 0.25, y, -len / 2));
  };

  const car = new THREE.Group();
  car.add(box(1.9, 0.6, 4.4, paint, 0, 0.62, 0));
  const cabin = box(1.6, 0.5, 2.2, GLASS, 0, 1.17, -0.25);
  car.add(cabin, box(1.62, 0.06, 2.0, paint, 0, 1.45, -0.25));
  wheels(car, 0.85, [1.4, -1.4]);
  lights(car, 0.95, 4.42, 0.7);

  const van = new THREE.Group();
  van.add(box(2.1, 1.7, 5.2, paint, 0, 1.25, 0));
  van.add(box(1.9, 0.5, 0.06, GLASS, 0, 1.6, 2.6));
  wheels(van, 0.95, [1.8, -1.8], 0.38);
  lights(van, 1.05, 5.22, 0.75);

  const truck = new THREE.Group();
  truck.add(box(2.5, 2.2, 2.2, paint, 0, 1.6, 3.4));
  truck.add(box(2.2, 0.7, 0.06, GLASS, 0, 2.2, 4.51));
  truck.add(box(2.5, 3, 6.6, mat(0xdedad0), 0, 2.1, -1.1));
  wheels(truck, 1.1, [3.4, -0.6, -3.4], 0.5);
  lights(truck, 1.25, 9.02, 0.9);

  root.add(car, van, truck);
  return { root, variants: { car, van, truck }, paint };
}
