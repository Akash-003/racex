import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { buildSportBike } from '../src/render/bike';
import { RiderRig, type RiderAction } from '../src/render/rider';
const c = document.getElementById('c') as HTMLCanvasElement;
const r = new THREE.WebGLRenderer({ canvas: c, antialias: true }); r.setSize(innerWidth, innerHeight); r.toneMapping = THREE.ACESFilmicToneMapping;
r.shadowMap.enabled = true;
const s = new THREE.Scene(); s.background = new THREE.Color(0x9aa4b0);
const pm = new THREE.PMREMGenerator(r);
const hdr = await new HDRLoader().loadAsync('/assets/textures/venice_sunset_1k.hdr'); hdr.mapping = THREE.EquirectangularReflectionMapping;
s.environment = pm.fromEquirectangular(hdr).texture;
const sun = new THREE.DirectionalLight(0xffe0c0, 2.5); sun.position.set(3, 6, 4); sun.castShadow = true; s.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0x444448 })); ground.rotation.x = -Math.PI/2; ground.receiveShadow = true; s.add(ground);
const gltf = await new GLTFLoader().loadAsync('/assets/models/Soldier.glb');
const q = new URLSearchParams(location.search);
const view = q.get('view') ?? 'side';
const actions: RiderAction[] = [{ kind: 'ride' }, { kind: 'punch', side: 1, t: 0.16 }, { kind: 'kick', side: -1, t: 0.16 }, { kind: 'celebrate', t: 1 }];
actions.forEach((a, i) => {
  const bike = buildSportBike([0xff3b6b, 0x36d6ff, 0xffa53b, 0xf5f5f5][i]!, 0x111111);
  if (view === 'right') bike.root.position.z = (i - 1.5) * 2.6; else if (view === 'one') { if (i) bike.root.visible = false; } else bike.root.position.x = (i - 1.5) * 2.6;
  s.add(bike.root);
  const rig = new RiderRig(gltf, [0xff3b6b, 0x36d6ff, 0xffa53b, 0xf5f5f5][i]!);
  rig.mount(bike);
  s.updateMatrixWorld(true);
  rig.poseOnBike(bike, a, 0.6, 0, 0.016);
});
const cam = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.1, 100);
if (view === 'side') { cam.position.set(0, 1.6, 12); }
else if (view === 'back') { cam.position.set(0, 2.2, -9); }
else if (view === 'right') { cam.position.set(14, 1.2, 0); }
else if (view === 'one') { cam.position.set(2.2, 1.4, 1.8); }
else { cam.position.set(7, 3, 7); }
if (view === 'right') { actions.length; } 
cam.lookAt(0, 0.8, 0);
r.render(s, cam);
(window as any).done = true;
