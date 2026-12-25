import * as THREE from 'three';
import { ROAD_HALF_WIDTH, SHOULDER, type Track } from '../sim/track';
import type { Rng } from '../sim/sim';
import type { Assets, Impostor } from './assets';
import { RoadIndex } from '../maps/surroundings';
import { buildStreet } from './street';
import { fbm, guardRail, impostor, noise, pbrMaterial, Planting, smoothstep, strip, variant } from './world';

// Scenery for Timber Valley, Frost Pass and Midnight City. Their land lies on both sides of
// the road, so its height is worked out from the nearest stretch of road: ground that a tight
// bend folds back over another part of the track then matches the ground already there.

const E = ROAD_HALF_WIDTH + SHOULDER;
/** Metres between street lamps on one side of the road. */
export const LAMP_GAP = 40;

/**
 * Terrain profile, metres above the road. Far hills take their shape from the place on the map (`wx`, `wz`),
 * so they stay smooth where the nearest stretch of road changes.
 * `d` is the distance beyond the verge, `side` -1 left or 1 right.
 */
type Profile = (s: number, d: number, side: number, wx: number, wz: number) => number;

const PROFILES: Partial<Record<Track['theme'], Profile>> = {
  // Soft wooded hills, close to the road on both sides.
  forest: (s, d, side, wx, wz) => {
    const rise = 0.55 + 1.3 * fbm(s / 130 + side * 7, side * 3.1);
    const hill = Math.pow(Math.max(0, Math.min(d, 170) - 2.5), 1.1) * 0.15 * rise;
    const far = d > 150 ? Math.pow((d - 150) / 450, 1.2) * 150 * (0.4 + 0.9 * fbm(wx / 320, wz / 260)) : 0;
    return hill + far + noise(s / 8, d / 6 + side * 40) * Math.min(1, d * 0.12) - Math.min(0.35, d * 0.12);
  },
  // Right: a snow slope rising to crags. Left: a drop into the valley, with peaks across it.
  alpine: (s, d, side, wx, wz) => {
    const bank = 0.75 * smoothstep(0.2, 1.4, d) * (0.7 + 0.6 * noise(s / 5, side * 9));
    const crag = (a: number, b: number) => 1 - Math.abs(2 * fbm(a, b) - 1);
    if (side > 0) {
      const slope = Math.pow(Math.max(0, Math.min(d, 130) - 3), 1.16) * 0.36 * (0.5 + 0.9 * fbm(s / 85, d / 50));
      const peak = d > 95 ? Math.pow((d - 95) / 420, 1.15) * 330 * (0.35 + 0.9 * crag(wx / 230, wz / 230)) : 0;
      return bank + slope + peak + noise(s / 9, d / 8) * Math.min(1.6, d * 0.1);
    }
    const drop = -Math.min(95, Math.max(0, d - 6) * 0.62) * (0.75 + 0.45 * fbm(s / 60, d / 45));
    const peaks = d > 300 ? Math.pow((d - 300) / 400, 1.1) * 420 * (0.3 + 0.9 * crag(wx / 270 + 5, wz / 270)) : 0;
    return bank * smoothstep(7, 3, d) + drop + peaks;
  },
  city: (_s, d) => 0.14 * smoothstep(0, 0.15, d),
  street: (_s, d) => 0.1 * smoothstep(0, 1.2, d),
};

/** The land's height in world space, measured from the nearest stretch of road. */
export class Land {
  private readonly pts: { s: number; x: number; y: number; z: number }[] = [];
  /** Every other point: near enough for land further out, and twice as quick to search. */
  private readonly coarse: { s: number; x: number; y: number; z: number }[];
  private readonly profile: Profile;
  private readonly p = { x: 0, y: 0, z: 0 };
  /** Mesh columns, metres beyond the verge. */
  readonly columns: number[];

  constructor(readonly track: Track) {
    this.profile = PROFILES[track.theme]!;
    for (let s = 0; s < track.length; s += 12) {
      const q = track.sample(s);
      this.pts.push({ s, x: q.px, y: q.py, z: q.pz });
    }
    this.coarse = this.pts.filter((_, i) => i % 2 === 0);
    this.columns = track.theme === 'city' ? [0, 0.15, 6, 60, 200, 420, 700] : [0, 0.6, 1.5, 3, 5, 8, 12, 17, 24, 33, 45, 60, 80, 105, 140, 185, 240, 310, 400, 510, 660];
  }

