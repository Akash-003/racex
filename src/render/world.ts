import { RoadIndex } from '../maps/surroundings';
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { Water } from 'three/examples/jsm/objects/Water.js';
import { ROAD_HALF_WIDTH, SHOULDER, Track, TWO_LANES, type TrackTheme } from '../sim/track';
import { Rng } from '../sim/sim';
import type { Assets, Impostor, PbrSet } from './assets';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { buildLand, Land, LAMP_GAP, nightLights, nightSky, snowMaterial } from './lands';
import { checkerTexture, bannerTexture, billboardTexture, asphaltTexture, cloudTexture } from './textures';

// The coastal highway world: sunset sky, sea, hills rising to distant mountains,
// palms and pines, guard rails, billboards and the start and finish gantries.

const STEP = 2; // metres between road cross-sections
const E = ROAD_HALF_WIDTH + SHOULDER;

/** Light and air for each kind of scenery. */
interface Look {
  sunElevation: number; // degrees
  sunAzimuth: number;
  fog: number;
  turbidity: number;
  rayleigh: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  cloudOpacity: number;
  /** Where the haze starts and ends, metres (phones see at most 2200 m). */
  haze: [number, number];
  /** Strength of the light reflected from the surroundings. */
  ambient: number;
}
const LOOKS: Record<TrackTheme, Look> = {
  // Mid-morning over the sea, lighting the hills.
  coast: { sunElevation: 30, sunAzimuth: 125, fog: 0xc8d4de, turbidity: 2, rayleigh: 1.1, sunColor: 0xfff0dc, sunIntensity: 2.6, hemiSky: 0xcfe0ff, hemiGround: 0x6a5040, hemiIntensity: 0.6, cloudOpacity: 0.6, haze: [350, 3800], ambient: 0.65 },
  // Late afternoon in the desert: low warm sun raking across the canyon walls.
  canyon: { sunElevation: 17, sunAzimuth: 70, fog: 0xe3bf98, turbidity: 5, rayleigh: 2.2, sunColor: 0xffcf96, sunIntensity: 2.9, hemiSky: 0xffe2c0, hemiGround: 0xa0603a, hemiIntensity: 1.15, cloudOpacity: 0.35, haze: [350, 3800], ambient: 0.65 },
  // Early morning, with sun through the mist between the trees.
  forest: { sunElevation: 24, sunAzimuth: 78, fog: 0xbccbc6, turbidity: 3.5, rayleigh: 1.2, sunColor: 0xffe8c4, sunIntensity: 2.5, hemiSky: 0xdde8ea, hemiGround: 0x3f452c, hemiIntensity: 0.7, cloudOpacity: 0.35, haze: [50, 1000], ambient: 0.55 },
  // A cold, clear midday above the tree line.
  alpine: { sunElevation: 24, sunAzimuth: 250, fog: 0xa9bfd9, turbidity: 1.2, rayleigh: 1.6, sunColor: 0xfff0dc, sunIntensity: 2.4, hemiSky: 0xc3d3ea, hemiGround: 0x8d99ab, hemiIntensity: 1.15, cloudOpacity: 0.6, haze: [160, 3000], ambient: 0.4 },
  // Night: street lamps from above, city glow all round. The "sun" stands in for the lamps.
  city: { sunElevation: 62, sunAzimuth: 160, fog: 0x141a2c, turbidity: 2, rayleigh: 1, sunColor: 0xffd9a6, sunIntensity: 1.1, hemiSky: 0x7f93c8, hemiGround: 0x3a3040, hemiIntensity: 1.05, cloudOpacity: 0, haze: [60, 1100], ambient: 1.35 },
  // A real street on a bright, slightly hazy day.
  street: { sunElevation: 46, sunAzimuth: 140, fog: 0xcfd6da, turbidity: 3.2, rayleigh: 1.1, sunColor: 0xfff1dc, sunIntensity: 2.7, hemiSky: 0xd6e2f0, hemiGround: 0x7d7468, hemiIntensity: 0.85, cloudOpacity: 0.55, haze: [90, 1300], ambient: 0.6 },
};
export const FOG_COLOR = LOOKS.coast.fog;
/** The scenery being built or shown; landHeight follows it. */
let THEME: TrackTheme = 'coast';

