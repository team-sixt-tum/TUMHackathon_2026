// Builds the standing police officer used next to parked patrol cars from the Sketchfab scan
// "Standing Police Officer" by restore50 (CC BY 4.0), 292k triangles.
//
//   node tools/police/build-police-officer.mjs <standing_police_officer.glb>
//
// Output: public/models/police/officer-standing.glb (~20k triangles, 1024 px JPEG textures).
// The scan has no skeleton, so it can only stand; walking officers need a rigged model.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { compactPrimitive, dedup, prune, simplifyPrimitive, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../public/models/police/officer-standing.glb');
const src = process.argv[2];
if (!src || !fs.existsSync(src)) {
  console.error('usage: node tools/police/build-police-officer.mjs <standing_police_officer.glb>');
  process.exit(1);
}

await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(src);
const root = doc.getRoot();
for (const mesh of root.listMeshes()) {
  for (const prim of mesh.listPrimitives()) compactPrimitive(prim);
}
await doc.transform(weld());
for (const mesh of root.listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio: 0.07, error: 0.004 });
  }
}
await doc.transform(dedup(), prune());
// the scan's emissive map only adds a glow; drop it
for (const m of root.listMaterials()) m.setEmissiveTexture(null).setEmissiveFactor([0, 0, 0]);
await doc.transform(prune());

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'officer-tex-'));
for (const [i, tex] of root.listTextures().entries()) {
  const inFile = path.join(tmp, `${i}.${tex.getMimeType() === 'image/png' ? 'png' : 'jpg'}`);
  const outFile = path.join(tmp, `${i}-out.jpg`);
  fs.writeFileSync(inFile, Buffer.from(tex.getImage()));
  execFileSync('sips', ['-Z', '1024', '-s', 'format', 'jpeg', '-s', 'formatOptions', '85', inFile, '--out', outFile], { stdio: 'ignore' });
  tex.setImage(new Uint8Array(fs.readFileSync(outFile))).setMimeType('image/jpeg');
}
fs.rmSync(tmp, { recursive: true, force: true });

root.getAsset().extras = {
  title: 'Standing Police Officer (game build)',
  author: 'restore50 (https://sketchfab.com/restore50)',
  license: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
  source: 'https://sketchfab.com/3d-models/standing-police-officer-28e5c50721ac4de1910198a0798d762b',
};
let tris = 0;
for (const m of root.listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
fs.mkdirSync(path.dirname(OUT), { recursive: true });
await io.write(OUT, doc);
console.log(`officer: ${Math.round(tris)} triangles, ${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB -> ${path.relative(process.cwd(), OUT)}`);