  /**
   * The nearest stretch of road to a point: where along it, how far beyond the verge, on which side,
   * and how much higher the road is there than at `s`. Also leaves the point's map position in `p`.
   */
  nearest(s: number, x: number) {
    const t = this.track;
    t.roadside(s, x, this.p);
    const { x: wx, z: wz } = this.p;
    const own = Math.abs(x);
    const near = { s, d: own - E, side: x > 0 ? 1 : -1, lift: 0 };
    if (own < 40) return near;
    let best = Infinity;
    let at = 0;
    let sum = 0;
    let level = 0;
    const pts = this.coarse;
    for (let i = 0; i < pts.length; i++) {
      const q = pts[i]!;
      const dd = (q.x - wx) ** 2 + (q.z - wz) ** 2;
      if (dd < best) {
        best = dd;
        at = i;
      }
      // Road levels blend by distance, so land between two stretches slopes from one to the other.
      const w = 1 / (dd * dd * dd + 1);
      sum += w;
      level += w * q.y;
    }
    const q = pts[at]!;
    const h = t.sample(q.s);
    near.lift = (level / sum - t.sample(s).py) * smoothstep(40, 80, own);
    near.d = Math.min(near.d, Math.sqrt(best) - t.edge(q.s));
    if (Math.abs(q.s - s) > 36) {
      near.s = q.s;
      near.side = (wx - q.x) * -h.hz + (wz - q.z) * h.hx > 0 ? 1 : -1;
    }
    return near;
  }

  /** Height above the road at `s`. */
  height(s: number, x: number) {
    const n = this.nearest(s, x);
    if (n.d <= 0) return n.lift - 0.06;
    return n.lift + this.profile(n.s, n.d, n.side, this.p.x, this.p.z) - 0.05;
  }

  /** Height of the mesh, which runs straight between its columns. */
  mesh(s: number, x: number) {
    const side = x > 0 ? 1 : -1;
    const d = Math.abs(x) - E;
    const c = this.columns;
    let k = c.findIndex((v) => v > d) - 1;
    if (k < 0) k = d <= 0 ? 0 : c.length - 2;
    const u = (d - c[k]!) / (c[k + 1]! - c[k]!);
    return this.height(s, side * (E + c[k]!)) * (1 - u) + this.height(s, side * (E + c[k + 1]!)) * u;
  }

  /** Distance from a world point to the road's centre line. */
  clearance(x: number, z: number) {
    let best = Infinity;
    for (const q of this.pts) best = Math.min(best, (q.x - x) ** 2 + (q.z - z) ** 2);
    return Math.sqrt(best);
  }
}

interface Opts {
  shadows: boolean;
  mobile: boolean;
  rng: Rng;
}

/** Build the land and everything standing on it. Returns what must move each frame, if anything. */
export function buildLand(group: THREE.Group, land: Land, assets: Assets, aniso: number, opts: Opts) {
  if (land.track.theme === 'city') return buildCity(group, land, assets, aniso, opts);
  if (land.track.theme === 'street') return buildStreet(group, land, assets, aniso, opts);
  const alpine = land.track.theme === 'alpine';
  const tint = new THREE.Color();
  const moss = new THREE.Color(0x6f9448);
  const straw = new THREE.Color(0x93985a);
  const needles = new THREE.Color(0x5f5636);
  const snow = new THREE.Color(0.5, 0.54, 0.61);
  const rock = new THREE.Color(0.1, 0.1, 0.11);
  const colour = (s: number, x: number, h: number) => {
    if (!alpine) {
      tint.copy(moss).lerp(straw, fbm(s / 35, x / 28) * 0.8);
      // Brown needles under the trees
      const d = Math.abs(x) - E;
      return tint.lerp(needles, smoothstep(6, 22, d) * (0.3 + 0.5 * fbm(s / 14, x / 12)));
    }
    // Snow lies on gentle ground and slides off steep ground.
    const steep = Math.abs(land.height(s, x + 4) - land.height(s, x - 4)) / 8;
    const bare = smoothstep(0.75, 1.25, steep + 0.5 * (fbm(s / 22, h / 14) - 0.5)) * smoothstep(5, 14, Math.abs(x) - E);
    return tint.copy(snow).multiplyScalar(0.94 + 0.1 * fbm(s / 30, x / 20)).lerp(rock, bare);
  };
  const mat = alpine ? snowMaterial(assets, aniso, true) : pbrMaterial(assets.pbr.grass, 4.5, aniso, { vertexColors: true, envMapIntensity: 0.5 });
  const clear = land.track.real ? new RoadIndex(land.track) : null;
  for (const side of [-1, 1] as const) {
    const xs = land.columns.map((c) => side * (E + c));
    if (side < 0) xs.reverse();
    const m = new THREE.Mesh(strip(land.track, xs.map((x) => [x, 0]), { land: (s, x) => land.height(s, x), uv: 'world', step: 4, color: colour, clear }), mat);
    m.receiveShadow = true;
    group.add(m);
  }
  if (alpine) guardRail(group, land.track, -1, opts.shadows);
  plant(group, land, assets, opts, alpine);
  return alpine ? snowfall(group, opts.mobile ? 700 : 1800) : null;
}