function hash(x: number, y: number) {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return h - Math.floor(h);
}
export function noise(x: number, y: number) {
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
export function fbm(x: number, y: number) {
  return noise(x, y) * 0.55 + noise(x * 2.1, y * 2.1) * 0.3 + noise(x * 4.3, y * 4.3) * 0.15;
}

/** Height of the land relative to the road. Right: hills rising to mountains. Left: cliff down to the sea. */
export function landHeight(s: number, x: number) {
  if (THEME === 'canyon') return canyonHeight(s, x);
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

export function smoothstep(a: number, b: number, t: number) {
  const k = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return k * k * (3 - 2 * k);
}

/** Canyon width on each side: a sandy floor before the wall starts. */
function canyonFloor(s: number, side: number) {
  return 5 + 22 * fbm(s / 170, side * 5.3);
}

/**
 * Red Canyon: a sandy floor, then steep terraced sandstone walls on both sides,
 * a mesa top, and taller buttes far away.
 */
function canyonHeight(s: number, x: number) {
  const d = Math.abs(x) - E;
  if (d <= 0) return -0.05;
  const side = x > 0 ? 1 : -1;
  const floor = canyonFloor(s, side);
  const bump = noise(s / 7, x / 6) * Math.min(0.9, d * 0.12);
  if (d < floor) return d * 0.03 + bump;
  const w = d - floor;
  const wallH = 38 + 70 * fbm(s / 230, side * 9.1);
  const wallW = 22 + 18 * fbm(s / 80, side * 2.7);
  const u = Math.min(1, w / wallW);
  // Ledges: each band rises steeply, then levels out before the next one.
  const bands = 4;
  const k = u * bands;
  const stepped = (Math.floor(k) + smoothstep(0.45, 0.95, k - Math.floor(k))) / bands;
  let h = floor * 0.03 + wallH * (0.75 * Math.min(1, stepped) + 0.25 * u);
  h += noise(s / 11, x / 9) * 3 * Math.min(1, w / 4);
  if (w > wallW) {
    const far = w - wallW;
    h += fbm(s / 140, x / 120) * 14 * Math.min(1, far / 40);
    // Distant buttes poke above the mesa.
    const b = fbm(s / 420 + 7, x / 260);
    if (far > 120) h += smoothstep(0.55, 0.7, b) * 120 * Math.min(1, (far - 120) / 160);
  }
  return h;
}

/** A strip following the track through a cross-section profile of (x, y) points. */
export function strip(
  track: Track,
  profile: [number, number][],
  opts: { land?: boolean | ((s: number, x: number) => number); uv?: 'world' | 'road'; color?: (s: number, x: number, h: number) => THREE.Color | null; step?: number; clear?: RoadIndex | null } = {},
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
      track.roadside(s, x, p);
      const h = typeof opts.land === 'function' ? opts.land(s, x) : opts.land ? landHeight(s, x) : y;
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
  /** Seen from above, which way round a triangle's corners run. */
  const turn = (a: number, b: number, c: number) =>
    (pos[b * 3]! - pos[a * 3]!) * (pos[c * 3 + 2]! - pos[a * 3 + 2]!) - (pos[b * 3 + 2]! - pos[a * 3 + 2]!) * (pos[c * 3]! - pos[a * 3]!);
  // At the start line the road is straight, so its first wide face shows the right way round.
  const way = Math.sign(turn(0, cols - 1, cols));
  const cuts = opts.land === true && THEME === 'coast';
  // Faces squeezed to slivers go too: they show as thin lines in the sky.
  const folded = (a: number, b: number, c: number) => {
    if (!cuts) return false;
    const width = Math.abs(profile[(b % cols)]![0] - profile[(a % cols)]![0]) || Math.abs(profile[(c % cols)]![0] - profile[(a % cols)]![0]);
    return turn(a, b, c) * way < width * step * 0.12;
  };
  // Real roads come back past themselves: land from one stretch must not lie across another.
  const crossed = new Uint8Array(opts.clear ? rows * cols : 0);
  if (opts.clear) {
    const E = ROAD_HALF_WIDTH + SHOULDER;
    const every = Math.max(1, Math.round(8 / step));
    for (let r = 0; r < rows; r += every)
      for (let k = 0; k < cols - 1; k++) {
        const x0 = profile[k]![0];
        const x1 = profile[k + 1]![0];
        const n = Math.ceil(Math.abs(x1 - x0) / 8);
        for (let i = 0; i <= n; i++) {
          const x = x0 + ((x1 - x0) * i) / n;
          if (Math.abs(x) < E + 6) continue;
          track.roadside(Math.min(track.length - 0.01, r * step), x, p);
          if (!opts.clear.find(p.x, p.z, E + 5)) continue;
          for (let q = Math.max(0, r - every); q < Math.min(rows, r + every); q++) crossed[q * cols + k] = 1;
          break;
        }
      }
  }
  const idx: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let k = 0; k < cols - 1; k++) {
      const a = r * cols + k;
      if (crossed[a]) continue;
      const b = a + 1;
      const d = a + cols;
      const e = d + 1;
      // Far out on the inside of a bend the land folds back over itself: leave those faces out.
      if (!folded(a, b, d)) idx.push(a, b, d);
      if (!folded(b, e, d)) idx.push(b, e, d);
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
  sky: THREE.Mesh;
  sun: THREE.DirectionalLight;
  sunDir: THREE.Vector3;
  water: Water | THREE.Mesh | null;
  clouds: THREE.Group;
  fogColor: number;
  haze: [number, number];
  ambient: number;
  /** Night tracks: the player's place on the road, for the headlight's beam. */
  headlight: THREE.Vector2 | null;
  track: Track;
  envMap: THREE.Texture;
  update(dt: number, camera: THREE.Camera): void;
}

/** Guard rail along one side of the road: a W-beam on posts. */
export function guardRail(group: THREE.Group, track: Track, side: -1 | 1, shadows: boolean) {
  const railMat = new THREE.MeshStandardMaterial({ color: 0xaeb3ba, metalness: 0.7, roughness: 0.42, envMapIntensity: 0.55, side: THREE.DoubleSide });
  const rail = new THREE.Mesh(
    strip(track, [
      [side * E + side * 0.3, 0.48],
      [side * E + side * 0.4, 0.56],
      [side * E + side * 0.33, 0.64],
      [side * E + side * 0.4, 0.72],
      [side * E + side * 0.3, 0.8],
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
    track.worldAt(s, side * (E + 0.26), p);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), track.headingAt(s));
    m4.compose(v.set(p.x, p.y - 0.05, p.z), q, sc);
    posts.setMatrixAt(n++, m4);
  }
  posts.count = n;
  posts.castShadow = shadows;
  group.add(posts);
}

/** Reflections and soft light: a real outdoor HDR photo, or city lights at night. Shared by the tracks that use it. */
const envMaps = new WeakMap<THREE.WebGLRenderer, Map<boolean, THREE.Texture>>();
function surroundings(renderer: THREE.WebGLRenderer, assets: Assets, night: boolean) {
  let maps = envMaps.get(renderer);
  if (!maps) envMaps.set(renderer, (maps = new Map()));
  let map = maps.get(night);
  if (!map) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    map = night ? pmrem.fromScene(nightLights(), 0.03).texture : pmrem.fromEquirectangular(assets.envHdr).texture;
    pmrem.dispose();
    maps.set(night, map);
  }
  return map;
}

/** Smooth foliage edges via MSAA; phones render without MSAA, so they use plain alpha test. */
let A2C = false;

export function buildWorld(track: Track, renderer: THREE.WebGLRenderer, assets: Assets, opts: { shadows: boolean; mobile: boolean }): World {
  A2C = !opts.mobile;
  THEME = track.theme;
  const look = LOOKS[THEME];
  const canyon = THEME === 'canyon';
  const street = THEME === 'street';
  const group = new THREE.Group();
  const rng = new Rng(42);
  const aniso = renderer.capabilities.getMaxAnisotropy();

  // Sky and sun
  const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - look.sunElevation), THREE.MathUtils.degToRad(look.sunAzimuth));
  const night = THEME === 'city';
  const makeSky = () => {
    if (night) return nightSky();
    const sky = new Sky();
    sky.scale.setScalar(4500);
    const u = sky.material.uniforms;
    u.turbidity!.value = look.turbidity;
    u.rayleigh!.value = look.rayleigh;
    u.mieCoefficient!.value = 0.0025;
    u.mieDirectionalG!.value = 0.86;
    u.sunPosition!.value.copy(sunDir);
    return sky;
  };
  const sky = makeSky();
  group.add(sky);
  const envMap = surroundings(renderer, assets, night);

  const hemi = new THREE.HemisphereLight(look.hemiSky, look.hemiGround, look.hemiIntensity);
  group.add(hemi);
  const sun = new THREE.DirectionalLight(look.sunColor, look.sunIntensity);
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
  const headlight = night ? new THREE.Vector2(-1000, 0) : null;
  const road = new THREE.Mesh(
    strip(track, [
      [-ROAD_HALF_WIDTH, 0],
      [ROAD_HALF_WIDTH, 0],
    ]),
    [roadMaterial(asphaltTexture(aniso), assets.pbr.asphalt, aniso, headlight)] as THREE.Material[],
  );
  if (track.widths) {
    // Narrow streets have one lane each way, so their own paint.
    road.material.push(roadMaterial(asphaltTexture(aniso, true), assets.pbr.asphalt, aniso, headlight));
    const { index } = road.geometry;
    for (let from = 0, r = 6; from < index!.count; r += 6) {
      const narrow = (i: number) => track.half((i / 6) * STEP) < TWO_LANES;
      if (r < index!.count && narrow(r) === narrow(from)) continue;
      const to = Math.min(r, index!.count);
      road.geometry.addGroup(from, to - from, narrow(from) ? 1 : 0);
      from = to;
    }
  } else road.geometry.addGroup(0, Infinity, 0);
  road.receiveShadow = true;
  group.add(road);
  // Gravel verges with a kerb lip
  const gravel = THEME === 'alpine' ? snowMaterial(assets, aniso) : night || THEME === 'street' ? pbrMaterial(assets.pbr.asphalt, 5, aniso, { color: night ? 0xb8bcc8 : 0xcfc6b8 }) : pbrMaterial(assets.pbr.gravel, 7, aniso, { color: canyon ? 0xe0b98e : THEME === 'forest' ? 0x9aa594 : 0xd8ccbb });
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

  const land = THEME === 'coast' || canyon ? null : new Land(track);
  const ground = (s: number, x: number) => (land ? land.height(s, x) : landHeight(s, x));
  let water: Water | THREE.Mesh | null = null;
  const waterNormals = assets.waterNormals;
  let extra: ((dt: number, camera: THREE.Camera) => void) | null = null;
  if (canyon) buildCanyon(group, track, assets, aniso);
  else if (land) extra = buildLand(group, land, assets, aniso, { ...opts, rng });
  else {
  // Terrain
  const grassTex = assets.grass;
  grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping;
  grassTex.anisotropy = aniso;
  grassTex.colorSpace = THREE.SRGBColorSpace;
  const tint = new THREE.Color();
  const lush = new THREE.Color(0x86ad63);
  const dry = new THREE.Color(0xb3b47a);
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
    pbrMaterial(assets.pbr.grass, 4.5, aniso, { vertexColors: true, envMapIntensity: 0.5 }),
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
    pbrMaterial(assets.pbr.rock, 3.5, aniso, { vertexColors: true, envMapIntensity: 0.5 }),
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
  waterNormals.wrapS = waterNormals.wrapT = THREE.RepeatWrapping;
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

  guardRail(group, track, -1, opts.shadows);
  }
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3(1, 1, 1);
  const p = { x: 0, y: 0, z: 0 };
  let n = 0;

  // Reflector posts on the hill side
  const markerGeo = new THREE.CylinderGeometry(0.06, 0.07, 1.0, 8);
  markerGeo.translate(0, 0.5, 0);
  const markers = new THREE.InstancedMesh(markerGeo, new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.5 }), Math.ceil(track.length / 40));
  const reflGeo = new THREE.BoxGeometry(0.08, 0.14, 0.13);
  reflGeo.translate(0, 0.82, 0);
  const refl = new THREE.InstancedMesh(reflGeo, new THREE.MeshStandardMaterial({ color: 0xff8a1a, emissive: 0xff7a00, emissiveIntensity: 1.6 }), Math.ceil(track.length / 40));
  n = 0;
  // A street has kerbs instead, and shop signs instead of billboards.
  for (let s = 20; s < track.length && !street; s += 40) {
    track.worldAt(s, E + 0.6, p);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), track.headingAt(s));
    m4.compose(v.set(p.x, p.y + ground(s, E + 0.6), p.z), q, sc);
    markers.setMatrixAt(n, m4);
    refl.setMatrixAt(n++, m4);
  }
  markers.count = refl.count = n;
  group.add(markers, refl);

  // Vegetation and rocks
  const detail = opts.mobile ? 0.55 : 1;
  if (canyon) scatterDesert(group, track, rng, detail, opts.shadows, assets);
  else if (!land) scatterVegetation(group, track, rng, detail, opts.shadows, assets);

  // Billboards on the hillside
  const boardTex = [billboardTexture(0), billboardTexture(1), billboardTexture(2)];
  const legMat = new THREE.MeshStandardMaterial({ color: 0x51555e, metalness: 0.6, roughness: 0.5 });
  for (let i = 0, s = 380; s < track.finishLine - 200 && !street; s += 620, i++) {
    const g = new THREE.Group();
    const face = new THREE.Mesh(new THREE.PlaneGeometry(9, 4.2), new THREE.MeshStandardMaterial({ map: boardTex[i % 3], roughness: 0.6, emissive: 0xffffff, emissiveMap: boardTex[i % 3], emissiveIntensity: night ? 0.9 : 0.15 }));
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
    g.position.set(p.x, p.y + ground(s, x) - 0.3, p.z);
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
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(E * 2 - 1.2, 1.4), new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: night ? 0.8 : 0.12, roughness: 0.7 }));
    banner.position.set(0, 7.4, -0.27);
    banner.rotation.y = Math.PI;
    const banner2 = banner.clone();
    banner2.position.z = 0.27;
    banner2.rotation.y = 0;
    g.add(beam, banner, banner2);
    track.worldAt(s, 0, p);
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = track.headingAt(s);
    g.scale.x = track.edge(s) / E;
    g.traverse((o) => (o.castShadow = opts.shadows));
    group.add(g);
    const line = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2, 1.6), new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.8 }));
    line.rotation.x = -Math.PI / 2;
    line.position.set(p.x, p.y + 0.02, p.z);
    line.rotation.z = -track.headingAt(s);
    line.rotation.order = 'YXZ';
    line.rotation.set(-Math.PI / 2, track.headingAt(s), 0, 'YXZ');
    line.scale.x = track.half(s) / ROAD_HALF_WIDTH;
    line.receiveShadow = true;
    group.add(line);
  };
  addGantry(40, 'START');
  addGantry(track.finishLine, 'FINISH');

  // Clouds: soft sprites far away, kept around the camera like the sky.
  const clouds = new THREE.Group();
  const cloudTex = cloudTexture();
  for (let i = 0; look.cloudOpacity && i < 16; i++) {
    const mat = new THREE.SpriteMaterial({ map: cloudTex, color: 0xffffff, transparent: true, opacity: look.cloudOpacity, fog: false, depthWrite: false });
    const sp = new THREE.Sprite(mat);
    const a = rng.range(0, Math.PI * 2);
    const d = rng.range(2200, 3400);
    sp.position.set(Math.cos(a) * d, rng.range(550, 1100), Math.sin(a) * d);
    const w = rng.range(900, 1800);
    sp.scale.set(w, w * rng.range(0.25, 0.4), 1);
    clouds.add(sp);
  }
  group.add(clouds);

  const update = (dt: number, camera: THREE.Camera) => {
    sky.position.copy(camera.position);
    clouds.position.copy(camera.position);
    if (water instanceof Water) water.material.uniforms.time!.value += dt * 0.6;
    else if (water) waterNormals.offset.x += dt * 0.004;
    extra?.(dt, camera);
  };

  return { group, sky, sun, sunDir, water, clouds, envMap, fogColor: look.fog, haze: look.haze, ambient: look.ambient, headlight, track, update };
}

