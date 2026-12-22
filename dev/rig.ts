import * as THREE from 'three';
import { loadAssets } from '../src/render/assets';
import { buildSportBike } from '../src/render/bike';
import { buildModelBike, type ModelName } from '../src/render/modelBike';
import { RiderRig, type RiderAction } from '../src/render/rider';
const c = document.getElementById('c') as HTMLCanvasElement;
const r = new THREE.WebGLRenderer({ canvas: c, antialias: true }); r.setSize(innerWidth, innerHeight); r.toneMapping = THREE.ACESFilmicToneMapping;
r.shadowMap.enabled = true;
const s = new THREE.Scene(); s.background = new THREE.Color(0x9aa4b0);
const pm = new THREE.PMREMGenerator(r);
const assets = await loadAssets(() => {});
s.environment = pm.fromEquirectangular(assets.envHdr).texture;
const sun = new THREE.DirectionalLight(0xffe0c0, 2.5); sun.position.set(3, 6, 4); sun.castShadow = true; s.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0x444448 })); ground.rotation.x = -Math.PI/2; ground.receiveShadow = true; s.add(ground);
const gltf = assets.rider;
const q = new URLSearchParams(location.search);
const view = q.get('view') ?? 'side';
const actions: RiderAction[] = [{ kind: 'ride' }, { kind: 'punch', side: 1, t: 0.16 }, { kind: 'kick', side: -1, t: 0.16 }, { kind: 'celebrate', t: 1 }];
actions.forEach((a, i) => {
  const models: ModelName[] = ['bmw', 'ducati', 'triple', 'bmw'];
  const bike = q.get('model') ? buildModelBike(assets.bikes[q.get('model') === 'all' ? models[i]! : (q.get('model') as ModelName)], q.get('model') === 'all' ? models[i]! : (q.get('model') as ModelName), [0xff3b6b, 0x36d6ff, 0xffa53b, 0xf5f5f5][i]!, 0x111111) : buildSportBike([0xff3b6b, 0x36d6ff, 0xffa53b, 0xf5f5f5][i]!, 0x111111, (['super', 'naked', 'tourer', 'super'] as const)[i], [0x16171a, 0xc9a04a, 0x6d727a, 0xc8202a][i]);
  if (view === 'right') bike.root.position.z = (i - 1.5) * 2.6; else if (view === 'one' || view === 'prof' || view === 'rear' || view === 'front') { if (i) bike.root.visible = false; } else bike.root.position.x = (i - 1.5) * 2.6;
  s.add(bike.root);
  const rig = new RiderRig(gltf, [0xff3b6b, 0x36d6ff, 0xffa53b, 0xf5f5f5][i]!);
  if (q.get('norider')) return;
  rig.mount(bike);
  s.updateMatrixWorld(true);
  rig.poseOnBike(bike, a, Number(q.get('tuck') ?? 0.6), 0, 0.016);
});
const cam = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.1, 100);
if (view === 'side') { cam.position.set(0, 1.6, 12); }
else if (view === 'back') { cam.position.set(0, 2.2, -9); }
else if (view === 'right') { cam.position.set(14, 1.2, 0); }
else if (view === 'one') { cam.position.set(2.2, 1.4, 1.8); }
else if (view === 'prof') { cam.position.set(5.2, 0.85, 0); }
else if (view === 'front') { cam.position.set(1.6, 1.2, 2.6); }
else if (view === 'rear') { cam.position.set(-1.1, 1.7, -2.6); }
else { cam.position.set(7, 3, 7); }
if (view === 'right') { actions.length; } 
cam.lookAt(0, 0.8, 0);
r.render(s, cam);
(window as any).done = true;
