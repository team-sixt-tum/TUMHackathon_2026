// Builds lighter copies of the car GLBs in ../models into .model-cache/ (git-ignored):
// compacted and welded geometry (lossless). Node names are kept, so steering-wheel lookups
// and the wheel detection keep working. Runs automatically before `npm run dev` / `build`
// and only re-processes models that are new or changed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { compactPrimitive, dedup, weld } from '@gltf-transform/functions';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(here, '../../models');
const OUT = path.resolve(here, '../.model-cache');
const VERSION = 'v4-lossless-dedup'; // bump to rebuild the cache when settings change

if (!fs.existsSync(SRC)) {
  console.log('[optimize-models] no ../models folder, skipping');
  process.exit(0);
}
fs.mkdirSync(OUT, { recursive: true });
const stampFile = path.join(OUT, '.version');
const stamp = fs.existsSync(stampFile) ? fs.readFileSync(stampFile, 'utf8') : '';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
let done = 0;
for (const file of fs.readdirSync(SRC).filter((f) => f.endsWith('.glb'))) {
  const src = path.join(SRC, file);
  const dst = path.join(OUT, file);
  if (stamp === VERSION && fs.existsSync(dst) && fs.statSync(dst).mtimeMs >= fs.statSync(src).mtimeMs) continue;
  const t0 = Date.now();
  try {
    const doc = await io.read(src);
    // Sketchfab exports often share one vertex buffer between many primitives; welding / simplifying
    // such shared buffers corrupts the other primitives. Give every primitive its own compact copy first.
    for (const mesh of doc.getRoot().listMeshes()) {
      for (const prim of mesh.listPrimitives()) compactPrimitive(prim);
    }
    // No mesh simplification: it moved vertices on curved body panels while keeping their old
    // normals, which made the paint look dented. Only lossless vertex welding remains.
    // dedup: identical materials / textures / accessors become one (fewer draw calls after merging)
    await doc.transform(dedup({ propertyTypes: [PropertyType.MATERIAL, PropertyType.TEXTURE, PropertyType.ACCESSOR] }), weld());
    await io.write(dst, doc);
    const mb = (n) => (n / 1e6).toFixed(1);
    console.log(`[optimize-models] ${file}: ${mb(fs.statSync(src).size)} MB -> ${mb(fs.statSync(dst).size)} MB (${Date.now() - t0} ms)`);
    done++;
  } catch (err) {
    console.warn(`[optimize-models] ${file} failed, the original will be used:`, err.message);
    if (fs.existsSync(dst)) fs.unlinkSync(dst);
  }
}
fs.writeFileSync(stampFile, VERSION);
console.log(`[optimize-models] ${done} model(s) optimized, cache: ${path.relative(process.cwd(), OUT)}`);