interface Part {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
}

/** One variant of a scanned model, moved so its base sits at the origin. */
export function variant(gltf: GLTF, nodeName: string): Part[] {
  gltf.scene.updateMatrixWorld(true);
  const node = gltf.scene.getObjectByName(nodeName);
  if (!node) throw new Error(`model part missing: ${nodeName}`);
  const inv = new THREE.Matrix4().copy(node.parent!.matrixWorld).invert();
  const parts: Part[] = [];
  const box = new THREE.Box3();
  node.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const geo = m.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    geo.computeBoundingBox();
    box.union(geo.boundingBox!);
    const mat = (m.material as THREE.MeshStandardMaterial).clone();
    if (mat.alphaTest > 0 || mat.transparent) {
      mat.transparent = false;
      mat.alphaTest = 0.45;
      mat.alphaToCoverage = A2C;
      mat.side = THREE.DoubleSide;
    }
    parts.push({ geo, mat });
  });
  const c = box.getCenter(new THREE.Vector3());
  for (const p of parts) p.geo.translate(-c.x, -box.min.y, -c.z);
  return parts;
}

/**
 * Two crossed, two-sided quads showing a baked photo of the plant. Normals lean outward and up
 * so the sun shades each side like a rounded crown instead of a flat card.
 */
export function impostor(imp: Impostor, tint = 1, segs = 2, cutoff = 0.32): Part[] {
  return imp.views.map((tex, i) => {
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let yi = 0; yi <= segs; yi++) {
      for (let xi = 0; xi <= segs; xi++) {
        const u = xi / segs;
        const vv = yi / segs;
        const a = (u - 0.5) * imp.w;
        const y = imp.cy + (vv - 0.5) * imp.h;
        // View 0 faces +z (image right = +x); view 90 faces +x (image right = -z).
        const x = i === 0 ? a : 0;
        const z = i === 0 ? 0 : -a;
        pos.push(x, y, z);
        const n = new THREE.Vector3(x, imp.w * 0.45, z).normalize();
        nor.push(n.x, n.y, n.z);
        uv.push(u, vv);
      }
    }
    for (let yi = 0; yi < segs; yi++) {
      for (let xi = 0; xi < segs; xi++) {
        const a = yi * (segs + 1) + xi;
        const b = a + 1;
        const c = a + segs + 1;
        const d = c + 1;
        idx.push(a, b, d, a, d, c); // front
        idx.push(a, d, b, a, c, d); // back
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      color: new THREE.Color(tint, tint, tint),
      alphaTest: A2C ? cutoff : Math.max(cutoff, 0.3), // without MSAA a low cutoff shows dark fringes
      alphaToCoverage: A2C,
      roughness: 0.95,
      metalness: 0,
    });
    return { geo, mat };
  });
}

