// Turn a Sketchfab bike into a RaceX bike: bake every part into one of three groups
// (body, front wheel, rear wheel), scale to metres facing +z with the tyres on y=0,
// drop brand logos, merge by material, simplify, shrink textures, and write
// glTF JSON + base64 buffer + images (the artifact host refuses .glb/.bin).
// Usage: node process.mjs <name> <out-root>
import { NodeIO } from '/tmp/gt/node_modules/@gltf-transform/core/dist/index.js';
import { ALL_EXTENSIONS } from '/tmp/gt/node_modules/@gltf-transform/extensions/dist/index.js';
import { quantize, weld, simplify, dedup, prune, flatten, join, uninstance, clearNodeTransform, transformMesh, getBounds, textureCompress } from '/tmp/gt/node_modules/@gltf-transform/functions/dist/index.js';
import { MeshoptSimplifier } from '/tmp/gt/node_modules/meshoptimizer/index.js';
import { createRequire } from 'node:module';
const sharp = createRequire('/tmp/gt/')('sharp');
import fs from 'node:fs';
import path from 'node:path';

const CONFIG = {
  triple: {
    src: '/tmp/bikes/triple/scene.gltf',
    front: /^(front (tire|rim|rotor|axle|spacer)|fromt rotor|front +abs (sensor )?ring|front abs ring)/i,
    rear: /^(rear (tire|wheel geometry|wheel spacer|rotor|axle assembly|sprocket|abs (sensor )?ring)|sprocket (nuts|studs))/i,
    tyreF: /^front tire surface/i,
    tyreR: /^rear tire surface/i,
    drop: /license plate|plate bracket/i,
    dropMat: /^$/,
    paint: /^Paint$/,
    exhaust: /exhaust barrel|exhaust ring|exhaust mesh/i,
    ratio: 0.09,
  },
  bmw: {
    src: '/tmp/bikes/bmw/scene.gltf',
    front: /wheel_lf/i,
    rear: /wheel_lr/i,
    tyreF: /wheel_lf/i,
    tyreR: /wheel_lr/i,
    drop: /^$/,
    dropMat: /decal_logo|vehicle_badges|x3_b03/i,
    paint: /smallspecmap_PRIMARY$|^plastic\.003$/,
    exhaust: /bmw_m1krr_exhaust/,
    blank: [/livery_PRIMARY/, [0.02, 0.02, 0.022, 1]],
    ratio: 0.16,
  },
  ducati: {
    src: '/tmp/bikes/ducati/scene.gltf',
    front: /SM_Tire_F|SM_Disk_F/,
    rear: /SM_Tire_R|SM_Disk_R/,
    tyreF: /SM_Tire_F/,
    tyreR: /SM_Tire_R/,
    drop: /^$/,
    dropMat: /^$/,
    paint: /Carpaint_Red/,
    exhaust: /SM_Exhaust/,
    blank: [/Tire_Brake/, [0.42, 0.42, 0.44, 1]],
    ratio: 0.5,
  },
};
const WHEELBASE = 1.42; // metres, axle to axle

const [name, outRoot] = process.argv.slice(2);
const cfg = CONFIG[name];
const out = path.join(outRoot, name);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'sharp': sharp });
const doc = await io.read(cfg.src);
const root = doc.getRoot();
for (const ext of root.listExtensionsUsed()) if (/specular|ior|transmission|volume|emissive_strength/i.test(ext.extensionName)) ext.dispose();

