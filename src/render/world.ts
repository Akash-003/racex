import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { Water } from 'three/examples/jsm/objects/Water.js';
import { ROAD_HALF_WIDTH, SHOULDER, Track } from '../sim/track';
import { Rng } from '../sim/sim';
import type { Assets } from './assets';
import { checkerTexture, bannerTexture, billboardTexture, asphaltTexture, rockTexture, cloudTexture, leafTexture } from './textures';

// The coastal highway world: sunset sky, sea, hills rising to distant mountains,
// palms and pines, guard rails, billboards and the start and finish gantries.

const STEP = 2; // metres between road cross-sections
export const SUN_ELEVATION = 9; // degrees: golden hour
export const SUN_AZIMUTH = 200;
export const FOG_COLOR = 0xd9b8a0;
const E = ROAD_HALF_WIDTH + SHOULDER;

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
function fbm(x: number, y: number) {
  return noise(x, y) * 0.55 + noise(x * 2.1, y * 2.1) * 0.3 + noise(x * 4.3, y * 4.3) * 0.15;
}

/** Height of the land relative to the road. Right: hills rising to mountains. Left: cliff down to the sea. */
export function landHeight(s: number, x: number) {
  const d = Math.abs(x) - E;
  if (d <= 0) return -0.05;
  if (x > 0) {
    const hill = Math.pow(Math.min(d, 160), 1.18) * 0.26 * (0.55 + 0.9 * fbm(s / 90, x / 60));
    const mountain = d > 140 ? Math.pow((d - 140) / 500, 1.3) * 260 * (0.45 + 0.8 * fbm(s / 380, x / 300)) : 0;
    return hill + mountain + noise(s / 9, x / 7) * Math.min(1.5, d * 0.15);
  }
  if (d < 5) return -d * 0.1;
  return -0.5 - Math.min(48, (d - 5) * 1.6) * (0.7 + 0.5 * fbm(s / 50, x / 30));
}

