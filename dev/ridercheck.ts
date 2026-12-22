// The converted rider model on its own: bind pose from four sides, then frames of its clips.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadPacked } from '../src/render/assets';
const dir = new URLSearchParams(location.search).get('dir') ?? '/devbikes/rider/';
const r = new THREE.WebGLRenderer({ canvas: document.getElementById('c') as HTMLCanvasElement, antialias: true });
r.setSize(innerWidth, innerHeight);
const s = new THREE.Scene(); s.background = new THREE.Color(0x9aa4b0);
s.add(new THREE.HemisphereLight(0xffffff, 0x888888, 3)); const d = new THREE.DirectionalLight(0xffffff, 2); d.position.set(2, 4, 5); s.add(d);
const gltf = await loadPacked(new GLTFLoader(), dir, 'rider');
const show = (x: number, yaw: number, clip?: string, t = 0) => {
  const m = SkeletonUtils.clone(gltf.scene); m.position.x = x; m.rotation.y = yaw; m.traverse((o) => (o.frustumCulled = false)); s.add(m);
  if (clip) { const mx = new THREE.AnimationMixer(m); mx.clipAction(gltf.animations.find((a) => a.name === clip)!).play(); mx.setTime(t); }
};
[0, 0.8, Math.PI / 2, Math.PI].forEach((y, i) => show(-4.2 + i * 1.25, y));
show(0.9, 0.8, 'Idle', 0.5); show(1.9, 1.57, 'Run', 0.05); show(3, 1.57, 'Run', 0.25); show(4.1, 0.3, 'Run', 0.45);
const cam = new THREE.PerspectiveCamera(20, innerWidth / innerHeight, 0.1, 100); cam.position.set(0, 1.1, 13); cam.lookAt(0, 0.95, 0);
r.render(s, cam); (window as any).done = true;
