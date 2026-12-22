// Convert the "Rider" model (PropShop, Sketchfab, CC-BY-4.0) for RaceX.
// Usage: node process.mjs <unpacked model folder> <soldier folder: rider.json + rider-buffer.txt> <out folder>
// Rebuilds the skeleton in its bind pose (metres, Y up, facing +z), drops hidden parts and unused bones,
// and retargets the idle and run clips of the three.js "Soldier" (Mixamo) onto it.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const THREE = createRequire('/home/user/racex/package.json')('three');
const [src, soldierDir, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });

const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const TYPES = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
function reader(g, bin) {
  return (i) => {
    const a = g.accessors[i], v = g.bufferViews[a.bufferView], T = TYPES[a.componentType], n = SIZE[a.type];
    const stride = v.byteStride ?? T.BYTES_PER_ELEMENT * n, base = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const res = new T(a.count * n);
    for (let k = 0; k < a.count; k++) res.set(new T(bin.buffer.slice(bin.byteOffset + base + k * stride, bin.byteOffset + base + k * stride + n * T.BYTES_PER_ELEMENT)), k * n);
    if (!a.normalized || T === Float32Array) return res;
    const max = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType];
    return Float32Array.from(res, (x) => Math.max(-1, x / max));
  };
}
const clean = (n) => n.replace(/_\d+$/, '');
const g = JSON.parse(readFileSync(`${src}/scene.gltf`, 'utf8'));
const read = reader(g, readFileSync(`${src}/scene.bin`));

// --- Skeleton in bind pose ---
const skin = g.skins[0], ibm = read(skin.inverseBindMatrices);
const parent = {}; g.nodes.forEach((n, i) => (n.children ?? []).forEach((c) => (parent[c] = i)));
const keep = (name) => /mixamorig:/.test(name) && !/_end$|_End$|Hand\w+4$/i.test(clean(name));
const joints = []; // { name, parent index, world quaternion, world position }
const map = []; // skin joint → kept joint
const byNode = new Map();
skin.joints.forEach((node, j) => {
  const world = new THREE.Matrix4().fromArray(ibm, j * 16).invert();
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  world.decompose(p, q, s);
  if (keep(g.nodes[node].name)) { byNode.set(node, joints.length); joints.push({ node, name: clean(g.nodes[node].name).replace('mixamorig:', 'mixamorig'), p, q: q.normalize(), scale: s }); }
});
skin.joints.forEach((node, j) => { let n = node; while (n !== undefined && !byNode.has(n)) n = parent[n]; map[j] = byNode.get(n) ?? 0; });
for (const j of joints) { let n = parent[j.node]; while (n !== undefined && !byNode.has(n)) n = parent[n]; j.parent = n === undefined ? -1 : byNode.get(n); }
console.log('joints', joints.length, 'hips', joints[0].p.toArray().map((x) => +x.toFixed(3)), 'bind scale', joints[0].scale.toArray());

// --- Output writer ---
const chunks = [], views = [], accs = []; let offset = 0;
function add(arr, type, componentType, opts = {}) {
  const buf = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
  views.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, ...(opts.target ? { target: opts.target } : {}) });
  chunks.push(buf); offset += buf.length; const pad = (4 - (offset % 4)) % 4; chunks.push(Buffer.alloc(pad)); offset += pad;
  accs.push({ bufferView: views.length - 1, componentType, count: arr.length / SIZE[type], type, ...(opts.normalized ? { normalized: true } : {}), ...(opts.minmax ?? {}) });
  return accs.length - 1;
}
const minmax = (a, n) => { const min = Array(n).fill(Infinity), max = Array(n).fill(-Infinity); a.forEach((x, i) => { min[i % n] = Math.min(min[i % n], x); max[i % n] = Math.max(max[i % n], x); }); return { min, max }; };