/**
 * Snow with bare rock where the vertex colour is dark. The rock keeps its scanned texture;
 * the snow is plain, with the scan's bumps softened.
 */
export function snowMaterial(assets: Assets, aniso: number, vertexColors = false) {
  const m = pbrMaterial(assets.pbr.rock, 3.2, aniso, { vertexColors, envMapIntensity: 0.6 });
  m.normalScale.set(0.45, 0.45);
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <map_fragment>', 'vec3 rockTex = texture2D(map, vMapUv).rgb;')
      .replace(
        '#include <color_fragment>',
        `vec3 vc = ${vertexColors ? 'vColor.rgb' : 'vec3(0.47, 0.5, 0.56)'};
        float snowy = smoothstep(0.2, 0.42, vc.b);
        diffuseColor.rgb = mix(vec3(dot(rockTex, vec3(0.4))) * vec3(0.5, 0.53, 0.6), vc * (0.85 + 0.4 * rockTex.g), snowy);`,
      );
  };
  m.customProgramCacheKey = () => `snow-${vertexColors}`;
  return m;
}

/** The baked fir photos with snow lying on their branches. */
const frosted = new WeakMap<Impostor, Impostor>();
function frost(imp: Impostor): Impostor {
  let out = frosted.get(imp);
  if (out) return out;
  const views = imp.views.map((t) => {
    const img = t.image as HTMLImageElement;
    const c = document.createElement('canvas');
    const scale = Math.min(1, 512 / Math.max(img.width, img.height));
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height);
    const a = d.data;
    const w = c.width;
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (!a[i + 3]) continue;
        // Bright spots are the tops of branches, where the snow settles.
        const lum = (a[i]! * 0.3 + a[i + 1]! * 0.6 + a[i + 2]! * 0.1) / 255;
        const k = smoothstep(0.1, 0.42, lum + 0.35 * (fbm(x / 9, y / 5) - 0.5));
        a[i] = a[i]! * 0.8 + (226 - a[i]! * 0.8) * k;
        a[i + 1] = a[i + 1]! * 0.85 + (233 - a[i + 1]! * 0.85) * k;
        a[i + 2] = a[i + 2]! * 0.95 + (244 - a[i + 2]! * 0.95) * k;
      }
    g.putImageData(d, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }) as unknown as [THREE.Texture, THREE.Texture];
  out = { ...imp, views };
  frosted.set(imp, out);
  return out;
}