/** Collects placements for one variant, then becomes instanced meshes sharing them. */
export class Planting {
  readonly matrices: THREE.Matrix4[] = [];
  readonly colors: THREE.Color[] = [];
  constructor(readonly parts: Part[]) {}
  add(m: THREE.Matrix4, c: THREE.Color) {
    this.matrices.push(m.clone());
    this.colors.push(c.clone());
  }
  build(group: THREE.Group, shadows: boolean) {
    if (!this.matrices.length) return;
    for (const { geo, mat } of this.parts) {
      const im = new THREE.InstancedMesh(geo, mat, this.matrices.length);
      this.matrices.forEach((m, i) => {
        im.setMatrixAt(i, m);
        im.setColorAt(i, this.colors[i]!);
      });
      im.castShadow = shadows;
      im.receiveShadow = false;
      im.computeBoundingSphere();
      group.add(im);
    }
  }
}

/**
 * Photo-scanned pines, broadleaf trees, shrubs, ferns, grass and boulders (Poly Haven, CC0)
 * scattered along the hill side, with a few on the sea side of the road.
 */
function scatterVegetation(group: THREE.Group, track: Track, rng: Rng, detail: number, shadows: boolean, assets: Assets) {
  const p = { x: 0, y: 0, z: 0 };
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const sc = new THREE.Vector3();
  const v = new THREE.Vector3();
  const color = new THREE.Color();
  const { flora, impostors } = assets;
  const meshes = (gltf: GLTF, names: string[]) => names.map((n) => new Planting(variant(gltf, n)));
  const baked = (names: string[], tint = 1, segs = 2, cutoff = 0.32) => names.map((n) => new Planting(impostor(impostors[n]!, tint, segs, cutoff)));
  const firs = baked(['fir_tree_01_a_LOD0', 'fir_tree_01_b_LOD0', 'fir_tree_01_c_LOD0'], 0.82);
  const trees = baked(['island_tree_02_LOD0'], 0.85);
  const grass = baked(['grasspatch'], 1.05, 1, 0.12);
  const ferns = meshes(flora.fern_02, ['fern_02_a', 'fern_02_b', 'fern_02_c', 'fern_02_d']);
  const rocks = [
    ...meshes(flora.namaqualand_boulder_04, ['boulder_04']),
    ...meshes(flora.rock_moss_set_01, ['rock_moss_set_01_rock01', 'rock_moss_set_01_rock02', 'rock_moss_set_01_rock03', 'rock_moss_set_01_rock04', 'rock_moss_set_01_rock05', 'rock_moss_set_01_rock06']),
  ];
  const place = (set: Planting[], k: number, stretch = 1, tilt = 0) => {
    e.set(rng.range(-tilt, tilt), rng.range(0, 6.28), rng.range(-tilt, tilt));
    q.setFromEuler(e);
    sc.set(k, k * stretch, k);
    m4.compose(v, q, sc);
    rng.pick(set).add(m4, color);
  };

  // Forest on the hill: dense firs set back from the road, broadleaf trees and shrubs nearer.
  const count = Math.floor((track.length / 4) * detail);
  for (let i = 0; i < count; i++) {
    const s = rng.range(60, track.length - 20);
    const onRight = rng.next() < 0.88;
    const x = onRight ? E + 3 + Math.pow(rng.next(), 1.5) * 120 : -E - 1.5 - rng.next() * 3.5;
    const h = landHeight(s, x);
    if (h > 95) continue;
    track.worldAt(s, x, p);
    v.set(p.x, p.y + h - 0.1, p.z);
    const kind = rng.next();
    const nearRoad = x > 0 && x < E + 14;
    color.setHSL(0.25, 0.15, rng.range(0.82, 1.05));
    if (onRight && kind < 0.3) place(trees, rng.range(1.5, 2.3), rng.range(0.9, 1.2));
    else if (onRight && !nearRoad && kind < 0.45) place(trees, rng.range(1.5, 2.3), rng.range(0.9, 1.2));
    else if (kind < 0.8) place(trees, rng.range(0.55, 0.9), rng.range(0.7, 1));
    else if (kind < 0.88 && nearRoad) place(ferns, rng.range(1.2, 2.2));
    else {
      v.y -= 0.15;
      color.setHSL(0, 0, rng.range(0.8, 1));
      place(rocks, rng.range(0.25, onRight ? 1.4 : 0.6), rng.range(0.7, 1.1), 0.4);
    }
  }
  // A fir forest covering the hill, thickest a little way up the slope.
  const firCount = Math.floor((track.length / 0.6) * detail);
  for (let i = 0; i < firCount; i++) {
    const s = rng.range(40, track.length);
    const x = E + 7 + Math.pow(rng.next(), 1.15) * 230;
    const h = landHeight(s, x);
    if (h > 120) continue;
    track.worldAt(s, x, p);
    v.set(p.x, p.y + h - 0.2, p.z);
    color.setHSL(0.25, 0.15, rng.range(0.75, 1.05));
    place(firs, rng.range(0.7, 1.3), rng.range(0.9, 1.2));
  }
  // Tall grass clumps on the verges and lower slope
  const grassCount = Math.floor((track.length / 1.1) * detail);
  for (let i = 0; i < grassCount; i++) {
    const s = rng.range(30, track.length - 10);
    const right = rng.next() < 0.8;
    const x = right ? E + 0.6 + Math.pow(rng.next(), 1.3) * 30 : -E - 0.6 - rng.next() * 2;
    track.worldAt(s, x, p);
    v.set(p.x, p.y + landHeight(s, x) - 0.03, p.z);
    color.setHSL(0.2, 0.2, rng.range(0.8, 1.1));
    place(grass, rng.range(1.4, 2.2), rng.range(0.55, 0.8));
  }
  for (const set of [firs, trees, ferns, rocks, grass]) for (const pl of set) pl.build(group, shadows);
}