// --- Meshes: suit, helmet, boots (the face, eyes and teeth sit behind the visor) ---
const PARTS = { 'Wolf3D_Outfit_Top.002': 'suit', 'Wolf3D_Headwear.002': 'helmet', 'Material.001': 'boots', ...(process.env.FACE ? { 'Wolf3D_Skin.002': 'skin' } : {}) };
const meshes = [], materials = [], meshNodes = [];
for (const m of g.meshes) for (const p of m.primitives) {
  const part = PARTS[g.materials[p.material].name]; if (!part) continue;
  const pos = read(p.attributes.POSITION), nor = read(p.attributes.NORMAL), uv = read(p.attributes.TEXCOORD_0), jn = read(p.attributes.JOINTS_0), wt = read(p.attributes.WEIGHTS_0), all = read(p.indices);
  // A stray loose triangle floats in front of the visor.
  const stray = part === 'helmet' ? 1294 : -1, idx = all.filter((_, i) => Math.floor(i / 3) !== stray);
  const count = pos.length / 3, nq = new Int8Array(count * 4), jq = new Uint8Array(count * 4), wq = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) nq[i * 4 + k] = Math.round(nor[i * 3 + k] * 127);
    const sum = wt[i * 4] + wt[i * 4 + 1] + wt[i * 4 + 2] + wt[i * 4 + 3] || 1; let left = 255, big = 0;
    for (let k = 0; k < 4; k++) { const w = Math.round((wt[i * 4 + k] / sum) * 255); wq[i * 4 + k] = w; left -= w; if (w > wq[i * 4 + big]) big = k; jq[i * 4 + k] = w ? map[jn[i * 4 + k]] : 0; }
    wq[i * 4 + big] += left;
  }
  // Normals are stored as vec4 for alignment, read as vec3 through the stride.
  const nAcc = add(nq, 'VEC4', 5120, { normalized: true, target: 34962 }); accs[nAcc].type = 'VEC3'; accs[nAcc].count = count; views[views.length - 1].byteStride = 4;
  meshes.push({ name: part, primitives: [{ attributes: { POSITION: add(pos, 'VEC3', 5126, { target: 34962, minmax: minmax(pos, 3) }), NORMAL: nAcc, TEXCOORD_0: add(uv, 'VEC2', 5126, { target: 34962 }), JOINTS_0: add(jq, 'VEC4', 5121, { target: 34962 }), WEIGHTS_0: add(wq, 'VEC4', 5121, { target: 34962, normalized: true }) }, indices: add(Uint16Array.from(idx), 'SCALAR', 5123, { target: 34963 }), material: materials.length }] });
  const tex = ['suit', 'helmet', 'boots'].indexOf(part);
  materials.push({ name: part, doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: Math.max(0, tex) }, metallicFactor: 0, roughnessFactor: 0.8 } });
  console.log(part, count, 'verts', idx.length / 3, 'tris', 'uv', JSON.stringify(minmax(uv, 2)));
}
const inv = new Float32Array(joints.length * 16);
const nodes = joints.map((j, i) => {
  new THREE.Matrix4().compose(j.p, j.q, new THREE.Vector3(1, 1, 1)).invert().toArray(inv, i * 16);
  const par = joints[j.parent];
  const pi = par ? par.q.clone().invert() : new THREE.Quaternion();
  const t = par ? j.p.clone().sub(par.p).applyQuaternion(pi) : j.p, r = pi.clone().multiply(j.q);
  const children = joints.map((c, k) => (c.parent === i ? k : -1)).filter((k) => k >= 0);
  return { name: j.name, translation: t.toArray(), rotation: r.toArray(), ...(children.length ? { children } : {}) };
});
const J = joints.length;
meshes.forEach((m, i) => nodes.push({ name: m.name, mesh: i, skin: 0 }));
nodes.push({ name: 'Rider', children: [0, ...meshes.map((_, i) => J + i)] });
const ibmAcc = add(inv, 'MAT4', 5126);

