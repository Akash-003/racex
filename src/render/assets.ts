import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

// Files loaded at start-up. Paths are relative so the build runs from any folder.

export interface Assets {
  rider: GLTF;
  grass: THREE.Texture;
  waterNormals: THREE.Texture;
  /** Real-world sky and land (Poly Haven, CC0) for lighting and reflections. */
  envHdr: THREE.DataTexture;
  /** Photo-scanned surfaces (Poly Haven, CC0): colour, normal and roughness maps. */
  pbr: Record<PbrName, PbrSet>;
}

export type PbrName = 'asphalt' | 'grass' | 'gravel' | 'rock';
export interface PbrSet {
  map: THREE.Texture;
  normal: THREE.Texture;
  rough: THREE.Texture;
}
const PBR_FILES: Record<PbrName, string> = { asphalt: 'asphalt-02', grass: 'leafy-grass', gravel: 'gravelly-sand', rock: 'rock-face' };

export async function loadAssets(onProgress: (share: number) => void): Promise<Assets> {
  const manager = new THREE.LoadingManager();
  manager.onProgress = (_url, loaded, total) => onProgress(loaded / total);
  const gltf = new GLTFLoader(manager);
  const tex = new THREE.TextureLoader(manager);
  const base = './assets/';
  const loadSet = async (file: string): Promise<PbrSet> => {
    const [map, normal, rough] = await Promise.all(['diff', 'nor-gl', 'rough'].map((m) => tex.loadAsync(`${base}textures/ph/${file}-${m}.jpg`)));
    map!.colorSpace = THREE.SRGBColorSpace;
    for (const t of [map!, normal!, rough!]) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return { map: map!, normal: normal!, rough: rough! };
  };
  const pbrP = Promise.all((Object.keys(PBR_FILES) as PbrName[]).map(async (k) => [k, await loadSet(PBR_FILES[k])] as const)).then(
    (e) => Object.fromEntries(e) as Record<PbrName, PbrSet>,
  );
  const [rider, grass, waterNormals, envHdr, pbr] = await Promise.all([
    loadRider(gltf, base + 'models/'),
    tex.loadAsync(base + 'textures/grass.jpg'),
    tex.loadAsync(base + 'textures/water-normals.jpg'),
    loadHdr(base + 'env/spruit-sunrise-1k.hdr.txt'),
    pbrP,
  ]);
  return { rider, grass, waterNormals, envHdr, pbr };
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
  const bin = fromBase64(b64);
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

function fromBase64(b64: string) {
  const raw = atob(b64.trim());
  const bin = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bin[i] = raw.charCodeAt(i);
  return bin;
}

/** The .hdr ships as base64 text, since the artifact page does not serve .hdr files. */
async function loadHdr(url: string): Promise<THREE.DataTexture> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const bin = fromBase64(await res.text());
  const loader = new HDRLoader();
  const d = loader.parse(bin.buffer) as { data: Uint16Array | Float32Array; width: number; height: number; type: THREE.TextureDataType };
  const t = new THREE.DataTexture(d.data, d.width, d.height, THREE.RGBAFormat, d.type);
  t.colorSpace = THREE.LinearSRGBColorSpace;
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.flipY = true;
  t.needsUpdate = true;
  return t;
}
