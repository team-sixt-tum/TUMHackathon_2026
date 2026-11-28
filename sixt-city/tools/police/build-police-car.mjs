// Builds the game-ready police car from the Sketchfab source model
// "2023 320i xdrive Politia Romana" by solid3DDD (CC BY 4.0), which is 2.7 M triangles / 87 MB.
//
//   node tools/police/build-police-car.mjs <source.glb>
//
// Output: public/models/police/police-car.glb
// - Body panels and glass keep every triangle: simplifying curved panels made the paint
//   look dented (see tools/optimize-models.mjs). Only small dense parts are reduced
//   (rims, tyres, black trim, interior plastics), which hold ~85 % of the triangles.
// - Textures are re-encoded with macOS `sips` (JPEG, max 2048 px body / 1024 px rest).
// The Romanian livery is repainted to German "POLIZEI" at load time (src/police/policeLivery.ts).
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
const OUT = path.resolve(here, '../../public/models/police/police-car.glb');
const src = process.argv[2];
if (!src || !fs.existsSync(src)) {
  console.error('usage: node tools/police/build-police-car.mjs <2023_320i_xdrive_politia_romana.glb>');
  process.exit(1);
}

/** Materials whose geometry stays untouched (visible curved surfaces) */
const KEEP = /^(body_texture|exterior_body|exterior_body_paint|exterior_white_paint|exterior_glass|interior_glass|emit_|tailights|bmw_logo)/;
/** Target triangle ratio for everything else */
const RATIO = 0.08;
const ERROR = 0.004;

await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(src);
const root = doc.getRoot();

const count = () => {
  let t = 0;
  for (const m of root.listMeshes()) {
    for (const p of m.listPrimitives()) t += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
  }
  return Math.round(t);
};
const before = count();

// every primitive gets its own compact vertex buffer first (Sketchfab shares buffers across parts)
for (const mesh of root.listMeshes()) {
  for (const prim of mesh.listPrimitives()) compactPrimitive(prim);
}
await doc.transform(weld({ overwrite: false }));
for (const mesh of root.listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const mat = prim.getMaterial()?.getName() ?? '';
    if (KEEP.test(mat)) continue;
    simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio: RATIO, error: ERROR, lockBorder: true });
  }
}
await doc.transform(dedup(), prune());

// re-encode textures with sips (ships with macOS); the body livery keeps 2048 px for crisp lettering
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'police-tex-'));
const bodyTex = new Set(root.listMaterials().filter((m) => m.getName() === 'body_texture').flatMap((m) => [m.getBaseColorTexture()]));
for (const [i, tex] of root.listTextures().entries()) {
  const ext = tex.getMimeType() === 'image/png' ? 'png' : 'jpg';
  const inFile = path.join(tmp, `${i}.${ext}`);
  const outFile = path.join(tmp, `${i}-out.jpg`);
  fs.writeFileSync(inFile, Buffer.from(tex.getImage()));
  const max = bodyTex.has(tex) ? 2048 : 1024;
  execFileSync('sips', ['-Z', String(max), '-s', 'format', 'jpeg', '-s', 'formatOptions', '88', inFile, '--out', outFile], {
    stdio: 'ignore',
  });
  tex.setImage(new Uint8Array(fs.readFileSync(outFile))).setMimeType('image/jpeg');
}
fs.rmSync(tmp, { recursive: true, force: true });

// keep the source credits in the file
root.getAsset().extras = {
  title: '2023 320i xdrive Politia Romana (game build, repainted at runtime)',
  author: 'solid3DDD (https://sketchfab.com/solid3ddd)',
  license: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
  source: 'https://sketchfab.com/3d-models/2023-320i-xdrive-politia-romana-e08a2a022380471aa2c59f9eb63f2012',
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
await io.write(OUT, doc);
console.log(`triangles ${before} -> ${count()}, ${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB -> ${path.relative(process.cwd(), OUT)}`);
