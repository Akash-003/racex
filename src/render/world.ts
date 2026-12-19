import * as THREE from 'three';
import { ROAD_HALF_WIDTH, SHOULDER, Track } from '../sim/track';
import { Rng } from '../sim/sim';

// Builds the static world for a track: road, shoulders, terrain, sea, sky and scenery.

const STEP = 2; // metres between cross-sections

export const PALETTE = {
  skyTop: 0x2f63c9,
  skyHorizon: 0xffc497,
  fog: 0xf0bf98,
  sun: 0xffd4a3,
  sea: 0x1c6aa3,
  grass: [0x7aa65a, 0x93ae5c, 0xb9aa62, 0x6c9a52],
  rock: [0xa88a6c, 0x947560, 0xbba083],
  gravel: 0xd2bd95,
};

function hash(x: number, y: number) {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return h - Math.floor(h);
}
function noise(x: number, y: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy);
  const b = hash(ix + 1, iy);
  const c = hash(ix, iy + 1);
  const d = hash(ix + 1, iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Height of the land relative to the road at track position (s, x). Right = hills, left = cliff to the sea. */
export function landHeight(s: number, x: number) {
  const d = Math.abs(x) - ROAD_HALF_WIDTH - SHOULDER;
  if (d <= 0) return -0.05;
  const n = noise(s / 40, x / 25);
  if (x > 0) return Math.pow(d, 1.25) * 0.28 * (0.6 + 0.8 * n) + noise(s / 9, x / 7) * Math.min(2, d * 0.2);
  // Left: a short verge, then the cliff.
  if (d < 4) return -d * 0.12;
  return -0.5 - Math.min(45, (d - 4) * 1.4) * (0.7 + 0.5 * n);
}

function roadTexture(maxAniso: number) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#3b3e46';
  g.fillRect(0, 0, 256, 512);
  // Grain
  for (let i = 0; i < 5000; i++) {
    const v = 50 + Math.random() * 30;
    g.fillStyle = `rgba(${v},${v},${v + 6},0.5)`;
    g.fillRect(Math.random() * 256, Math.random() * 512, 1.5, 1.5);
  }
  const W = 256 / (ROAD_HALF_WIDTH * 2); // px per metre across
  const line = (x: number, w: number, color: string, dashed: boolean) => {
    g.fillStyle = color;
    const px = (x + ROAD_HALF_WIDTH) * W - (w * W) / 2;
    if (dashed) g.fillRect(px, 0, w * W, 200);
    else g.fillRect(px, 0, w * W, 512);
  };
  line(-ROAD_HALF_WIDTH + 0.3, 0.15, '#f2f2f2', false);
  line(ROAD_HALF_WIDTH - 0.3, 0.15, '#f2f2f2', false);
  line(-0.14, 0.1, '#f5c542', false);
  line(0.14, 0.1, '#f5c542', false);
  line(-3.5, 0.12, '#e8e8e8', true);
  line(3.5, 0.12, '#e8e8e8', true);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** A ribbon following the track through the given cross-section offsets. */
function ribbon(track: Track, xs: number[], heightAt: (s: number, x: number) => number, colorAt: ((s: number, x: number, y: number) => number) | null, uvs: boolean) {
  const rows = Math.floor(track.length / STEP) + 1;
  const cols = xs.length;
  const pos = new Float32Array(rows * cols * 3);
  const col = colorAt ? new Float32Array(rows * cols * 3) : null;
  const uv = uvs ? new Float32Array(rows * cols * 2) : null;
  const p = { x: 0, y: 0, z: 0 };
  const c = new THREE.Color();
  for (let r = 0; r < rows; r++) {
    const s = Math.min(track.length - 0.01, r * STEP);
    for (let k = 0; k < cols; k++) {
      const x = xs[k]!;
      track.worldAt(s, x, p);
      const h = heightAt(s, x);
      const i = r * cols + k;
      pos[i * 3] = p.x;
      pos[i * 3 + 1] = p.y + h;
      pos[i * 3 + 2] = p.z;
      if (col && colorAt) {
        c.setHex(colorAt(s, x, h));
        col[i * 3] = c.r;
        col[i * 3 + 1] = c.g;
        col[i * 3 + 2] = c.b;
      }
      if (uv) {
        uv[i * 2] = k / (cols - 1);
        uv[i * 2 + 1] = s / 12; // one texture tile per 12 m
      }
    }
  }
  const idx: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let k = 0; k < cols - 1; k++) {
      const a = r * cols + k;
      const b = a + 1;
      const d = a + cols;
      const e = d + 1;
      idx.push(a, b, d, b, e, d); // counter-clockwise seen from above
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (col) geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (uv) geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function skyDome() {
  const geo = new THREE.SphereGeometry(4000, 24, 12);
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      top: { value: new THREE.Color(PALETTE.skyTop) },
      horizon: { value: new THREE.Color(PALETTE.skyHorizon) },
      sunDir: { value: new THREE.Vector3(-0.5, 0.12, 1).normalize() },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; varying vec3 vDir;
      void main(){
        float h = clamp(vDir.y * 2.2, 0.0, 1.0);
        vec3 col = mix(horizon, top, pow(h, 0.7));
        float sun = max(dot(normalize(vDir), sunDir), 0.0);
        col += vec3(1.0, 0.75, 0.45) * pow(sun, 64.0) * 1.2 + vec3(1.0, 0.6, 0.3) * pow(sun, 6.0) * 0.25;
        if (vDir.y < 0.0) col = horizon;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

export interface World {
  group: THREE.Group;
  sky: THREE.Mesh;
  sun: THREE.DirectionalLight;
  sunOffset: THREE.Vector3;
}

export function buildWorld(track: Track, opts: { shadows: boolean; maxAniso: number; detail: number }): World {
  const group = new THREE.Group();
  const rng = new Rng(42);

  // Road
  const roadGeo = ribbon(track, [-ROAD_HALF_WIDTH, ROAD_HALF_WIDTH], () => 0, null, true);
  const road = new THREE.Mesh(roadGeo, new THREE.MeshStandardMaterial({ map: roadTexture(opts.maxAniso), roughness: 0.85, metalness: 0 }));
  road.receiveShadow = opts.shadows;
  group.add(road);

  // Gravel shoulders
  const gravelMat = new THREE.MeshStandardMaterial({ color: PALETTE.gravel, roughness: 1 });
  for (const side of [-1, 1]) {
    const xs = side < 0 ? [-ROAD_HALF_WIDTH - SHOULDER, -ROAD_HALF_WIDTH] : [ROAD_HALF_WIDTH, ROAD_HALF_WIDTH + SHOULDER];
    const g = new THREE.Mesh(ribbon(track, xs, () => -0.03, null, false), gravelMat);
    g.receiveShadow = opts.shadows;
    group.add(g);
  }

  // Terrain
  const terrainColor = (s: number, x: number, h: number) => {
    const n = hash(Math.floor(s / 6), Math.floor(x / 5));
    if (x < 0 && h < -2) return PALETTE.rock[Math.floor(n * 3)]!;
    if (x > 0 && h > 20 && n > 0.5) return PALETTE.rock[Math.floor(n * 3) % 3]!;
    return PALETTE.grass[Math.floor(n * 4)]!;
  };
  const E = ROAD_HALF_WIDTH + SHOULDER;
  const right = [E, E + 2, E + 5, E + 10, E + 18, E + 30, E + 48, E + 75, E + 110, E + 160];
  const left = [-E - 150, -E - 90, -E - 50, -E - 28, -E - 14, -E - 7, -E - 4, -E - 2, -E];
  const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 });
  for (const xs of [right, left]) {
    const t = new THREE.Mesh(ribbon(track, xs, landHeight, terrainColor, false), terrainMat);
    t.receiveShadow = opts.shadows;
    group.add(t);
  }

  // Sea
  let minY = Infinity;
  let cx = 0;
  let cz = 0;
  for (const s of track.samples) {
    minY = Math.min(minY, s.py);
    cx += s.px;
    cz += s.pz;
  }
  cx /= track.samples.length;
  cz /= track.samples.length;
  const sea = new THREE.Mesh(
    new THREE.PlaneGeometry(12000, 12000),
    new THREE.MeshStandardMaterial({ color: PALETTE.sea, roughness: 0.25, metalness: 0.4, emissive: 0x0a2a44, emissiveIntensity: 0.4 }),
  );
  sea.rotation.x = -Math.PI / 2;
  sea.position.set(cx, minY - 30, cz);
  group.add(sea);

  // Guard rail along the cliff side
  const railPosts = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.12, 0.8, 0.12),
    new THREE.MeshStandardMaterial({ color: 0xb9bcc4, metalness: 0.6, roughness: 0.4 }),
    Math.ceil(track.length / 4),
  );
  const beam = (() => {
    const xs = [-E - 0.4, -E - 0.4];
    const geo = ribbon(track, xs, () => 0, null, false);
    // Turn the zero-width ribbon into a vertical strip 0.5..0.85 m.
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) pos.setY(i, pos.getY(i) + (i % 2 === 0 ? 0.5 : 0.85));
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xd8dbe2, metalness: 0.7, roughness: 0.35, side: THREE.DoubleSide }));
  })();
  group.add(beam);
  const m4 = new THREE.Matrix4();
  const p = { x: 0, y: 0, z: 0 };
  let n = 0;
  for (let s = 0; s < track.length; s += 4) {
    track.worldAt(s, -E - 0.4, p);
    m4.makeTranslation(p.x, p.y + 0.4, p.z);
    railPosts.setMatrixAt(n++, m4);
  }
  railPosts.count = n;
  group.add(railPosts);

  // Scenery: palms and pines on the hills, rocks everywhere, a few on the verge.
  const count = Math.floor((track.length / 9) * opts.detail);
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 1, 6);
  trunkGeo.translate(0, 0.5, 0);
  const palmLeafGeo = new THREE.ConeGeometry(2.4, 1.2, 7);
  palmLeafGeo.translate(0, -0.1, 0);
  const pineGeo = new THREE.ConeGeometry(1.8, 5, 7);
  pineGeo.translate(0, 2.5, 0);
  const rockGeo = new THREE.IcosahedronGeometry(1, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x8a6a4a, flatShading: true }), count);
  const leaves = new THREE.InstancedMesh(palmLeafGeo, new THREE.MeshStandardMaterial({ color: 0x4f8f3e, flatShading: true }), count);
  const pines = new THREE.InstancedMesh(pineGeo, new THREE.MeshStandardMaterial({ color: 0x3f7444, flatShading: true }), count);
  const rocks = new THREE.InstancedMesh(rockGeo, new THREE.MeshStandardMaterial({ color: 0x9c8570, flatShading: true }), count);
  let nt = 0;
  let np = 0;
  let nr = 0;
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const sc = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const s = rng.range(0, track.length);
    const onRight = rng.next() < 0.8;
    const x = onRight ? E + 3 + Math.pow(rng.next(), 1.6) * 90 : -E - 2 - rng.next() * 4;
    const h = landHeight(s, x);
    track.worldAt(s, x, p);
    v.set(p.x, p.y + h, p.z);
    const kind = rng.next();
    if (kind < 0.4 && onRight) {
      // Palm: trunk + leaf cone
      const height = rng.range(5, 9);
      e.set(rng.range(-0.15, 0.15), rng.range(0, 6.28), rng.range(-0.15, 0.15));
      q.setFromEuler(e);
      sc.set(1, height, 1);
      m4.compose(v, q, sc);
      trunks.setMatrixAt(nt, m4);
      const top = new THREE.Vector3(0, height, 0).applyQuaternion(q).add(v);
      e.set(rng.range(-0.2, 0.2), rng.range(0, 6.28), rng.range(-0.2, 0.2));
      q.setFromEuler(e);
      sc.set(1, 1, 1);
      m4.compose(top, q, sc);
      leaves.setMatrixAt(nt++, m4);
    } else if (kind < 0.75 && onRight) {
      const k = rng.range(0.7, 1.5);
      e.set(0, rng.range(0, 6.28), 0);
      q.setFromEuler(e);
      sc.set(k, k * rng.range(0.9, 1.3), k);
      m4.compose(v, q, sc);
      pines.setMatrixAt(np++, m4);
    } else {
      const k = rng.range(0.4, onRight ? 2.6 : 1.1);
      e.set(rng.range(0, 6), rng.range(0, 6), rng.range(0, 6));
      q.setFromEuler(e);
      sc.set(k * rng.range(1, 1.6), k, k);
      v.y += k * 0.3;
      m4.compose(v, q, sc);
      rocks.setMatrixAt(nr++, m4);
    }
  }
  trunks.count = nt;
  leaves.count = nt;
  pines.count = np;
  rocks.count = nr;
  for (const im of [trunks, leaves, pines, rocks]) {
    im.castShadow = opts.shadows;
    im.frustumCulled = false;
    group.add(im);
  }

  // Lighting
  const hemi = new THREE.HemisphereLight(0xbfd9ff, 0x8a6a4a, 1.3);
  group.add(hemi);
  const sun = new THREE.DirectionalLight(PALETTE.sun, 2.6);
  const sunOffset = new THREE.Vector3(-60, 45, 90);
  if (opts.shadows) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc2 = sun.shadow.camera;
    sc2.left = -30;
    sc2.right = 30;
    sc2.top = 30;
    sc2.bottom = -30;
    sc2.near = 10;
    sc2.far = 250;
    sun.shadow.bias = -0.0008;
  }
  group.add(sun, sun.target);

  const sky = skyDome();
  group.add(sky);
  return { group, sky, sun, sunOffset };
}
