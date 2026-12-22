import * as THREE from 'three';
import { loadAssets } from '../src/render/assets';
import { buildCar } from '../src/render/cars';
const c = document.getElementById('c') as HTMLCanvasElement;
const r = new THREE.WebGLRenderer({ canvas: c, antialias: true }); r.setSize(innerWidth, innerHeight); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.85;
r.shadowMap.enabled = true;
const s = new THREE.Scene(); s.background = new THREE.Color(0x9fb2c4);
const assets = await loadAssets(() => {});
s.environment = new THREE.PMREMGenerator(r).fromEquirectangular(assets.envHdr).texture; s.environmentIntensity = 0.65;
const sun = new THREE.DirectionalLight(0xfff0dc, 2.6); sun.position.set(-6, 10, 8); sun.castShadow = true; sun.shadow.camera.left = sun.shadow.camera.bottom = -20; sun.shadow.camera.right = sun.shadow.camera.top = 20; s.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: 0x55565a })); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; s.add(ground);
const kinds = ['hatch', 'sedan', 'suv', 'pickup', 'van', 'truck', 'bus'] as const;
const cols = [0xe9e9e6, 0x8e1b1b, 0x18191c, 0xb8bcc2, 0xe9e9e6, 0x1f3352, 0xd8b23a];
const view = new URLSearchParams(location.search).get('view') ?? 'front';
kinds.forEach((k, i) => {
  const car = buildCar();
  for (const [kk, g] of Object.entries(car.variants)) g.visible = kk === k;
  car.setColor(cols[i]!);
  car.setLights(i === 2 ? 1 : 0, i === 1 ? 1 : 0, true);
  car.root.position.set((i - 3) * 3.4, 0, 0);
  s.add(car.root);
});
const cam = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 200);
const one = new URLSearchParams(location.search).get('at');
if (one) { cam.fov = 30; cam.updateProjectionMatrix(); const x = (Number(one) - 3) * 3.4; cam.position.set(x + 7, 2.4, view === 'front' ? 9 : -9); cam.lookAt(x + 1.7, 0.8, 0); }
else if (view === 'front') cam.position.set(4, 4, 16); else cam.position.set(-4, 4, -16);
if (!one) cam.lookAt(0, 1, 0);
r.render(s, cam);
(window as unknown as { done: boolean }).done = true;
