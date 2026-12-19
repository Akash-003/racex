import * as THREE from 'three';
import { loft, type Section } from './loft';

// Traffic: lofted car bodies with windows, lights and trim drawn per pixel.

export type CarKind = 'car' | 'van' | 'truck';

const tyreMat = new THREE.MeshStandardMaterial({ color: 0x141416, roughness: 0.9 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0xb9bdc6, roughness: 0.3, metalness: 1 });
const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d6, emissiveIntensity: 3.5 });
const tailMat = new THREE.MeshStandardMaterial({ color: 0x300000, emissive: 0xff2020, emissiveIntensity: 2.5 });
const trimMat = new THREE.MeshStandardMaterial({ color: 0x1a1b1f, roughness: 0.7 });
const boxMat = new THREE.MeshStandardMaterial({ color: 0xb9bcc2, roughness: 0.75 });

interface Glass {
  belt: number; // window bottom
  z0: number;
  z1: number;
  roof: number;
}

/** Paint with dark glass above the belt line inside the cabin, black trim at the bottom. */
function bodyMaterial(glass: Glass) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.32, metalness: 0.4, clearcoat: 1, clearcoatRoughness: 0.08 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBody;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBody = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBody;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float g = step(${glass.belt.toFixed(3)}, vBody.y) * step(${glass.z0.toFixed(3)}, vBody.z) * step(vBody.z, ${glass.z1.toFixed(3)}) * step(vBody.y, ${glass.roof.toFixed(3)});
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.045, 0.06), g);
          float trim = 1.0 - smoothstep(0.34, 0.36, vBody.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.04), trim);
        }`,
      );
  };
  m.customProgramCacheKey = () => `car-${glass.belt}-${glass.z0}-${glass.z1}-${glass.roof}`;
  return m;
}

function wheels(g: THREE.Group, half: number, zs: number[], r: number, width = 0.24) {
  const tyreGeo = new THREE.CylinderGeometry(r, r, width, 20);
  tyreGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(r * 0.62, r * 0.62, width + 0.01, 16);
  rimGeo.rotateZ(Math.PI / 2);
  for (const z of zs) {
    for (const x of [-half, half]) {
      const t = new THREE.Mesh(tyreGeo, tyreMat);
      t.position.set(x, r, z);
      t.castShadow = true;
      const rim = new THREE.Mesh(rimGeo, rimMat);
      rim.position.set(x + Math.sign(x) * 0.005, r, z);
      g.add(t, rim);
    }
  }
}

function lamps(g: THREE.Group, half: number, front: number, back: number, y: number) {
  const h = new THREE.BoxGeometry(0.34, 0.1, 0.04);
  for (const x of [-half + 0.28, half - 0.28]) {
    const a = new THREE.Mesh(h, headMat);
    a.position.set(x, y, front);
    const b = new THREE.Mesh(h, tailMat);
    b.position.set(x, y + 0.04, back);
    g.add(a, b);
  }
}

function hull(sections: Section[], glass: Glass, paint: THREE.Color) {
  const mat = bodyMaterial(glass);
  mat.color.copy(paint);
  const mesh = new THREE.Mesh(loft(sections, () => 0xffffff, { rings: 40, around: 28 }), mat);
  mesh.castShadow = true;
  return { mesh, mat };
}

export interface CarModel {
  root: THREE.Group;
  variants: Record<CarKind, THREE.Group>;
  setColor(hex: number): void;
}

export function buildCar(): CarModel {
  const root = new THREE.Group();
  const paint = new THREE.Color(0xffffff);
  const mats: THREE.MeshPhysicalMaterial[] = [];

  // Sedan, 4.5 m
  const car = new THREE.Group();
  {
    const h = hull(
      [
        { z: -2.25, y0: 0.32, y1: 0.86, w: 0.8, n: 4 },
        { z: -2.0, y0: 0.3, y1: 0.98, w: 0.9, n: 4.5 },
        { z: -1.4, y0: 0.28, y1: 1.02, w: 0.92, n: 4.5, top: 0.9 },
        { z: -0.8, y0: 0.28, y1: 1.42, w: 0.92, n: 4, top: 0.72 },
        { z: 0.0, y0: 0.28, y1: 1.46, w: 0.93, n: 4, top: 0.72 },
        { z: 0.55, y0: 0.28, y1: 1.32, w: 0.93, n: 4, top: 0.76 },
        { z: 1.1, y0: 0.28, y1: 0.98, w: 0.92, n: 4.5, top: 0.9 },
        { z: 1.9, y0: 0.3, y1: 0.86, w: 0.88, n: 4.5 },
        { z: 2.25, y0: 0.34, y1: 0.74, w: 0.8, n: 4 },
      ],
      { belt: 1.02, z0: -1.35, z1: 1.0, roof: 1.4 },
      paint,
    );
    mats.push(h.mat);
    car.add(h.mesh);
    wheels(car, 0.82, [1.4, -1.35], 0.33);
    lamps(car, 0.86, 2.24, -2.26, 0.72);
  }

  // Van, 5.2 m
  const van = new THREE.Group();
  {
    const h = hull(
      [
        { z: -2.6, y0: 0.34, y1: 2.0, w: 0.98, n: 5 },
        { z: -2.4, y0: 0.32, y1: 2.08, w: 1.02, n: 5.5 },
        { z: 1.2, y0: 0.32, y1: 2.08, w: 1.02, n: 5.5, top: 0.96 },
        { z: 1.9, y0: 0.32, y1: 1.7, w: 1.0, n: 5, top: 0.9 },
        { z: 2.4, y0: 0.34, y1: 1.08, w: 0.98, n: 4.5 },
        { z: 2.6, y0: 0.38, y1: 0.9, w: 0.92, n: 4 },
      ],
      { belt: 1.25, z0: 1.15, z1: 2.3, roof: 1.95 },
      paint,
    );
    mats.push(h.mat);
    van.add(h.mesh);
    wheels(van, 0.9, [1.75, -1.75], 0.36);
    lamps(van, 0.96, 2.6, -2.61, 0.85);
  }

  // Box truck, 9 m: painted cab, white box
  const truck = new THREE.Group();
  {
    const h = hull(
      [
        { z: 2.4, y0: 0.5, y1: 2.6, w: 1.18, n: 5 },
        { z: 3.8, y0: 0.5, y1: 2.6, w: 1.2, n: 5.5, top: 0.94 },
        { z: 4.3, y0: 0.52, y1: 1.5, w: 1.16, n: 5 },
        { z: 4.5, y0: 0.56, y1: 1.2, w: 1.1, n: 4 },
      ],
      { belt: 1.55, z0: 3.6, z1: 4.6, roof: 2.45 },
      paint,
    );
    mats.push(h.mat);
    truck.add(h.mesh);
    const box = new THREE.Mesh(
      loft(
        [
          { z: -4.5, y0: 0.9, y1: 3.4, w: 1.25, n: 8 },
          { z: 2.25, y0: 0.9, y1: 3.4, w: 1.25, n: 8 },
        ],
        () => 0xffffff,
        { rings: 2, around: 32 },
      ),
      boxMat,
    );
    box.castShadow = true;
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.3, 8.8), trimMat);
    chassis.position.set(0, 0.7, -0.1);
    truck.add(box, chassis);
    wheels(truck, 1.05, [3.6, -2.4, -3.5], 0.5, 0.34);
    lamps(truck, 1.15, 4.5, -4.51, 0.95);
  }

  root.add(car, van, truck);
  return {
    root,
    variants: { car, van, truck },
    setColor(hex: number) {
      for (const m of mats) m.color.setHex(hex);
    },
  };
}