export function pbrMaterial(set: PbrSet, repeat: number, aniso: number, extra: THREE.MeshStandardMaterialParameters) {
  const t = (src: THREE.Texture) => {
    const c = src.clone();
    c.repeat.set(repeat, repeat);
    c.anisotropy = aniso;
    c.needsUpdate = true;
    return c;
  };
  return new THREE.MeshStandardMaterial({ map: t(set.map), normalMap: t(set.normal), roughnessMap: t(set.rough), roughness: 1, ...extra });
}

/**
 * Road: the canvas carries lane paint, tyre wear and patches on neutral grey; the shader swaps
 * that grey for the scanned asphalt photo, tiled finely, so the paint stays crisp.
 */
function roadMaterial(markings: THREE.Texture, set: PbrSet, aniso: number, headlight: THREE.Vector2 | null) {
  const tile = (src: THREE.Texture) => {
    const c = src.clone();
    c.repeat.set(5.6, 4.8); // about 2.5 m per tile (road UV: 14 m across, 12 m per unit along)
    c.anisotropy = aniso;
    c.needsUpdate = true;
    return c;
  };
  const detail = tile(set.map);
  const m = new THREE.MeshStandardMaterial({ map: markings, normalMap: tile(set.normal), roughnessMap: tile(set.rough), roughness: 1, envMapIntensity: 0.6 });
  m.normalScale.set(0.8, 0.8);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.detailMap = { value: detail };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D detailMap;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 det = texture2D(detailMap, vNormalMapUv).rgb;
        float paint = smoothstep(0.3, 0.45, max(diffuseColor.r, diffuseColor.g));
        diffuseColor.rgb = mix(det * (diffuseColor.rgb / 0.2158) * 0.42, diffuseColor.rgb, paint);`,
      );
    if (!headlight) return;
    // Pools of light under the street lamps (see LAMP_GAP) and the player's headlight beam.
    sh.uniforms.uHead = { value: headlight };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec2 uHead;').replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      {
        float s = vMapUv.y * 24.0; float x = (vMapUv.x - 0.5) * ${(ROAD_HALF_WIDTH * 2).toFixed(1)};
        float gap = ${LAMP_GAP.toFixed(1)};
        vec2 a = vec2(mod(s + gap * 0.5, gap) - gap * 0.5, x - 5.0);
        vec2 b = vec2(mod(s, gap) - gap * 0.5, x + 5.0);
        float pool = exp(-dot(a, a) / 24.0) + exp(-dot(b, b) / 24.0);
        float ahead = s - uHead.x - 2.0; float off = (x - uHead.y) / (1.2 + max(ahead, 0.0) * 0.16);
        float beam = smoothstep(0.0, 5.0, ahead) * exp(-ahead / 26.0) * exp(-off * off);
        totalEmissiveRadiance += diffuseColor.rgb * (vec3(1.0, 0.72, 0.42) * pool * 3.4 + vec3(0.9, 0.95, 1.0) * beam * 2.4);
      }`,
    );
  };
  m.customProgramCacheKey = () => (headlight ? 'road-night' : 'road');
  return m;
}