// Classify each mesh node by its own and its ancestors' names.
const chainName = (n) => {
  const parts = [];
  for (let p = n; p; p = p.getParentNode()) parts.push(p.getName());
  return parts;
};
// Bake skinned meshes (posed by a skeleton) into plain world-space geometry.
const mul = (a, b) => {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
{
  const scene0 = root.listScenes()[0];
  for (const n of root.listNodes()) {
    const skin = n.getSkin?.();
    if (!skin || !n.getMesh()) continue;
    const joints = skin.listJoints();
    const ibmA = skin.getInverseBindMatrices();
    const jm = joints.map((j, i) => mul(j.getWorldMatrix(), ibmA ? ibmA.getElement(i, []) : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
    const mesh = n.getMesh().clone();
    n.setMesh(mesh);
    for (const prim of mesh.listPrimitives()) {
      const J = prim.getAttribute('JOINTS_0'), W = prim.getAttribute('WEIGHTS_0');
      if (!J || !W) continue;
      for (const sem of ['POSITION', 'NORMAL']) {
        const src = prim.getAttribute(sem);
        if (!src) continue;
        const dst = src.clone();
        const v = [], j = [], w = [];
        for (let i = 0; i < src.getCount(); i++) {
          src.getElement(i, v); J.getElement(i, j); W.getElement(i, w);
          const o = [0, 0, 0];
          for (let k = 0; k < 4; k++) {
            if (!w[k]) continue;
            const m = jm[j[k]];
            const t = sem === 'POSITION' ? 1 : 0;
            for (let r = 0; r < 3; r++) o[r] += w[k] * (m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * t);
          }
          if (sem === 'NORMAL') { const l = Math.hypot(...o) || 1; o[0] /= l; o[1] /= l; o[2] /= l; }
          dst.setElement(i, o);
        }
        prim.setAttribute(sem, dst);
      }
      prim.setAttribute('JOINTS_0', null).setAttribute('WEIGHTS_0', null);
    }
    n.setSkin(null);
    // Its geometry is now in world space: give it a world transform of identity, keeping its name chain for sorting.
    n.setExtras({ chain: chainName(n) });
    for (const p of n.listParents()) if (p !== root && p.removeChild) p.removeChild(n);
    n.setMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    scene0.addChild(n);
  }
  for (const s of root.listSkins()) s.dispose();
}
const cat = new Map();
const tyre = { F: [], R: [] };
const exhaustNodes = [];
const exhaustByName = new Set();
await doc.transform(uninstance());
for (const n of root.listNodes()) {
  if (!n.getMesh()) continue;
  const names = n.getExtras()?.chain ?? chainName(n);
  const test = (re) => names.some((s) => re.test(s));
  if (test(cfg.drop)) { n.dispose(); continue; }
  cat.set(n, test(cfg.front) ? 'wheelF' : test(cfg.rear) ? 'wheelR' : 'body');
  if (test(cfg.exhaust)) exhaustByName.add(n);
  if (test(cfg.exhaust) || n.getMesh().listPrimitives().some((p) => cfg.exhaust.test(p.getMaterial()?.getName() ?? ''))) exhaustNodes.push(n);
  if (test(cfg.tyreF)) tyre.F.push(n);
  if (test(cfg.tyreR)) tyre.R.push(n);
}
for (const p of root.listMeshes().flatMap((m) => m.listPrimitives())) if (cfg.dropMat.test(p.getMaterial()?.getName() ?? '')) p.dispose();
await doc.transform(flatten());
// Make every mesh its own, then bake node transforms into the vertices.
const seen = new Set();
for (const n of root.listNodes()) {
  const m = n.getMesh();
  if (!m) continue;
  if (seen.has(m)) n.setMesh(m.clone());
  seen.add(n.getMesh());
}
for (const n of root.listNodes()) if (n.getMesh()) clearNodeTransform(n);

// Axles from the tyre bounds; scale, turn to face +z, and stand on y=0.
const boundsOf = (nodes) => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const n of nodes) for (const p of n.getMesh().listPrimitives()) {
    const a = p.getAttribute('POSITION');
    const lo = a.getMin([]), hi = a.getMax([]);
    for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], lo[i]); max[i] = Math.max(max[i], hi[i]); }
  }
  return { min, max, c: min.map((v, i) => (v + max[i]) / 2) };
};
const bf = boundsOf(tyre.F), br = boundsOf(tyre.R);
const d = [bf.c[0] - br.c[0], bf.c[2] - br.c[2]];
const s = WHEELBASE / Math.hypot(d[0], d[1]);
const yaw = Math.atan2(d[0], d[1]); // rotate so front points +z
const c = Math.cos(-yaw), sn = Math.sin(-yaw);
const mid = [(bf.c[0] + br.c[0]) / 2, Math.min(bf.min[1], br.min[1]), (bf.c[2] + br.c[2]) / 2];
// M = S * Ry(-yaw) * T(-mid), column-major
const M = [
  s * c, 0, -s * sn, 0,
  0, s, 0, 0,
  s * sn, 0, s * c, 0,
  0, 0, 0, 1,
];
const tx = -mid[0], ty = -mid[1], tz = -mid[2];
M[12] = M[0] * tx + M[4] * ty + M[8] * tz;
M[13] = M[1] * tx + M[5] * ty + M[9] * tz;
M[14] = M[2] * tx + M[6] * ty + M[10] * tz;
const scene = root.listScenes()[0];
const groups = {};
for (const g of ['body', 'wheelF', 'wheelR']) { groups[g] = doc.createNode(g); scene.addChild(groups[g]); }
for (const [n, g] of cat) {
  if (n.isDisposed?.() || !n.getMesh()) continue;
  transformMesh(n.getMesh(), M);
  // Bolts, washers and clips under a couple of centimetres never show at game distance.
  const bb = boundsOf([n]);
  if (Math.hypot(...bb.max.map((v, i) => v - bb.min[i])) < Number(process.env.TINY ?? 0.025)) { n.getMesh().dispose(); n.dispose(); continue; }
  for (const p of n.listParents()) if (p !== root && p.removeChild) p.removeChild(n);
  groups[g].addChild(n);
}
for (const n of scene.listChildren()) if (!Object.values(groups).includes(n)) n.dispose();
// True axle of each wheel: the tyre's centre and the normal of its plane (the direction
// its vertices spread least), so the wheel spins without wobbling.
const axleOf = (nodes) => {
  const pts = [];
  for (const n of nodes) {
    if (!n.getMesh()) continue;
    for (const p of n.getMesh().listPrimitives()) {
      const a = p.getAttribute('POSITION'), v = [];
      for (let i = 0; i < a.getCount(); i++) pts.push(a.getElement(i, v).slice());
    }
  }
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const q of pts) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], q[i]); hi[i] = Math.max(hi[i], q[i]); }
  const c = lo.map((v, i) => (v + hi[i]) / 2);
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const q of pts) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += (q[i] - c[i]) * (q[j] - c[j]);
  const tr = C[0][0] + C[1][1] + C[2][2];
  // Power iteration on (tr*I - C) finds C's smallest-eigenvalue direction.
  let v = [1, 0, 0];
  for (let k = 0; k < 60; k++) {
    const w = [0, 1, 2].map((i) => tr * v[i] - (C[i][0] * v[0] + C[i][1] * v[1] + C[i][2] * v[2]));
    const l = Math.hypot(...w);
    v = w.map((x) => x / l);
  }
  if (v[0] < 0) v = v.map((x) => -x);
  return { centre: c, axis: v, radius: (hi[1] - lo[1]) / 2 };
};
const axleF = axleOf(tyre.F), axleR = axleOf(tyre.R);
// Exhaust outlet: the rear end of the exhaust parts' bounds, for the nitro flame.
// Take the rearmost few centimetres of the exhaust and use their centre and spread.
const exPts = [];
for (const n of exhaustNodes) if (n.getMesh()) for (const p of n.getMesh().listPrimitives()) {
  if (!exhaustByName.has(n) && !cfg.exhaust.test(p.getMaterial()?.getName() ?? '')) continue;
  const a = p.getAttribute('POSITION'), v = [];
  for (let i = 0; i < a.getCount(); i++) exPts.push(a.getElement(i, v).slice());
}
const zMin = Math.min(...exPts.map((q) => q[2]));
const tail = exPts.filter((q) => q[2] < zMin + 0.04);
const tlo = [0, 1, 2].map((i) => Math.min(...tail.map((q) => q[i]))), thi = [0, 1, 2].map((i) => Math.max(...tail.map((q) => q[i])));
const exhaust = { at: [0, 1, 2].map((i) => (tlo[i] + thi[i]) / 2).map((v, i) => (i === 2 ? zMin : v)), size: Math.max(0.05, Math.min(thi[0] - tlo[0], thi[1] - tlo[1])) };
console.log('exhaust', JSON.stringify(exhaust));
console.log('axles', JSON.stringify(axleF), JSON.stringify(axleR));
const R = ((bf.max[1] - bf.min[1]) / 2) * s;
const wheelR = ((br.max[1] - br.min[1]) / 2) * s;

