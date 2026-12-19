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
    gltf.loadAsync(base + 'models/rider.json'),
    tex.loadAsync(base + 'textures/grass.jpg'),
    tex.loadAsync(base + 'textures/water-normals.jpg'),
  ]);
  return { rider, grass, waterNormals };
}