// --- Retarget Soldier clips: carry each bone's turn away from its bind pose, in world space ---
const sg = JSON.parse(readFileSync(`${soldierDir}/rider.json`, 'utf8'));
const sread = reader(sg, Buffer.from(readFileSync(`${soldierDir}/rider-buffer.txt`, 'utf8').trim(), 'base64'));
const objs = sg.nodes.map((n) => { const o = new THREE.Object3D(); o.name = n.name; if (n.matrix) { o.matrix.fromArray(n.matrix); o.matrix.decompose(o.position, o.quaternion, o.scale); } else { if (n.translation) o.position.fromArray(n.translation); if (n.rotation) o.quaternion.fromArray(n.rotation); if (n.scale) o.scale.fromArray(n.scale); } return o; });
sg.nodes.forEach((n, i) => (n.children ?? []).forEach((c) => objs[i].add(objs[c])));
const top = new THREE.Object3D(); objs.filter((o) => !o.parent).forEach((o) => top.add(o));
top.rotation.y = Math.PI; // the Soldier faces -z
const soldier = {}; sg.nodes.forEach((n, i) => { if (sg.skins[0].joints.includes(i)) soldier[n.name.replace(/mixamorig:?/, '')] = objs[i]; });
const sibm = sread(sg.skins[0].inverseBindMatrices);
const meshNode = objs[sg.nodes.findIndex((n) => n.skin === 0)];
top.updateMatrixWorld(true);
const bind = {};
sg.skins[0].joints.forEach((n, k) => { const m = new THREE.Matrix4().fromArray(sibm, k * 16).invert(); const q = new THREE.Quaternion(); m.premultiply(meshNode.matrixWorld).decompose(new THREE.Vector3(), q, new THREE.Vector3()); const p = new THREE.Vector3().setFromMatrixPosition(m); bind[sg.nodes[n].name.replace(/mixamorig:?/, '')] = { q, p }; });
// Bind poses differ a little (arm and leg angle); line up each limb direction first.
const dirChild = { LeftArm: 'LeftForeArm', LeftForeArm: 'LeftHand', RightArm: 'RightForeArm', RightForeArm: 'RightHand', LeftUpLeg: 'LeftLeg', LeftLeg: 'LeftFoot', RightUpLeg: 'RightLeg', RightLeg: 'RightFoot', LeftFoot: 'LeftToeBase', RightFoot: 'RightToeBase' };
const J2 = Object.fromEntries(joints.map((j) => [j.name.replace('mixamorig', ''), j]));
const align = {};
for (const [a, b] of Object.entries(dirChild)) {
  const s = bind[b].p.clone().sub(bind[a].p).normalize(), t = J2[b].p.clone().sub(J2[a].p).normalize();
  align[a] = new THREE.Quaternion().setFromUnitVectors(t, s);
  console.log(a, 'bind angle', THREE.MathUtils.radToDeg(s.angleTo(t)).toFixed(1));
}
align.LeftHand = align.LeftForeArm; align.RightHand = align.RightForeArm;
const hipRatio = J2.Hips.p.y / bind.Hips.p.y;
const animations = [];
for (const name of ['Idle', 'Run']) {
  const an = sg.animations.find((a) => a.name === name);
  const interp = an.channels.map((c) => { const s = an.samplers[c.sampler], times = sread(s.input), vals = sread(s.output); const prop = { translation: 'position', rotation: 'quaternion', scale: 'scale' }[c.target.path]; const n = prop === 'quaternion' ? 4 : 3; const I = new (prop === 'quaternion' ? THREE.QuaternionLinearInterpolant : THREE.LinearInterpolant)(times, vals, n); return { o: objs[c.target.node], prop, I, end: times[times.length - 1] }; });
  const end = Math.max(...interp.map((c) => c.end)), fps = 30, N = Math.round(end * fps) + 1;
  const times = Float32Array.from({ length: N }, (_, i) => (i / (N - 1)) * end);
  const rot = joints.map(() => new Float32Array(N * 4)), hip = new Float32Array(N * 3);
  for (let f = 0; f < N; f++) {
    for (const c of interp) c.o[c.prop].fromArray(c.I.evaluate(times[f]));
    top.updateMatrixWorld(true);
    const world = [];
    joints.forEach((j, i) => {
      const key = j.name.replace('mixamorig', ''), s = soldier[key], par = world[j.parent] ?? new THREE.Quaternion(), pj = joints[j.parent];
      let q;
      if (s && bind[key]) { const sw = new THREE.Quaternion(); s.matrixWorld.decompose(new THREE.Vector3(), sw, new THREE.Vector3()); q = sw.multiply(bind[key].q.clone().invert()).multiply(align[key] ?? new THREE.Quaternion()).multiply(j.q); }
      else q = par.clone().multiply(pj ? pj.q.clone().invert().multiply(j.q) : j.q);
      world[i] = q;
      const local = par.clone().invert().multiply(q).normalize();
      if (f) { const pr = rot[i].subarray((f - 1) * 4, f * 4); if (pr[0] * local.x + pr[1] * local.y + pr[2] * local.z + pr[3] * local.w < 0) local.set(-local.x, -local.y, -local.z, -local.w); }
      local.toArray(rot[i], f * 4);
    });
    const hp = new THREE.Vector3().setFromMatrixPosition(soldier.Hips.matrixWorld).sub(bind.Hips.p).multiplyScalar(hipRatio).add(J2.Hips.p); hp.toArray(hip, f * 3);
  }
  const input = add(times, 'SCALAR', 5126, { minmax: { min: [0], max: [end] } });
  const samplers = [], channels = [];
  joints.forEach((j, i) => { const q = Int16Array.from(rot[i], (x) => Math.round(x * 32767)); samplers.push({ input, output: add(q, 'VEC4', 5122, { normalized: true }) }); channels.push({ sampler: samplers.length - 1, target: { node: i, path: 'rotation' } }); });
  samplers.push({ input, output: add(hip, 'VEC3', 5126) }); channels.push({ sampler: samplers.length - 1, target: { node: 0, path: 'translation' } });
  animations.push({ name, samplers, channels });
  console.log(name, N, 'frames', end.toFixed(2), 's');
}
const bin = Buffer.concat(chunks);
const doc = { asset: { version: '2.0', extras: { ...g.asset.extras, changes: 'Converted for RaceX: sponsor logos removed, recoloured, face removed, clips retargeted from Mixamo' } }, scene: 0, scenes: [{ nodes: [nodes.length - 1] }], nodes, meshes, materials, skins: [{ joints: joints.map((_, i) => i), inverseBindMatrices: ibmAcc, skeleton: 0 }], animations, accessors: accs, bufferViews: views, buffers: [{ byteLength: bin.length }], samplers: [{ wrapS: 10497, wrapT: 10497, magFilter: 9729, minFilter: 9987 }], textures: [0, 1, 2].map((i) => ({ sampler: 0, source: i })), images: ['suit', 'helmet', 'boots'].map((n) => ({ uri: `rider-${n}.jpg` })) };
writeFileSync(`${out}/rider.json`, JSON.stringify(doc)); writeFileSync(`${out}/rider-buffer.txt`, bin.toString('base64'));
console.log('bin', bin.length);