/** Sandstone walls on both sides of the road, coloured in horizontal strata. */
/** Distances from the road's centre where the canyon mesh has vertices. */
const CANYON_XS = [E, E + 2, E + 4, E + 7, E + 10, E + 14, E + 18, E + 22, E + 26, E + 30, E + 34, E + 38, E + 43, E + 48, E + 54, E + 62, E + 75, E + 95, E + 130, E + 190, E + 280, E + 420, E + 620];
const CANYON_STEP = 3;
/** Height of the canyon mesh itself, which cuts straight between its vertices. */
function canyonGround(s: number, x: number) {
  const side = x > 0 ? 1 : -1;
  const d = Math.max(E, Math.abs(x));
  let c = CANYON_XS.findIndex((v) => v > d) - 1;
  if (c < 0) c = CANYON_XS.length - 2;
  const u = (d - CANYON_XS[c]!) / (CANYON_XS[c + 1]! - CANYON_XS[c]!);
  const s0 = Math.floor(s / CANYON_STEP) * CANYON_STEP;
  const w = (s - s0) / CANYON_STEP;
  const h = (ds: number, k: number) => landHeight(s0 + ds, side * CANYON_XS[k]!);
  return (h(0, c) * (1 - u) + h(0, c + 1) * u) * (1 - w) + (h(CANYON_STEP, c) * (1 - u) + h(CANYON_STEP, c + 1) * u) * w;
}

