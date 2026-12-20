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
  /** Photo-scanned plants and rocks (Poly Haven, CC0), slimmed for the browser. */
  flora: Record<FloraName, GLTF>;
  impostors: Record<string, Impostor>;
  /** Real bike models (Sketchfab, credited), slimmed and debranded offline. */
  bikes: Record<ModelName, GLTF>;
}

import type { ModelName } from './modelBike';
const BIKE_MODELS: ModelName[] = ['bmw', 'ducati', 'triple'];

export const FLORA = ['fern_02', 'namaqualand_boulder_04', 'rock_moss_set_01'] as const;

/** A tree, shrub or grass clump baked offline from a scanned model into two crossed views. */
export interface Impostor {
  w: number; // plane width, metres
  h: number; // plane height, metres
  cy: number; // plane centre height above the ground
  views: [THREE.Texture, THREE.Texture]; // seen from the front and from the side
}
export type FloraName = (typeof FLORA)[number];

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
  const floraP = Promise.all(FLORA.map(async (n) => [n, await loadPacked(gltf, `${base}models/ph/${n}/`, n)] as const)).then(
    (e) => Object.fromEntries(e) as Record<FloraName, GLTF>,
  );
  const impostorsP = fetch(`${base}textures/flora/impostors.json`)
    .then((r) => r.json() as Promise<Record<string, { w: number; h: number; cy: number }>>)
    .then(async (meta) => {
      const entries = await Promise.all(
        Object.entries(meta).map(async ([name, m]) => {
          const views = (await Promise.all([0, 90].map((a) => tex.loadAsync(`${base}textures/flora/${name}-${a}.png`)))) as [THREE.Texture, THREE.Texture];
          for (const t of views) t.colorSpace = THREE.SRGBColorSpace;
          return [name, { ...m, views }] as const;
        }),
      );
      return Object.fromEntries(entries) as Record<string, Impostor>;
    });
  const bikesP = Promise.all(BIKE_MODELS.map(async (n) => [n, await loadPacked(gltf, `${base}models/bikes/${n}/`, n)] as const)).then(
    (e) => Object.fromEntries(e) as Record<ModelName, GLTF>,
  );
  const [rider, grass, waterNormals, envHdr, pbr, flora, impostors, bikes] = await Promise.all([
    loadRider(gltf, base + 'models/'),
    tex.loadAsync(base + 'textures/grass.jpg'),
    tex.loadAsync(base + 'textures/water-normals.jpg'),
    loadHdr(base + 'env/spruit-sunrise-1k.hdr.txt'),
    pbrP,
    floraP,
    impostorsP,
    bikesP,
  ]);
  return { rider, grass, waterNormals, envHdr, pbr, flora, impostors, bikes };
}

/**
 * The Claude artifact page cannot serve .glb or .bin files and blocks fetches of data: URIs,
 * so the rider ships as glTF JSON, its binary buffer as base64 text and its textures as JPEGs.
 * Here they are packed back into a GLB in memory.
 */
async function loadRider(loader: GLTFLoader, dir: string): Promise<GLTF> {
  return loadPacked(loader, dir, 'rider');
}

/** Load a model shipped as <name>.json + <name>-buffer.txt (+ image files beside them). */
export async function loadPacked(loader: GLTFLoader, dir: string, name: string): Promise<GLTF> {
  const get = async (name: string) => {
    const res = await fetch(dir + name);
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    return res.text();
  };
  const [json, b64] = await Promise.all([get(`${name}.json`), get(`${name}-buffer.txt`)]);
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