/** A strip following the track through a cross-section profile of (x, y) points. */
function strip(
  track: Track,
  profile: [number, number][],
  opts: { land?: boolean; uv?: 'world' | 'road'; color?: (s: number, x: number, h: number) => THREE.Color | null; step?: number } = {},
) {
  const step = opts.step ?? STEP;
  const rows = Math.floor(track.length / step) + 1;
  const cols = profile.length;
  const pos = new Float32Array(rows * cols * 3);
  const uv = new Float32Array(rows * cols * 2);
  const col = opts.color ? new Float32Array(rows * cols * 3) : null;
  const p = { x: 0, y: 0, z: 0 };
  for (let r = 0; r < rows; r++) {
    const s = Math.min(track.length - 0.01, r * step);
    for (let k = 0; k < cols; k++) {
      const [x, y] = profile[k]!;
      track.worldAt(s, x, p);
      const h = opts.land ? landHeight(s, x) : y;
      const i = r * cols + k;
      pos[i * 3] = p.x;
      pos[i * 3 + 1] = p.y + h;
      pos[i * 3 + 2] = p.z;
      if (opts.uv === 'world') {
        uv[i * 2] = p.x / 14;
        uv[i * 2 + 1] = p.z / 14;
      } else {
        uv[i * 2] = k / (cols - 1);
        uv[i * 2 + 1] = s / 12;
      }
      if (col && opts.color) {
        const c = opts.color(s, x, h);
        if (c) {
          col[i * 3] = c.r;
          col[i * 3 + 1] = c.g;
          col[i * 3 + 2] = c.b;
        }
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
      idx.push(a, b, d, b, e, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

export interface World {
  group: THREE.Group;
  sky: Sky;
  sun: THREE.DirectionalLight;
  sunDir: THREE.Vector3;
  water: Water | THREE.Mesh;
  clouds: THREE.Group;
  envMap: THREE.Texture;
  update(dt: number, camera: THREE.Camera): void;
}

export function buildWorld(track: Track, renderer: THREE.WebGLRenderer, assets: Assets, opts: { shadows: boolean; mobile: boolean }): World {
  const group = new THREE.Group();
  const rng = new Rng(42);
  const aniso = renderer.capabilities.getMaxAnisotropy();

  // Sky and sun
  const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - SUN_ELEVATION), THREE.MathUtils.degToRad(SUN_AZIMUTH));
  const makeSky = () => {
    const sky = new Sky();
    sky.scale.setScalar(4500);
    const u = sky.material.uniforms;
    u.turbidity!.value = 3.2;
    u.rayleigh!.value = 1.6;
    u.mieCoefficient!.value = 0.004;
    u.mieDirectionalG!.value = 0.86;
    u.sunPosition!.value.copy(sunDir);
    return sky;
  };
  const sky = makeSky();
  group.add(sky);
  // Environment lighting and reflections come from the same sky.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = makeSky();
  envSky.scale.setScalar(100);
  envScene.add(envSky);
  const envMap = pmrem.fromScene(envScene, 0, 0.1, 200).texture;
  pmrem.dispose();

  const hemi = new THREE.HemisphereLight(0xcfe0ff, 0x6a5040, 0.6);
  group.add(hemi);
  const sun = new THREE.DirectionalLight(0xffd2a6, 2.2);
  sun.position.copy(sunDir).multiplyScalar(120);
  if (opts.shadows) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const c = sun.shadow.camera;
    c.left = -28;
    c.right = 28;
    c.top = 28;
    c.bottom = -28;
    c.near = 1;
    c.far = 400;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
  }
  group.add(sun, sun.target);

  // Road
  const road = new THREE.Mesh(
    strip(track, [
      [-ROAD_HALF_WIDTH, 0],
      [ROAD_HALF_WIDTH, 0],
    ]),
    new THREE.MeshStandardMaterial({ map: asphaltTexture(aniso), roughness: 0.82, metalness: 0.0, envMapIntensity: 0.6 }),
  );
  road.receiveShadow = true;
  group.add(road);
  // Gravel verges with a kerb lip
  const gravel = new THREE.MeshStandardMaterial({ color: 0xbfa98a, roughness: 1, map: rockTexture(aniso, 0xc8b394) });
  for (const side of [-1, 1]) {
    const xs: [number, number][] =
      side < 0
        ? [
            [-E, -0.06],
            [-ROAD_HALF_WIDTH - 0.05, -0.02],
            [-ROAD_HALF_WIDTH, 0.005],
          ]
        : [
            [ROAD_HALF_WIDTH, 0.005],
            [ROAD_HALF_WIDTH + 0.05, -0.02],
            [E, -0.06],
          ];
    const g = new THREE.Mesh(strip(track, xs, { uv: 'world' }), gravel);
    g.receiveShadow = true;
    group.add(g);
  }

  // Terrain
  const grassTex = assets.grass;
  grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping;
  grassTex.anisotropy = aniso;
  grassTex.colorSpace = THREE.SRGBColorSpace;
  const tint = new THREE.Color();
  const lush = new THREE.Color(0x9cc06a);
  const dry = new THREE.Color(0xd8c07a);
  const rockC = new THREE.Color(0xa89482);
  const snow = new THREE.Color(0xf2efe8);
  const right: [number, number][] = [E, E + 2, E + 5, E + 10, E + 18, E + 30, E + 48, E + 75, E + 110, E + 160, E + 240, E + 360, E + 520, E + 760].map((x) => [x, 0]);
  const hills = new THREE.Mesh(
    strip(track, right, {
      land: true,
      uv: 'world',
      step: 4,
      color: (s, x, h) => {
        const n = fbm(s / 40, x / 30);
        tint.copy(lush).lerp(dry, n * 0.9);
        if (h > 40) tint.lerp(rockC, Math.min(1, (h - 40) / 60));
        if (h > 170) tint.lerp(snow, Math.min(1, (h - 170) / 40));
        return tint;
      },
    }),
    new THREE.MeshStandardMaterial({ map: grassTex, vertexColors: true, roughness: 1, envMapIntensity: 0.4 }),
  );
  hills.receiveShadow = true;
  group.add(hills);
  const leftXs: [number, number][] = [-E - 220, -E - 120, -E - 60, -E - 32, -E - 18, -E - 10, -E - 5, -E - 2.5, -E].map((x) => [x, 0]);
  const cliff = new THREE.Mesh(
    strip(track, leftXs, {
      land: true,
      uv: 'world',
      step: 4,
      color: (s, x, h) => (h > -1.5 ? tint.copy(lush).lerp(dry, fbm(s / 30, x / 10) * 0.6) : tint.copy(rockC).multiplyScalar(0.8 + 0.4 * fbm(s / 20, h / 8))),
    }),
    new THREE.MeshStandardMaterial({ map: rockTexture(aniso, 0xffffff), vertexColors: true, roughness: 0.95, envMapIntensity: 0.4 }),
  );
  cliff.receiveShadow = true;
  group.add(cliff);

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
  const waterNormals = assets.waterNormals;
  waterNormals.wrapS = waterNormals.wrapT = THREE.RepeatWrapping;
  let water: Water | THREE.Mesh;
  if (!opts.mobile) {
    water = new Water(new THREE.PlaneGeometry(14000, 14000), {
      textureWidth: 512,
      textureHeight: 512,
      waterNormals,
      sunDirection: sunDir.clone(),
      sunColor: 0xffd2a8,
      waterColor: 0x0b3f5c,
      distortionScale: 2.2,
      fog: true,
      alpha: 1,
    });
  } else {
    waterNormals.repeat.set(400, 400);
    water = new THREE.Mesh(
      new THREE.PlaneGeometry(14000, 14000),
      new THREE.MeshStandardMaterial({ color: 0x0f4a6a, roughness: 0.15, metalness: 0.6, normalMap: waterNormals, normalScale: new THREE.Vector2(0.6, 0.6) }),
    );
  }
  water.rotation.x = -Math.PI / 2;
  water.position.set(cx, minY - 32, cz);
  group.add(water);

  // Guard rail along the cliff: a W-beam on posts
  const railMat = new THREE.MeshStandardMaterial({ color: 0xc8ccd4, metalness: 0.85, roughness: 0.35, side: THREE.DoubleSide });
  const rail = new THREE.Mesh(
    strip(track, [
      [-E - 0.3, 0.48],
      [-E - 0.4, 0.56],
      [-E - 0.33, 0.64],
      [-E - 0.4, 0.72],
      [-E - 0.3, 0.8],
    ]),
    railMat,
  );
  rail.castShadow = true;
  group.add(rail);
  const postGeo = new THREE.BoxGeometry(0.1, 0.9, 0.16);
  postGeo.translate(0, 0.42, 0);
  const posts = new THREE.InstancedMesh(postGeo, new THREE.MeshStandardMaterial({ color: 0x8d929b, metalness: 0.7, roughness: 0.5 }), Math.ceil(track.length / 4));
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3(1, 1, 1);
  const p = { x: 0, y: 0, z: 0 };
  let n = 0;
  for (let s = 0; s < track.length; s += 4) {
    track.worldAt(s, -E - 0.26, p);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), track.headingAt(s));
    m4.compose(v.set(p.x, p.y - 0.05, p.z), q, sc);
    posts.setMatrixAt(n++, m4);
  }
  posts.count = n;
  posts.castShadow = opts.shadows;
  group.add(posts);

  // Reflector posts on the hill side
  const markerGeo = new THREE.CylinderGeometry(0.06, 0.07, 1.0, 8);
  markerGeo.translate(0, 0.5, 0);
  const markers = new THREE.InstancedMesh(markerGeo, new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.5 }), Math.ceil(track.length / 40));
  const reflGeo = new THREE.BoxGeometry(0.08, 0.14, 0.13);
  reflGeo.translate(0, 0.82, 0);
  const refl = new THREE.InstancedMesh(reflGeo, new THREE.MeshStandardMaterial({ color: 0xff8a1a, emissive: 0xff7a00, emissiveIntensity: 1.6 }), Math.ceil(track.length / 40));
  n = 0;
  for (let s = 20; s < track.length; s += 40) {
    track.worldAt(s, E + 0.6, p);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), track.headingAt(s));
    m4.compose(v.set(p.x, p.y + landHeight(s, E + 0.6), p.z), q, sc);
    markers.setMatrixAt(n, m4);
    refl.setMatrixAt(n++, m4);
  }
  markers.count = refl.count = n;
  group.add(markers, refl);

  // Vegetation and rocks
  const detail = opts.mobile ? 0.55 : 1;
  scatterVegetation(group, track, rng, detail, opts.shadows);

  // Billboards on the hillside
  const boardTex = [billboardTexture(0), billboardTexture(1), billboardTexture(2)];
  const legMat = new THREE.MeshStandardMaterial({ color: 0x51555e, metalness: 0.6, roughness: 0.5 });
  for (let i = 0, s = 380; s < track.finishLine - 200; s += 620, i++) {
    const g = new THREE.Group();
    const face = new THREE.Mesh(new THREE.PlaneGeometry(9, 4.2), new THREE.MeshStandardMaterial({ map: boardTex[i % 3], roughness: 0.6, emissive: 0xffffff, emissiveMap: boardTex[i % 3], emissiveIntensity: 0.15 }));
    face.position.y = 5.2;
    const back = new THREE.Mesh(new THREE.BoxGeometry(9.3, 4.5, 0.2), legMat);
    back.position.set(0, 5.2, -0.12);
    g.add(face, back);
    for (const lx of [-3, 3]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.25, 4, 0.25), legMat);
      leg.position.set(lx, 1.6, -0.15);
      g.add(leg);
    }
    const x = E + 9;
    track.worldAt(s, x, p);
    g.position.set(p.x, p.y + landHeight(s, x) - 0.3, p.z);
    // Face the oncoming riders, angled towards the road.
    g.rotation.y = track.headingAt(s) + Math.PI - 0.35;
    g.traverse((o) => (o.castShadow = opts.shadows));
    group.add(g);
  }

  // Start and finish gantries with a checkered line
  const addGantry = (s: number, label: string) => {
    const g = new THREE.Group();
    const truss = new THREE.MeshStandardMaterial({ color: 0x2a2c33, metalness: 0.7, roughness: 0.4 });
    for (const x of [-E + 0.5, E - 0.5]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.6, 7, 0.6), truss);
      leg.position.set(x, 3.5, 0);
      g.add(leg);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(E * 2, 1.6, 0.5), truss);
    beam.position.y = 7.4;
    const tex = bannerTexture(label);
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(E * 2 - 1.2, 1.4), new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12, roughness: 0.7 }));
    banner.position.set(0, 7.4, -0.27);
    banner.rotation.y = Math.PI;
    const banner2 = banner.clone();
    banner2.position.z = 0.27;
    banner2.rotation.y = 0;
    g.add(beam, banner, banner2);
    track.worldAt(s, 0, p);
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = track.headingAt(s);
    g.traverse((o) => (o.castShadow = opts.shadows));
    group.add(g);
    const line = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2, 1.6), new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.8 }));
    line.rotation.x = -Math.PI / 2;
    line.position.set(p.x, p.y + 0.02, p.z);
    line.rotation.z = -track.headingAt(s);
    line.rotation.order = 'YXZ';
    line.rotation.set(-Math.PI / 2, track.headingAt(s), 0, 'YXZ');
    line.receiveShadow = true;
    group.add(line);
  };
  addGantry(40, 'START');
  addGantry(track.finishLine, 'FINISH');

  // Clouds: soft sprites far away, kept around the camera like the sky.
  const clouds = new THREE.Group();
  const cloudTex = cloudTexture();
  for (let i = 0; i < 16; i++) {
    const mat = new THREE.SpriteMaterial({ map: cloudTex, color: 0xffe0cc, transparent: true, opacity: 0.75, fog: false, depthWrite: false });
    const sp = new THREE.Sprite(mat);
    const a = rng.range(0, Math.PI * 2);
    const d = rng.range(2200, 3400);
    sp.position.set(Math.cos(a) * d, rng.range(250, 650), Math.sin(a) * d);
    const w = rng.range(900, 1800);
    sp.scale.set(w, w * rng.range(0.25, 0.4), 1);
    clouds.add(sp);
  }
  group.add(clouds);

  const update = (dt: number, camera: THREE.Camera) => {
    sky.position.copy(camera.position);
    clouds.position.copy(camera.position);
    if (water instanceof Water) water.material.uniforms.time!.value += dt * 0.6;
    else waterNormals.offset.x += dt * 0.004;
  };

  return { group, sky, sun, sunDir, water, clouds, envMap, update };
}

