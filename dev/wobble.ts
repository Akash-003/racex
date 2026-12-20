import * as THREE from 'three';
import { loadAssets } from '../src/render/assets';
import { buildModelBike, type ModelName } from '../src/render/modelBike';
const assets = await loadAssets(() => {});
const out: string[] = [];
for (const name of ['bmw', 'ducati', 'triple'] as ModelName[]) {
  if (location.search.includes('old')) delete (assets.bikes[name].parser.json as any).extras;
  const bike = buildModelBike(assets.bikes[name], name, 0xff0000, 0);
  for (const [label, w] of [['F', bike.frontWheel], ['R', bike.rearWheel]] as const) {
    const pts: string[] = [];
    let maxDev = 0;
    const base = new THREE.Box3();
    for (let k = 0; k < 8; k++) {
      w.userData.spin.rotation.x = (k / 8) * Math.PI * 2;
      bike.root.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(w.userData.spin, true);
      if (k === 0) base.copy(b);
      maxDev = Math.max(maxDev, b.min.distanceTo(base.min), b.max.distanceTo(base.max));
      pts.push(b.min.y.toFixed(3));
    }
    out.push(`${name} ${label} bbox drift over a turn: ${(maxDev * 1000).toFixed(1)} mm; min.y ${pts.join(' ')}`);
  }
}
console.log(out.join('\n'));
(window as any).done = true;