function plant(group: THREE.Group, land: Land, assets: Assets, opts: Opts, alpine: boolean) {
  const { track } = land;
  const { rng } = opts;
  const detail = opts.mobile ? 0.5 : 1;
  const { flora, impostors } = assets;
  const baked = (names: string[], tint: number, segs = 2, cutoff = 0.32) => names.map((n) => new Planting(impostor(alpine ? frost(impostors[n]!) : impostors[n]!, tint, segs, cutoff)));
  const firs = baked(['fir_tree_01_a_LOD0', 'fir_tree_01_b_LOD0', 'fir_tree_01_c_LOD0'], alpine ? 1 : 0.8);
  const trees = alpine ? [] : baked(['island_tree_02_LOD0'], 0.85);
  const grass = alpine ? [] : baked(['grasspatch'], 1, 1, 0.12);
  const meshes = (gltf: Parameters<typeof variant>[0], names: string[]) => names.map((n) => new Planting(variant(gltf, n)));
  const ferns = alpine ? [] : meshes(flora.fern_02, ['fern_02_a', 'fern_02_b', 'fern_02_c', 'fern_02_d']);
  const rocks = meshes(flora.namaqualand_boulder_04, ['boulder_04']);
  if (!alpine) rocks.push(...meshes(flora.rock_moss_set_01, ['rock_moss_set_01_rock01', 'rock_moss_set_01_rock03', 'rock_moss_set_01_rock05']));

  const p = { x: 0, y: 0, z: 0 };
  const v = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const sc = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  const color = new THREE.Color();
  const place = (set: Planting[], s: number, d: number, side: number, k: number, stretch: number, sink: number, tilt = 0) => {
    const x = side * (E + d);
    // Skip spots that a bend brings close to another stretch of road.
    if (d > 30 && land.nearest(s, x).d < 6) return;
    track.worldAt(s, x, p);
    const [a, b] = [land.mesh(s, x + 1), land.mesh(s, x - 1)];
    const slope = Math.abs(a - b) * 0.5;
    v.set(p.x, p.y + (a + b) / 2 - sink - slope * k * 0.6, p.z);
    q.setFromEuler(e.set(rng.range(-tilt, tilt), rng.range(0, 6.28), rng.range(-tilt, tilt)));
    m4.compose(v, q, sc.set(k, k * stretch, k));
    rng.pick(set).add(m4, color);
  };
  const side = (right: number) => (rng.next() < right ? 1 : -1);

  // Firs: a wall of them in the valley, thinning out towards the crags on the pass.
  const firCount = Math.floor((track.length / (alpine ? 0.8 : 0.33)) * detail);
  for (let i = 0; i < firCount; i++) {
    const s = rng.range(20, track.length);
    const sd = side(alpine ? 0.72 : 0.5);
    const d = alpine ? 5 + Math.pow(rng.next(), 1.3) * (sd > 0 ? 130 : 210) : 5 + Math.pow(rng.next(), 2.1) * 170;
    // Leave clearings.
    if (fbm(s / 70 + sd * 5, d / 60) < (alpine ? 0.4 : 0.22)) continue;
    if (alpine) color.setRGB(0.8, 0.88, 1).multiplyScalar(rng.range(0.75, 0.95));
    else color.setHSL(0.25, 0.15, rng.range(0.78, 1.05));
    place(firs, s, d, sd, alpine ? rng.range(0.6, 1.25) : rng.range(0.8, 1.55), rng.range(0.9, 1.25), 0.2);
  }
  const rockCount = Math.floor((track.length / (alpine ? 7 : 16)) * detail);
  for (let i = 0; i < rockCount; i++) {
    const s = rng.range(20, track.length);
    const sd = side(alpine ? 0.85 : 0.5);
    if (alpine) color.setRGB(0.5, 0.58, 0.72);
    else color.setHSL(0.2, 0.1, rng.range(0.7, 0.95));
    const k = rng.range(0.3, alpine ? 1.8 : 1.3);
    place(rocks, s, (alpine ? 4 : 2) + Math.pow(rng.next(), 1.6) * 50, sd, k, rng.range(0.6, 1), 0.1 + k * 0.3, 0.35);
  }
  if (!alpine) {
    const n = Math.floor((track.length / 5) * detail);
    for (let i = 0; i < n; i++) {
      const s = rng.range(20, track.length);
      color.setHSL(0.18, 0.25, rng.range(0.8, 1.05));
      const small = rng.next() < 0.6;
      place(trees, s, 2.5 + rng.next() * 26, side(0.5), small ? rng.range(0.4, 0.8) : rng.range(1.4, 2.1), rng.range(0.8, 1.1), 0.1);
    }
    for (let i = 0; i < n * 1.2; i++) {
      color.setHSL(0.25, 0.15, rng.range(0.8, 1));
      place(ferns, rng.range(20, track.length), 1.2 + rng.next() * 9, side(0.5), rng.range(1.1, 2.1), 1, 0.02);
    }
    for (let i = 0; i < n * 4.5; i++) {
      color.setHSL(0.17, 0.25, rng.range(0.8, 1.1));
      place(grass, rng.range(20, track.length), 0.5 + Math.pow(rng.next(), 1.4) * 16, side(0.5), rng.range(1.3, 2.1), rng.range(0.5, 0.75), 0.03);
    }
  }
  for (const set of [firs, trees, ferns, rocks, grass]) for (const pl of set) pl.build(group, opts.shadows);
}