// Paint materials get a marker the game reads to recolour them.
for (const m of root.listMaterials()) {
  if (cfg.paint.test(m.getName())) {
    m.setExtras({ paint: true });
    m.setBaseColorTexture(null);
  }
  if (cfg.blank && cfg.blank[0].test(m.getName())) {
    // Brand marks live in this texture: drop it for a plain finish.
    m.setBaseColorTexture(null);
    m.setBaseColorFactor(cfg.blank[1]);
  }
  if (m.getAlphaMode() === 'BLEND' && /glass|lens|visor|screen/i.test(m.getName())) m.setDoubleSided(false);
}
await MeshoptSimplifier.ready;
await doc.transform(
  join({ keepNamed: false }),
  weld(),
  simplify({ simplifier: MeshoptSimplifier, ratio: cfg.ratio, error: Number(process.env.ERR ?? 0.004) }),
  dedup(),
  quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }),
  prune(),
  textureCompress({ encoder: sharp, targetFormat: 'jpeg', resize: [512, 512], quality: 82, pattern: /baseColor|emissive|occlusion|metallic/i, formats: /png|jpeg/ }),
  textureCompress({ encoder: sharp, targetFormat: 'png', resize: [512, 512], pattern: /normal/i }),
);
// Textures with real alpha must stay PNG; textureCompress keeps them when their material blends? Check below.
let tris = 0;
for (const m of root.listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
// Name images by index so files are short and safe.
root.listTextures().forEach((t, i) => t.setURI(`${name}-${i}.${t.getMimeType() === 'image/png' ? 'png' : 'jpg'}`));
const { json, resources } = await io.writeJSON(doc, { format: 'gltf', basename: name });
for (const [k, v] of Object.entries(resources)) {
  if (k.endsWith('.bin')) fs.writeFileSync(path.join(out, `${name}-buffer.txt`), Buffer.from(v).toString('base64'));
  else fs.writeFileSync(path.join(out, k), v);
}
delete json.buffers[0].uri;
json.extras = { wheelRadius: R, wheelRadiusRear: wheelR, wheelbase: WHEELBASE, axleF, axleR, exhaust };
fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(json));
const b = getBounds(scene);
const kb = fs.readdirSync(out).reduce((a, f) => a + fs.statSync(path.join(out, f)).size, 0) / 1024;
console.log(name, 'tris', Math.round(tris), 'meshes', root.listMeshes().length, 'mats', root.listMaterials().length, 'R', R.toFixed(3), wheelR.toFixed(3), 'bounds', b.min.map((v) => v.toFixed(2)).join(','), '/', b.max.map((v) => v.toFixed(2)).join(','), 'size', Math.round(kb), 'KB');