function buildCanyon(group: THREE.Group, track: Track, assets: Assets, aniso: number) {
  const tint = new THREE.Color();
  const sand = new THREE.Color(0xd9b184);
  const strata = [0xb0553a, 0xc9774a, 0xdcae82, 0x9a4630, 0xc6683f, 0xe4c39c].map((c) => new THREE.Color(c));
  const scrub = new THREE.Color(0xa58a5c);
  const color = (s: number, x: number, h: number) => {
    const side = x > 0 ? 1 : -1;
    const d = Math.abs(x) - E;
    if (d < canyonFloor(s, side) + 1) return tint.copy(sand).multiplyScalar(0.92 + 0.16 * fbm(s / 25, x / 9));
    // Layers stay level across the whole canyon, with a slight wobble.
    const layer = h * 0.11 + fbm(s / 300, side) * 1.5;
    const i = Math.floor(layer);
    const a = strata[((i % strata.length) + strata.length) % strata.length]!;
    const b = strata[(((i + 1) % strata.length) + strata.length) % strata.length]!;
    tint.copy(a).lerp(b, smoothstep(0.75, 1, layer - i));
    tint.multiplyScalar(0.85 + 0.25 * fbm(s / 18, h / 6));
    // Flat mesa tops collect dust and scrub.
    if (h > 40 && d > 60) tint.lerp(scrub, 0.25 * fbm(s / 60, x / 60));
    return tint;
  };
  const xsRight = CANYON_XS;
  const mat = pbrMaterial(assets.pbr.rock, 3.2, aniso, { vertexColors: true, envMapIntensity: 0.45 });
  for (const side of [1, -1]) {
    const xs = (side > 0 ? xsRight : [...xsRight].reverse().map((x) => -x)).map((x) => [x, 0] as [number, number]);
    const wall = new THREE.Mesh(strip(track, xs, { land: true, uv: 'world', step: CANYON_STEP, color }), mat);
    wall.receiveShadow = true;
    group.add(wall);
  }
}

