// Offline impostor baker: renders a scanned model from fixed angles onto transparent PNGs.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
const q = new URLSearchParams(location.search);
const m = q.get('m')!;
const nodeName = q.get('node')!;
const W = Number(q.get('w') ?? 512), H = Number(q.get('h') ?? 1024);
const angles = (q.get('angles') ?? '0,90').split(',').map(Number);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
r.setSize(W, H, false);
r.setClearColor(0x46552f, 0);
const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xf4f8ff, 0x5a6a40, 2.4));
const sun = new THREE.DirectionalLight(0xfff3e0, 1.4);
scene.add(sun);
const gltf = await new GLTFLoader().loadAsync(`/devph/${m}/main.gltf`);
const tl = new THREE.TextureLoader();
const files: string[] = await (await fetch(`/devph-list?m=${m}`).catch(() => null))?.json?.().catch(() => []) ?? [];
gltf.scene.updateMatrixWorld(true);
const holder = new THREE.Group();
const jobs: Promise<unknown>[] = [];
const patch = Number(q.get('patch') ?? 0); // >0: scatter this many copies over a square patch
const patchSize = Number(q.get('size') ?? 1.6);
let seed = 48271;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const names = nodeName.split(',');
for (let copy = 0; copy < Math.max(1, patch); copy++) {
const node = gltf.scene.getObjectByName(names[copy % names.length]!)!;
const inv = new THREE.Matrix4().copy(node.parent!.matrixWorld).invert();
const place = new THREE.Matrix4();
if (patch) {
  const b0 = new THREE.Box3().setFromObject(node);
  const c0 = b0.getCenter(new THREE.Vector3());
  const p0 = c0.clone().applyMatrix4(inv);
  const k = 0.8 + rnd() * 0.6;
  place.compose(
    new THREE.Vector3((rnd() - 0.5) * patchSize - p0.x * k, 0, (rnd() - 0.5) * patchSize * 0.5 - p0.z * k),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rnd() * 6.28, 0)),
    new THREE.Vector3(k, k * (0.8 + rnd() * 0.5), k),
  );
}
node.traverse((o) => {
  const mesh = o as THREE.Mesh;
  if (!mesh.isMesh) return;
  const c = new THREE.Mesh(mesh.geometry, (mesh.material as THREE.MeshStandardMaterial).clone());
  c.applyMatrix4(new THREE.Matrix4().multiplyMatrices(place, new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld)));
  const mat = c.material as THREE.MeshStandardMaterial;
  const apply = (t: THREE.Texture) => {
    mat.alphaMap = t;
    mat.transparent = false;
    mat.alphaTest = 0.3;
    mat.side = THREE.DoubleSide;
    mat.needsUpdate = true;
  };
  const wantsAlpha = mat.transparent || mat.alphaTest > 0;
  jobs.push(
    tl.loadAsync(`/devph/${m}/textures/${mat.name}_alpha_1k.png`).then(apply, () =>
      wantsAlpha ? tl.loadAsync(`/devph/${m}/textures/${m}_alpha_1k.png`).then(apply, () => console.log('no alpha for', mat.name)) : undefined,
    ),
  );
  holder.add(c);
});
}
await Promise.all(jobs);
void files;
scene.add(holder);
const box = new THREE.Box3().setFromObject(holder);
const size = box.getSize(new THREE.Vector3());
const center = box.getCenter(new THREE.Vector3());
const out: { angle: number; data: string; width: number; height: number }[] = [];
for (const a of angles) {
  const rad = (a * Math.PI) / 180;
  // Horizontal extent seen from this angle (bounding circle keeps every view the same scale).
  const half = Math.max(size.x, size.z) / 2 * 1.02;
  const aspect = W / H;
  const halfH = Math.max(size.y / 2 * 1.02, half / aspect);
  const halfW = halfH * aspect;
  const cam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.1, 1000);
  const dir = new THREE.Vector3(Math.sin(rad), 0, Math.cos(rad));
  cam.position.copy(center).addScaledVector(dir, 100);
  cam.lookAt(center);
  sun.position.copy(center).add(new THREE.Vector3(Math.sin(rad + 0.6) * 50, 60, Math.cos(rad + 0.6) * 50));
  r.render(scene, cam);
  out.push({ angle: a, data: canvas.toDataURL('image/png'), width: halfW * 2, height: halfH * 2 });
}
(window as any).result = { out, size: [size.x, size.y, size.z], baseY: box.min.y, centerY: center.y };
