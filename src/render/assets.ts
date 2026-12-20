import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

// Files loaded at start-up. Paths are relative so the build runs from any folder.

export interface Assets {
  rider: GLTF;
  grass: THREE.Texture;
  waterNormals: THREE.Texture;
}

export async function loadAssets(onProgress: (share: number) => void): Promise<Assets> {
  const manager = new THREE.LoadingManager();
  manager.onProgress = (_url, loaded, total) => onProgress(loaded / total);
  const gltf = new GLTFLoader(manager);
  const tex = new THREE.TextureLoader(manager);
  const base = './assets/';
  const [rider, grass, waterNormals] = await Promise.all([
    loadRider(gltf, base + 'models/'),
    tex.loadAsync(base + 'textures/grass.jpg'),
    tex.loadAsync(base + 'textures/water-normals.jpg'),
  ]);
  return { rider, grass, waterNormals };
}

/**
 * The Claude artifact page cannot serve .glb or .bin files and blocks fetches of data: URIs,
 * so the rider ships as glTF JSON, its binary buffer as base64 text and its textures as JPEGs.
 * Here they are packed back into a GLB in memory.
 */
async function loadRider(loader: GLTFLoader, dir: string): Promise<GLTF> {
  const get = async (name: string) => {
    const res = await fetch(dir + name);
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    return res.text();
  };
  const [json, b64] = await Promise.all([get('rider.json'), get('rider-buffer.txt')]);
  const raw = atob(b64.trim());
  const bin = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bin[i] = raw.charCodeAt(i);
  const pad = (n: number) => (n + 3) & ~3;
  const jsonBytes = new TextEncoder().encode(json);
  const jLen = pad(jsonBytes.length);
  const bLen = pad(bin.length);
  const glb = new ArrayBuffer(12 + 8 + jLen + 8 + bLen);
  const v = new DataView(glb);
  const u = new Uint8Array(glb);
  v.setUint32(0, 0x46546c67, true); // 'glTF'
  v.setUint32(4, 2, true);
  v.setUint32(8, glb.byteLength, true);
  v.setUint32(12, jLen, true);
  v.setUint32(16, 0x4e4f534a, true); // JSON
  u.set(jsonBytes, 20);
  u.fill(0x20, 20 + jsonBytes.length, 20 + jLen);
  v.setUint32(20 + jLen, bLen, true);
  v.setUint32(24 + jLen, 0x004e4942, true); // BIN
  u.set(bin, 28 + jLen);
  return loader.parseAsync(glb, dir);
}
