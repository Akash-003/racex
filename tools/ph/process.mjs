// Slim Poly Haven models for the browser: simplify each variant, shrink textures,
// bake alpha into the diffuse, and write glTF JSON + base64 buffer + images.
import { NodeIO } from '/tmp/gt/node_modules/@gltf-transform/core/dist/index.js';
import { ALL_EXTENSIONS } from '/tmp/gt/node_modules/@gltf-transform/extensions/dist/index.js';
import { weld, simplify, dedup, prune, flatten, join } from '/tmp/gt/node_modules/@gltf-transform/functions/dist/index.js';
import { MeshoptSimplifier } from '/tmp/gt/node_modules/meshoptimizer/index.js';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [name, ratioArg, texArg, outRoot] = process.argv.slice(2);
const src = `/tmp/ph/${name}`;
const out = path.join(outRoot, name);
fs.mkdirSync(out, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(`${src}/main.gltf`);
await MeshoptSimplifier.ready;
await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: Number(ratioArg), error: 0.02, lockBorder: false }), dedup(), prune());
// Drop extensions three.js handles poorly or that add nothing here.
for (const ext of doc.getRoot().listExtensionsUsed()) if (/specular|ior/i.test(ext.extensionName)) ext.dispose();

const size = Number(texArg);
let tris = 0;
for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;

for (const mat of doc.getRoot().listMaterials()) {
  const alpha = mat.getAlphaMode() !== 'OPAQUE';
  const base = mat.getBaseColorTexture();
  for (const [slot, tex] of [['diff', base], ['nor', mat.getNormalTexture()], ['arm', mat.getOcclusionTexture() ?? mat.getMetallicRoughnessTexture()]]) {
    if (!tex) continue;
    const uri = tex.getURI();
    const file = path.join(src, uri);
    const stem = path.basename(uri).replace(/_1k\.(jpg|png)$/, '');
    const s = slot === 'arm' ? size / 2 : size;
    if (slot === 'diff' && alpha) {
      const a = fs.readdirSync(path.join(src, 'textures')).find((f) => f.includes('alpha') && f.startsWith(stem.replace(/_diff$/, '')));
      const target = `${stem}.png`;
      if (a) execFileSync('convert', [file, path.join(src, 'textures', a), '-alpha', 'off', '-compose', 'copy_opacity', '-composite', '-resize', `${s}x${s}`, '-strip', path.join(out, target)]);
      else execFileSync('convert', [file, '-resize', `${s}x${s}`, path.join(out, target)]);
      tex.setURI(target).setMimeType('image/png');
      tex.setImage(new Uint8Array(fs.readFileSync(path.join(out, target))));
    } else {
      const target = `${stem}.jpg`;
      execFileSync('convert', [file, '-resize', `${s}x${s}`, '-quality', '82', '-strip', path.join(out, target)]);
      tex.setURI(target).setMimeType('image/jpeg');
      tex.setImage(new Uint8Array(fs.readFileSync(path.join(out, target))));
    }
  }
  if (alpha) { mat.setAlphaMode('MASK'); mat.setAlphaCutoff(0.5); mat.setDoubleSided(true); }
}
// Write JSON + one buffer; images stay as separate files (already written above).
const { json, resources } = await io.writeJSON(doc, { format: 'gltf', basename: name });
const bufKey = Object.keys(resources).find((k) => k.endsWith('.bin'));
fs.writeFileSync(path.join(out, `${name}-buffer.txt`), Buffer.from(resources[bufKey]).toString('base64'));
delete json.buffers[0].uri;
fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(json));
const nodes = json.nodes.filter((n) => n.mesh !== undefined).map((n) => n.name);
const kb = fs.readdirSync(out).reduce((a, f) => a + fs.statSync(path.join(out, f)).size, 0) / 1024;
console.log(name, 'tris', Math.round(tris), 'variants', nodes.join(','), 'size', Math.round(kb), 'KB');