/** Boulders, dry desert scrub and straw-coloured grass on the canyon floor. */
function scatterDesert(group: THREE.Group, track: Track, rng: Rng, detail: number, shadows: boolean, assets: Assets) {
  const p = { x: 0, y: 0, z: 0 };
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const sc = new THREE.Vector3();
  const v = new THREE.Vector3();
  const color = new THREE.Color();
  const { flora, impostors } = assets;
  const meshes = (gltf: GLTF, names: string[]) => names.map((n) => new Planting(variant(gltf, n)));
  const baked = (names: string[], tint = 1, segs = 2, cutoff = 0.32) => names.map((n) => new Planting(impostor(impostors[n]!, tint, segs, cutoff)));
  const bushes = baked(['island_tree_02_LOD0'], 0.85);
  const grass = baked(['grasspatch'], 1.05, 1, 0.12);
  const rocks = [
    ...meshes(flora.namaqualand_boulder_04, ['boulder_04']),
    ...meshes(flora.rock_moss_set_01, ['rock_moss_set_01_rock01', 'rock_moss_set_01_rock02', 'rock_moss_set_01_rock03', 'rock_moss_set_01_rock04', 'rock_moss_set_01_rock05', 'rock_moss_set_01_rock06']),
  ];
  const place = (set: Planting[], k: number, stretch = 1, tilt = 0) => {
    e.set(rng.range(-tilt, tilt), rng.range(0, 6.28), rng.range(-tilt, tilt));
    q.setFromEuler(e);
    sc.set(k, k * stretch, k);
    m4.compose(v, q, sc);
    rng.pick(set).add(m4, color);
  };
  const spot = (s: number, x: number, sink: number) => {
    track.worldAt(s, x, p);
    v.set(p.x, p.y + canyonGround(s, x) - sink, p.z);
  };
  // Boulders that fell from the walls, heaped near the wall foot.
  const rockCount = Math.floor((track.length / 3) * detail);
  for (let i = 0; i < rockCount; i++) {
    const s = rng.range(30, track.length - 10);
    const side = rng.next() < 0.5 ? 1 : -1;
    const fl = canyonFloor(s, side);
    const d = rng.next() < 0.7 ? fl - 3 + rng.range(0, 8) : rng.range(1, fl);
    const x = side * (E + Math.max(0.8, d));
    const size = rng.range(0.4, d > fl - 4 ? 2.6 : 1.1);
    // Boulders roll off steep ground, and one left there would hang in the air.
    const around = [canyonGround(s, x - size), canyonGround(s, x + size), canyonGround(s - size, x), canyonGround(s + size, x)];
    if (Math.max(...around) - Math.min(...around) > size * 1.6) continue;
    // Sink it to the lowest ground under it.
    spot(s, x, 0);
    track.worldAt(s, x, p);
    v.y = p.y + Math.min(canyonGround(s, x), ...around) - 0.1 * size;
    // Warm the grey scans towards sandstone.
    color.setRGB(1.15, 0.78, 0.6).multiplyScalar(rng.range(0.8, 1.05));
    place(rocks, size, rng.range(0.6, 1.1), 0.5);
  }
  // Sparse desert scrub: small, dusty and olive.
  const bushCount = Math.floor((track.length / 9) * detail);
  for (let i = 0; i < bushCount; i++) {
    const s = rng.range(30, track.length - 10);
    const side = rng.next() < 0.5 ? 1 : -1;
    spot(s, side * (E + 1.5 + rng.range(0, canyonFloor(s, side))), 0.1);
    color.setRGB(1.0, 0.85, 0.55).multiplyScalar(rng.range(0.75, 0.95));
    place(bushes, rng.range(0.3, 0.6), rng.range(0.55, 0.8));
  }
  // Dry grass tufts along the verges.
  const grassCount = Math.floor((track.length / 2.2) * detail);
  for (let i = 0; i < grassCount; i++) {
    const s = rng.range(30, track.length - 10);
    const side = rng.next() < 0.5 ? 1 : -1;
    spot(s, side * (E + 0.6 + Math.pow(rng.next(), 1.4) * canyonFloor(s, side)), 0.03);
    color.setRGB(1.35, 1.05, 0.55).multiplyScalar(rng.range(0.8, 1.0));
    place(grass, rng.range(1.0, 1.7), rng.range(0.45, 0.7));
  }
  for (const set of [rocks, bushes, grass]) for (const pl of set) pl.build(group, shadows);
}