function scatterVegetation(group: THREE.Group, track: Track, rng: Rng, detail: number, shadows: boolean) {
  const p = { x: 0, y: 0, z: 0 };
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const sc = new THREE.Vector3();
  const v = new THREE.Vector3();
  const color = new THREE.Color();

  // Pine: three stacked cones on a short trunk
  const pineParts = [new THREE.CylinderGeometry(0.15, 0.22, 1.6, 7).translate(0, 0.8, 0)];
  const tiers = [
    [2.2, 3.2, 2.4],
    [1.7, 2.8, 3.9],
    [1.1, 2.4, 5.2],
  ];
  for (const [r, h, y] of tiers) pineParts.push(new THREE.ConeGeometry(r!, h!, 9).translate(0, y!, 0));
  const pineGeo = mergeColored(pineParts, [0x6b4a32, 0x2f5d36, 0x356a3c, 0x3d7642]);
  // Palm: curved trunk with drooping fronds
  const trunkCurve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.9, 4, 0), new THREE.Vector3(0.6, 8, 0));
  const trunk = new THREE.TubeGeometry(trunkCurve, 12, 0.2, 7, false);
  const leafTex = leafTexture();
  const frondGeo = new THREE.PlaneGeometry(1.1, 4.2, 1, 8);
  {
    const pos = frondGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) + 2.1; // 0..4.2 along the leaf
      pos.setXYZ(i, pos.getX(i), -0.08 * y * y + 0.4 * y, y * 0.92);
    }
    frondGeo.computeVertexNormals();
  }
  const fronds: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) {
    const g = frondGeo.clone();
    g.rotateY((i / 9) * Math.PI * 2 + (i % 2) * 0.2);
    g.translate(0.6, 7.9, 0);
    fronds.push(g);
  }
  const frondGeoAll = mergeColored(fronds, fronds.map(() => 0xffffff));
  const bushGeo = new THREE.IcosahedronGeometry(1, 2);
  displace(bushGeo, 0.22, 3);
  const rockGeo = new THREE.IcosahedronGeometry(1, 1);
  displace(rockGeo, 0.3, 5);
  rockGeo.computeVertexNormals();

  const count = Math.floor((track.length / 7) * detail);
  const pines = new THREE.InstancedMesh(pineGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), count);
  const trunks = new THREE.InstancedMesh(trunk, new THREE.MeshStandardMaterial({ color: 0x8b6b4c, roughness: 0.95 }), count);
  const palms = new THREE.InstancedMesh(frondGeoAll, new THREE.MeshStandardMaterial({ map: leafTex, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.8 }), count);
  const bushes = new THREE.InstancedMesh(bushGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }), count);
  const rocks = new THREE.InstancedMesh(rockGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }), count);
  let np = 0;
  let nt = 0;
  let nb = 0;
  let nr = 0;
  for (let i = 0; i < count; i++) {
    const s = rng.range(60, track.length - 20);
    const onRight = rng.next() < 0.82;
    const x = onRight ? E + 2.5 + Math.pow(rng.next(), 1.8) * 120 : -E - 1.5 - rng.next() * 3.5;
    const h = landHeight(s, x);
    if (h > 90) continue;
    track.worldAt(s, x, p);
    v.set(p.x, p.y + h - 0.1, p.z);
    const kind = rng.next();
    const nearRoad = x > 0 && x < E + 25;
    if (onRight && kind < (nearRoad ? 0.45 : 0.2)) {
      e.set(0, rng.range(0, 6.28), 0);
      q.setFromEuler(e);
      sc.setScalar(rng.range(0.85, 1.25));
      m4.compose(v, q, sc);
      trunks.setMatrixAt(nt, m4);
      palms.setMatrixAt(nt, m4);
      nt++;
    } else if (onRight && kind < 0.75) {
      const k = rng.range(0.8, 1.7);
      e.set(0, rng.range(0, 6.28), 0);
      q.setFromEuler(e);
      sc.set(k, k * rng.range(0.9, 1.35), k);
      m4.compose(v, q, sc);
      pines.setMatrixAt(np, m4);
      pines.setColorAt(np++, color.setHSL(0.3 + rng.range(-0.04, 0.05), 0.35, rng.range(0.75, 1.05)));
    } else if (kind < 0.88) {
      const k = rng.range(0.5, 1.3);
      e.set(0, rng.range(0, 6.28), 0);
      q.setFromEuler(e);
      sc.set(k * 1.3, k * 0.8, k * 1.1);
      m4.compose(v, q, sc);
      bushes.setMatrixAt(nb, m4);
      bushes.setColorAt(nb++, color.setHSL(0.24 + rng.range(-0.04, 0.05), 0.45, rng.range(0.28, 0.4)));
    } else {
      const k = rng.range(0.4, onRight ? 2.8 : 1.0);
      e.set(rng.range(0, 6), rng.range(0, 6), rng.range(0, 6));
      q.setFromEuler(e);
      sc.set(k * rng.range(1, 1.6), k * 0.7, k);
      v.y += k * 0.2;
      m4.compose(v, q, sc);
      rocks.setMatrixAt(nr, m4);
      rocks.setColorAt(nr++, color.setHSL(0.07, 0.15, rng.range(0.45, 0.62)));
    }
  }
  pines.count = np;
  trunks.count = palms.count = nt;
  bushes.count = nb;
  rocks.count = nr;
  for (const im of [pines, trunks, palms, bushes, rocks]) {
    im.castShadow = shadows;
    im.receiveShadow = false;
    im.frustumCulled = false;
    group.add(im);
  }
}

function displace(geo: THREE.BufferGeometry, amount: number, freq: number) {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  // Merge-safe displacement: same position → same offset.
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = noise(v.x * freq + 10, v.y * freq + v.z * freq * 0.7);
    v.multiplyScalar(1 + (n - 0.5) * amount * 2);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
}

/** Merge geometries into one, giving each part a flat vertex colour. */
function mergeColored(parts: THREE.BufferGeometry[], colors: number[]) {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  parts.forEach((g0, i) => {
    const g = g0.index ? g0.toNonIndexed() : g0;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    c.setHex(colors[i] ?? 0xffffff);
    const P = g.getAttribute('position') as THREE.BufferAttribute;
    const N = g.getAttribute('normal') as THREE.BufferAttribute;
    const U = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
    for (let k = 0; k < P.count; k++) {
      pos.push(P.getX(k), P.getY(k), P.getZ(k));
      nor.push(N.getX(k), N.getY(k), N.getZ(k));
      uv.push(U ? U.getX(k) : 0, U ? U.getY(k) : 0);
      col.push(c.r, c.g, c.b);
    }
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}