/** Falling snow in a box that follows the camera. */
function snowfall(group: THREE.Group, count: number) {
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < pos.length; i++) pos[i] = Math.random();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uT: { value: 0 }, uCam: { value: new THREE.Vector3() }, uPx: { value: 1 } },
    vertexShader: `
      uniform float uT; uniform vec3 uCam; uniform float uPx; varying float vA;
      void main() {
        vec3 box = vec3(44.0, 24.0, 44.0);
        vec3 drift = vec3(uT * 1.4 + sin(uT * 0.8 + position.y * 40.0) * 0.6, -uT * (2.2 + position.x), uT * 0.5);
        vec3 q = mod(position * box + drift - uCam, box) - box * 0.5 + uCam;
        vec4 mv = viewMatrix * vec4(q, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = -mv.z;
        vA = smoothstep(1.0, 3.5, dist) * smoothstep(22.0, 12.0, dist);
        gl_PointSize = clamp(uPx * 0.05 / max(dist, 0.5), 1.0, 9.0);
      }`,
    fragmentShader: `
      varying float vA;
      void main() {
        float r = length(gl_PointCoord - 0.5);
        gl_FragColor = vec4(0.95, 0.97, 1.0, vA * 0.8 * smoothstep(0.5, 0.15, r));
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  group.add(pts);
  return (dt: number, camera: THREE.Camera) => {
    mat.uniforms.uT!.value += dt;
    mat.uniforms.uCam!.value.copy(camera.position);
    mat.uniforms.uPx!.value = innerHeight * devicePixelRatio;
  };
}

// ---------- Midnight City ----------

/** A dark sky with a warm glow over the rooftops and a few stars. */
export function nightSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec3 vDir;
      float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      void main() {
        vec3 d = normalize(vDir);
        float up = max(d.y, 0.0);
        vec3 col = mix(vec3(0.030, 0.034, 0.062), vec3(0.004, 0.006, 0.016), smoothstep(0.0, 0.55, up));
        col += vec3(0.16, 0.075, 0.035) * exp(-up * 9.0) * (0.7 + 0.3 * sin(atan(d.x, d.z) * 3.0));
        vec3 cell = floor(d * 260.0);
        col += vec3(0.6, 0.7, 0.9) * step(0.9985, hash(cell)) * smoothstep(0.15, 0.5, up) * hash(cell + 3.0);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(3500, 32, 16), mat);
  m.renderOrder = -1;
  return m;
}

/** What bikes and cars reflect at night: strips of lamp and shop light in a dark street. */
export function nightLights() {
  const s = new THREE.Scene();
  s.background = new THREE.Color(0.012, 0.015, 0.03);
  const strip = (c: number, k: number, w: number, h: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k) }));
    m.position.set(x, y, z);
    s.add(m);
  };
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    strip(0xffb870, 14, 1.4, 0.5, Math.cos(a) * 9, 7, Math.sin(a) * 9);
    strip([0xffa860, 0x9fc4ff, 0xffd9a0, 0xffb27a][i % 4]!, 1.6, 3, 2.4, Math.cos(a + 0.4) * 14, 1.6, Math.sin(a + 0.4) * 14);
  }
  strip(0x1c1d22, 1, 40, 0.1, 0, -1, 0);
  return s;
}

/** A facade: rows of windows, some lit. The picture is 8 windows wide and 16 floors tall. */
function facade(rng: Rng, style: number) {
  const W = 512;
  const H = 1024;
  const make = () => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    return { c, g: c.getContext('2d')! };
  };
  const wall = make();
  const glow = make();
  wall.g.fillStyle = ['#4a4640', '#3b4048', '#54483f', '#2c3138'][style]!;
  wall.g.fillRect(0, 0, W, H);
  glow.g.fillStyle = '#000';
  glow.g.fillRect(0, 0, W, H);
  const cw = W / 8;
  const ch = H / 16;
  const [mx, my] = [
    [14, 14],
    [3, 9],
    [18, 11],
    [2, 4],
  ][style] as [number, number];
  for (let y = 0; y < 16; y++) {
    const floorLit = rng.next();
    for (let x = 0; x < 8; x++) {
      const [px, py, pw, ph] = [x * cw + mx, y * ch + my, cw - mx * 2, ch - my * 2];
      wall.g.fillStyle = '#0b0e13';
      wall.g.fillRect(px, py, pw, ph);
      // Sills and mullions
      wall.g.fillStyle = 'rgba(255,255,255,0.12)';
      wall.g.fillRect(px, py + ph, pw, 3);
      const lit = rng.next() < (style % 2 ? (floorLit < 0.35 ? 0.75 : 0.12) : 0.32);
      if (lit) {
        const warm = style % 2 ? ['#dfe9ff', '#cfe0ff', '#fff0d2'] : ['#ffcf8a', '#ffb866', '#ffe2b4', '#d8e6ff'];
        const grad = glow.g.createLinearGradient(0, py, 0, py + ph);
        grad.addColorStop(0, warm[Math.floor(rng.next() * warm.length)]!);
        grad.addColorStop(1, 'rgba(70,45,20,1)');
        glow.g.globalAlpha = rng.range(0.35, 1);
        glow.g.fillStyle = grad;
        glow.g.fillRect(px, py, pw, ph);
        glow.g.globalAlpha = 1;
        // Curtains and furniture break up the light.
        glow.g.fillStyle = 'rgba(0,0,0,0.55)';
        if (rng.next() < 0.5) glow.g.fillRect(px, py, pw * rng.range(0.15, 0.4), ph);
        if (rng.next() < 0.6) glow.g.fillRect(px + pw * rng.range(0.3, 0.7), py + ph * 0.6, pw * 0.25, ph * 0.4);
      }
      wall.g.fillStyle = glow.g.fillStyle = '#101216';
      wall.g.fillRect(px + pw / 2 - 1.5, py, 3, ph);
      glow.g.fillRect(px + pw / 2 - 1.5, py, 3, ph);
    }
  }
  return [wall.c, glow.c].map((c) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }) as unknown as [THREE.Texture, THREE.Texture];
}

/** Street level: lit shop windows, doors and awnings, 8 bays wide. */
function shopfronts(rng: Rng) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0c0d10';
  g.fillRect(0, 0, 1024, 128);
  for (let i = 0; i < 8; i++) {
    const x = i * 128;
    const hue = [34, 30, 210, 38, 28, 42, 200, 32][i]!;
    if (rng.next() < 0.9) {
      const grad = g.createLinearGradient(0, 40, 0, 124);
      grad.addColorStop(0, `hsl(${hue} 48% ${rng.range(50, 74)}%)`);
      grad.addColorStop(1, `hsl(${hue} 45% 16%)`);
      g.fillStyle = grad;
      g.fillRect(x + 8, 40, 112, 82);
      g.fillStyle = 'rgba(8,8,10,0.75)';
      for (let k = 0; k < 5; k++) g.fillRect(x + 12 + rng.next() * 96, 122 - rng.range(12, 46), rng.range(5, 16), 46);
      g.fillStyle = '#0c0d10';
      g.fillRect(x + 62, 40, 4, 82);
      // Lit fascia
      g.fillStyle = ['#e8e2d4', '#d8232a', '#e8e2d4', '#2f7fd0', '#f0b24a', '#e8e2d4', '#1f9a78', '#d8232a'][i]!;
      g.fillRect(x + 14, 14, rng.range(36, 70), 9);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Collects walls and roofs for one material, with windows at a constant size. */
class Walls {
  private pos: number[] = [];
  private nor: number[] = [];
  private uv: number[] = [];
  private idx: number[] = [];

  /** A block standing on `y`, turned by `yaw`. UVs run in units of `uw` by `uh` metres. */
  block(cx: number, y: number, cz: number, yaw: number, w: number, h: number, d: number, uw: number, uh: number, shift: number, roof: boolean) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const at = (x: number, z: number): [number, number] => [cx + x * c + z * s, cz - x * s + z * c];
    const corners = [at(-w / 2, d / 2), at(w / 2, d / 2), at(w / 2, -d / 2), at(-w / 2, -d / 2)];
    let u = shift;
    for (let i = 0; i < 4; i++) {
      const a = corners[i]!;
      const b = corners[(i + 1) % 4]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
      const k = this.pos.length / 3;
      this.pos.push(a[0], y, a[1], b[0], y, b[1], b[0], y + h, b[1], a[0], y + h, a[1]);
      for (let j = 0; j < 4; j++) this.nor.push(-n[0]!, 0, -n[1]!);
      const u1 = u + Math.max(1, Math.round((len / uw) * 8)) / 8;
      const v1 = h / uh;
      this.uv.push(u, 0, u1, 0, u1, v1, u, v1);
      this.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
      u = u1;
    }
    if (roof) {
      const k = this.pos.length / 3;
      for (const q of corners) {
        this.pos.push(q[0], y + h, q[1]);
        this.nor.push(0, 1, 0);
        this.uv.push(shift, 0.001);
      }
      this.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
  }

  build(mat: THREE.Material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    return new THREE.Mesh(g, mat);
  }
}

/** Street lamps on alternate sides: pole, arm and head. */
export function streetLamps(group: THREE.Group, track: Track, lit: boolean) {
  const p = { x: 0, y: 0, z: 0 };
  const n = Math.floor(track.length / LAMP_GAP) * 2;
  const pole = new THREE.CylinderGeometry(0.07, 0.11, 8, 8).translate(0, 4, 0);
  const arm = new THREE.CylinderGeometry(0.045, 0.06, 3.4, 6).rotateZ(Math.PI / 2 - 0.12).translate(1.6, 8.1, 0);
  const head = new THREE.CapsuleGeometry(0.13, 0.6, 4, 8).rotateZ(Math.PI / 2).scale(1, 0.45, 1.2).translate(3.4, 8.25, 0);
  const steel = new THREE.MeshStandardMaterial({ color: 0x2a2d33, metalness: 0.7, roughness: 0.45 });
  const lampMat = new THREE.MeshStandardMaterial({ color: lit ? 0x222222 : 0xc9ccd0, emissive: 0xffc27a, emissiveIntensity: lit ? 6 : 0 });
  const sets = [
    [pole, steel],
    [arm, steel],
    [head, lampMat],
  ] as const;
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  const mats: THREE.Matrix4[] = [];
  for (let i = 0; i < n; i++) {
    // Matches the pools of light in the road's shader.
    const right = i % 2 === 0;
    const s = (i >> 1) * LAMP_GAP + (right ? 0 : LAMP_GAP / 2);
    if (s >= track.length) continue;
    const x = (right ? 1 : -1) * (E - 0.6);
    track.roadside(s, x, p);
    // The arm reaches over the road.
    q.setFromAxisAngle(up, track.headingAt(s) + (right ? 0 : Math.PI));
    mats.push(new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z), q, one));
  }
  for (const [geo, mat] of sets) {
    const im = new THREE.InstancedMesh(geo, mat, mats.length);
    mats.forEach((m, i) => im.setMatrixAt(i, m));
    im.computeBoundingSphere();
    group.add(im);
  }
}

function buildCity(group: THREE.Group, land: Land, assets: Assets, aniso: number, opts: Opts) {
  const { track } = land;
  const { rng } = opts;
  // Pavement and open ground
  const paving = pbrMaterial(assets.pbr.asphalt, 4, aniso, { color: 0x9a9ca6, envMapIntensity: 0.4 });
  for (const side of [-1, 1] as const) {
    const xs = land.columns.map((c) => side * (E + c));
    if (side < 0) xs.reverse();
    const m = new THREE.Mesh(strip(track, xs.map((x) => [x, 0]), { land: (s, x) => land.height(s, x), uv: 'world', step: 6, clear: track.real ? new RoadIndex(track) : null }), paving);
    m.receiveShadow = true;
    group.add(m);
  }

  // Buildings: a street wall of shops and flats, then towers behind.
  const walls = [0, 1, 2, 3].map(() => new Walls());
  const shops = new Walls();
  const taken: { x: number; z: number; r: number }[] = [];
  const beacons: THREE.Vector3[] = [];
  const p = { x: 0, y: 0, z: 0 };
  const raise = (s: number, x: number, w: number, d: number, h: number, street: boolean) => {
    track.worldAt(s, x, p);
    const r = Math.hypot(w, d) / 2;
    const need = Math.max(E + 3 + d / 2, street ? Math.abs(x) - 1.5 : E + 4 + r);
    if (land.clearance(p.x, p.z) < need) return;
    for (const t of taken) if ((t.x - p.x) ** 2 + (t.z - p.z) ** 2 < ((t.r + r) * (street ? 0.66 : 0.8)) ** 2) return;
    taken.push({ x: p.x, z: p.z, r });
    const yaw = track.headingAt(s) + Math.PI / 2;
    const y = p.y - 6; // foundations, for the hills
    const style = h > 60 ? (rng.next() < 0.5 ? 1 : 3) : Math.floor(rng.next() * 4);
    const wall = walls[style]!;
    const shift = Math.floor(rng.next() * 8) / 8;
    const base = street ? 4.6 : 0;
    if (street) shops.block(p.x, p.y + 0.1, p.z, yaw, w + 0.3, base, d + 0.3, 40, base, shift, false);
    const floors = (n: number) => Math.max(1, Math.round(n / 3.4)) * 3.4;
    let top = floors(h);
    if (top > 45) {
      // Taller buildings step back towards the top.
      const cut = floors(top * rng.range(0.45, 0.7));
      wall.block(p.x, y, p.z, yaw, w, cut + 6, d, 28, 54.4, shift, true);
      wall.block(p.x, p.y + cut, p.z, yaw, w * 0.74, top - cut, d * 0.74, 28, 54.4, shift, true);
      wall.block(p.x, p.y + top, p.z, yaw, w * 0.3, 5, d * 0.3, 400, 800, shift, true);
      top += 5;
      if (top > 80) beacons.push(new THREE.Vector3(p.x, p.y + top + 0.6, p.z));
    } else {
      wall.block(p.x, y, p.z, yaw, w, top + 6, d, 28, 54.4, shift, true);
      wall.block(p.x, p.y + top, p.z, yaw, w * 0.35, 2.6, d * 0.4, 400, 800, shift, true);
    }
  };
  for (const side of [-1, 1])
    for (let s = 8; s < track.length; ) {
      const w = rng.range(16, 34);
      const d = rng.range(14, 24);
      if (rng.next() < 0.92) raise(s + w / 2, side * (E + 6 + d / 2), w, d, rng.range(12, 48) * (rng.next() < 0.2 ? 1.7 : 1), true);
      s += w + (rng.next() < 0.15 ? 14 : 0.6);
    }
  const towers = Math.floor((track.length / 13) * (opts.mobile ? 0.6 : 1));
  for (let i = 0; i < towers; i++) {
    const s = rng.range(0, track.length);
    const x = (rng.next() < 0.5 ? -1 : 1) * rng.range(E + 48, 380);
    raise(s, x, rng.range(24, 42), rng.range(24, 42), 35 + Math.pow(rng.next(), 2) * 150, false);
  }
  walls.forEach((w, i) => {
    const [map, glow] = facade(rng, i);
    group.add(w.build(new THREE.MeshStandardMaterial({ map, emissiveMap: glow, emissive: 0xffffff, emissiveIntensity: 0.95, roughness: i === 3 ? 0.35 : 0.8, metalness: i === 3 ? 0.3 : 0, envMapIntensity: 0.5 })));
  });
  const shopTex = shopfronts(rng);
  group.add(shops.build(new THREE.MeshStandardMaterial({ map: shopTex, emissiveMap: shopTex, emissive: 0xffffff, emissiveIntensity: 0.95, roughness: 0.5 })));

  streetLamps(group, track, true);
  // Red aircraft-warning lamps on the tallest roofs
  if (beacons.length) {
    const im = new THREE.InstancedMesh(new THREE.SphereGeometry(0.7, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.25, 0.15) }), beacons.length);
    beacons.forEach((b, i) => im.setMatrixAt(i, new THREE.Matrix4().makeTranslation(b)));
    im.computeBoundingSphere();
    group.add(im);
  }
  // Concrete barriers along both sides
  const concrete = new THREE.MeshStandardMaterial({ color: 0x8b8c90, roughness: 0.9 });
  for (const side of [-1, 1]) {
    const prof: [number, number][] = [
      [side * (E + 0.05), 0],
      [side * (E + 0.18), 0.3],
      [side * (E + 0.28), 0.85],
      [side * (E + 0.46), 0.85],
      [side * (E + 0.6), 0],
    ];
    if (side < 0) prof.reverse();
    const m = new THREE.Mesh(strip(track, prof), concrete);
    m.receiveShadow = true;
    group.add(m);
  }
  return null;
}
