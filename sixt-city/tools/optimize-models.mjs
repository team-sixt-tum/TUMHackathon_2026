// Builds lighter copies of the car GLBs in ../models into .model-cache/ (git-ignored) and
// static police GLBs into .model-cache/police/: compacted, welded, deduplicated, and compressed
// with EXT_meshopt_compression (lossless/near-lossless, ~60-68% smaller downloads).
// Node names are kept so steering-wheel lookups and wheel detection keep working.
// Runs automatically before `npm run dev` / `build` and only re-processes new or changed files.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Logger, NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { compactPrimitive, dedup, meshopt, prune, simplify, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const here = path.dirname(fileURLToPath(import.meta.url));
const VEHICLES_SRC = path.resolve(here, '../../models');
const POLICE_SRC = path.resolve(here, '../public/models/police');
const OUT = path.resolve(here, '../.model-cache');
const VERSION = 'v13-sharp-car-interiors'; // bump to rebuild the cache when settings change

fs.mkdirSync(OUT, { recursive: true });
const stampFile = path.join(OUT, '.version');
const stamp = fs.existsSync(stampFile) ? fs.readFileSync(stampFile, 'utf8') : '';

await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO()
  .setLogger(new Logger(Logger.Verbosity.ERROR))
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

const jobs = [];
if (fs.existsSync(VEHICLES_SRC)) {
  for (const file of fs.readdirSync(VEHICLES_SRC).filter((f) => f.endsWith('.glb'))) {
    jobs.push({
      label: file,
      src: path.join(VEHICLES_SRC, file),
      dst: path.join(OUT, file),
      weldAndDedup: true,
      // full source resolution (max 1024) for colour textures: the cockpit view puts the
      // steering wheel and dashboard right in front of the camera
      maxBaseTex: 1024,
      maxAuxTex: 512,
      targetTris: 180000,
      simplifyError: 0.002,
    });
  }
} else {
  console.log('[optimize-models] no ../models folder, skipping vehicles');
}

for (const file of ['police-car.glb', 'officer-standing.glb']) {
  const src = path.join(POLICE_SRC, file);
  if (fs.existsSync(src)) {
    const isCar = file === 'police-car.glb';
    jobs.push({
      label: `police/${file}`,
      src,
      dst: path.join(OUT, 'police', file),
      weldAndDedup: isCar,
      // Keep police-car's body_texture at 2048px so runtime repaintLiveryPixels thresholds match,
      // while capping all other textures and simplifying the 634k-triangle patrol car mesh.
      maxBaseTex: 512,
      maxAuxTex: 256,
      preserveMaterialTextures: isCar ? new Set(['body_texture']) : undefined,
      targetTris: isCar ? 180000 : undefined,
      simplifyError: 0.003,
    });
  }
}

// Rigged characters: decimated copies (skin weights, UVs and bone names are kept) + capped textures.
const PUBLIC_MODELS = path.resolve(here, '../public/models');
for (const [rel, decimate] of [
  ['police/officer-m.glb', 0.33],
  ['police/officer-f.glb', 0.33],
]) {
  const src = path.join(PUBLIC_MODELS, rel);
  if (fs.existsSync(src)) {
    jobs.push({
      label: rel,
      src,
      dst: path.join(OUT, rel),
      weldAndDedup: false,
      decimate,
      maxBaseTex: 512,
      maxAuxTex: 256,
    });
  }
}

// Player character: keep full rig & geometry untouched, cap 1024px textures to 512px to save ~35MB VRAM
{
  const rel = 'character/gavin_reed.glb';
  const src = path.join(PUBLIC_MODELS, rel);
  if (fs.existsSync(src)) {
    jobs.push({
      label: rel,
      src,
      dst: path.join(OUT, rel),
      weldAndDedup: false,
      maxBaseTex: 512,
      maxAuxTex: 256,
    });
  }
}

// npc-girl-1 is a photo scan (100k triangles) whose atlas gives every triangle its own ~3x3 texel
// island, so no edge can collapse without tearing the texture. The texture holds no more detail
// than one colour per triangle anyway: bake it into vertex colours, weld by position, decimate.
{
  const rel = 'npcs/npc-girl-1.glb';
  const src = path.join(PUBLIC_MODELS, rel);
  if (fs.existsSync(src)) {
    jobs.push({ label: rel, src, dst: path.join(OUT, rel), weldAndDedup: false, bakeVertexColors: true, decimate: 0.15, error: 0.03 });
  }
}

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/**
 * Replaces each primitive's base-colour texture with per-vertex colours and merges all vertices
 * that share a position (skin weights depend on the position only, so they survive the merge).
 */
async function bakeTextureToVertexColors(doc) {
  // sharp ships with @gltf-transform/functions; if it is missing the job fails and the original is served
  const { default: sharp } = await import('sharp');
  const images = new Map();
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const material = prim.getMaterial();
      const texture = material?.getBaseColorTexture();
      const pos = prim.getAttribute('POSITION');
      const uv = prim.getAttribute('TEXCOORD_0');
      const srcIndex = prim.getIndices();
      if (!texture || !uv || !srcIndex) continue;
      if (!images.has(texture)) {
        images.set(texture, await sharp(texture.getImage()).ensureAlpha().raw().toBuffer({ resolveWithObject: true }));
      }
      const { data, info } = images.get(texture);
      const factor = material.getBaseColorFactor();

      // one merged vertex per distinct position
      const remap = new Uint32Array(pos.getCount());
      const firstOf = [];
      const byPos = new Map();
      const p = [];
      for (let i = 0; i < remap.length; i++) {
        pos.getElement(i, p);
        const key = `${p[0]},${p[1]},${p[2]}`;
        let id = byPos.get(key);
        if (id === undefined) {
          id = firstOf.length;
          byPos.set(key, id);
          firstOf.push(i);
        }
        remap[i] = id;
      }
      const n = firstOf.length;
      const positions = new Float32Array(n * 3);
      for (let v = 0; v < n; v++) positions.set(pos.getElement(firstOf[v], p), v * 3);

      const colors = new Float32Array(n * 3);
      const weight = new Float32Array(n);
      const normals = new Float32Array(n * 3);
      const indices = [];
      const t = [];
      for (let f = 0; f < srcIndex.getCount(); f += 3) {
        const src3 = [srcIndex.getScalar(f), srcIndex.getScalar(f + 1), srcIndex.getScalar(f + 2)];
        const tri = src3.map((i) => remap[i]);
        if (tri[0] === tri[1] || tri[1] === tri[2] || tri[0] === tri[2]) continue;
        // texel at the centre of this triangle's island
        let u = 0;
        let w = 0;
        for (const i of src3) {
          uv.getElement(i, t);
          u += t[0] / 3;
          w += t[1] / 3;
        }
        const px = Math.min(info.width - 1, Math.floor((u - Math.floor(u)) * info.width));
        const py = Math.min(info.height - 1, Math.floor((w - Math.floor(w)) * info.height));
        const o = (py * info.width + px) * 4;
        const [a, b, c] = tri.map((v) => [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]]);
        const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        // face normal scaled by twice the area: weights both the normal and the colour
        const fn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        const area = Math.hypot(...fn) + 1e-12;
        for (const v of tri) {
          for (let k = 0; k < 3; k++) {
            colors[v * 3 + k] += srgbToLinear(data[o + k] / 255) * factor[k] * area;
            normals[v * 3 + k] += fn[k];
          }
          weight[v] += area;
        }
        indices.push(...tri);
      }
      for (let v = 0; v < n; v++) {
        const l = Math.hypot(normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]) || 1;
        for (let k = 0; k < 3; k++) {
          colors[v * 3 + k] = weight[v] > 0 ? colors[v * 3 + k] / weight[v] : 1;
          normals[v * 3 + k] /= l;
        }
      }

      const buffer = doc.getRoot().listBuffers()[0];
      const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
      for (const semantic of prim.listSemantics()) {
        const old = prim.getAttribute(semantic);
        if (semantic === 'JOINTS_0' || semantic === 'WEIGHTS_0') {
          const size = old.getElementSize();
          const array = new (old.getArray().constructor)(n * size);
          for (let v = 0; v < n; v++) array.set(old.getElement(firstOf[v], []), v * size);
          prim.setAttribute(semantic, accessor(old.getType(), array).setNormalized(old.getNormalized()));
        } else {
          prim.setAttribute(semantic, null);
        }
      }
      prim.setAttribute('POSITION', accessor('VEC3', positions));
      prim.setAttribute('NORMAL', accessor('VEC3', normals));
      prim.setAttribute('COLOR_0', accessor('VEC3', colors));
      prim.setIndices(accessor('SCALAR', new Uint32Array(indices)));
    }
  }
  for (const material of doc.getRoot().listMaterials()) {
    material.setBaseColorTexture(null).setBaseColorFactor([1, 1, 1, 1]);
  }
  await doc.transform(prune());
}

/**
 * Downscales oversized embedded textures (drastically cutting Apple Silicon unified VRAM usage)
 * and re-encodes opaque PNGs as JPEG while preserving alpha where pixels are actually translucent.
 */
async function optimizeTextures(doc, { maxBaseTex = 512, maxAuxTex = 256, preserveMaterialTextures }) {
  const { default: sharp } = await import('sharp');
  const baseTextures = new Set();
  const preservedTextures = new Set();
  for (const mat of doc.getRoot().listMaterials()) {
    const base = mat.getBaseColorTexture();
    const emis = mat.getEmissiveTexture();
    if (base) baseTextures.add(base);
    if (emis) baseTextures.add(emis);
    if (preserveMaterialTextures?.has(mat.getName())) {
      if (base) preservedTextures.add(base);
    }
  }

  for (const tex of doc.getRoot().listTextures()) {
    if (preservedTextures.has(tex)) continue;
    const raw = tex.getImage();
    const size = tex.getSize();
    if (!raw || !size) continue;
    const [w, h] = size;
    const limit = baseTextures.has(tex) ? maxBaseTex : maxAuxTex;
    const needsResize = w > limit || h > limit;
    const isPng = tex.getMimeType() === 'image/png';
    if (!needsResize && !isPng) continue;

    let img = sharp(raw);
    if (needsResize) {
      img = img.resize({ width: limit, height: limit, fit: 'inside', withoutEnlargement: true });
    }
    // Check whether the texture actually uses transparency before deciding PNG vs JPEG
    let hasTransparency = false;
    if (isPng) {
      const { data, info } = await img.clone().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] < 250) {
          hasTransparency = true;
          break;
        }
      }
      if (!hasTransparency && info.width > 0) {
        const jpeg = await img.jpeg({ quality: 86, mozjpeg: true }).toBuffer();
        tex.setImage(new Uint8Array(jpeg));
        tex.setMimeType('image/jpeg');
        continue;
      }
    }
    if (isPng) {
      const png = await img.png({ compressionLevel: 8 }).toBuffer();
      tex.setImage(new Uint8Array(png));
      tex.setMimeType('image/png');
    } else {
      const jpeg = await img.jpeg({ quality: 86, mozjpeg: true }).toBuffer();
      tex.setImage(new Uint8Array(jpeg));
      tex.setMimeType('image/jpeg');
    }
  }
}

let done = 0;
for (const job of jobs) {
  if (stamp === VERSION && fs.existsSync(job.dst) && fs.statSync(job.dst).mtimeMs >= fs.statSync(job.src).mtimeMs) {
    continue;
  }
  fs.mkdirSync(path.dirname(job.dst), { recursive: true });
  const t0 = Date.now();
  try {
    const doc = await io.read(job.src);
    doc.setLogger(new Logger(Logger.Verbosity.ERROR));
    if (job.weldAndDedup) {
      // Sketchfab exports often share one vertex buffer between many primitives; welding
      // such shared buffers corrupts other primitives. Give every primitive its own compact copy first.
      for (const mesh of doc.getRoot().listMeshes()) {
        for (const prim of mesh.listPrimitives()) compactPrimitive(prim);
      }
      await doc.transform(
        dedup({ propertyTypes: [PropertyType.MATERIAL, PropertyType.TEXTURE, PropertyType.ACCESSOR] }),
        weld()
      );
    }
    if (job.bakeVertexColors) await bakeTextureToVertexColors(doc);
    if (job.maxBaseTex || job.maxAuxTex) {
      await optimizeTextures(doc, job);
    }
    const countTris = () =>
      doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + (p.getIndices() ?? p.getAttribute('POSITION')).getCount() / 3, 0);
    if (job.decimate) {
      const before = countTris();
      await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: job.decimate, error: job.error ?? 0.01 }));
      console.log(`[optimize-models] ${job.label}: ${Math.round(before)} -> ${Math.round(countTris())} triangles`);
    } else if (job.targetTris) {
      const before = countTris();
      if (before > job.targetTris * 1.15) {
        const ratio = Math.max(0.28, job.targetTris / before);
        await doc.transform(
          simplify({
            simplifier: MeshoptSimplifier,
            ratio,
            error: job.simplifyError ?? 0.002,
            lockBorder: true,
          })
        );
        console.log(`[optimize-models] ${job.label}: ${Math.round(before)} -> ${Math.round(countTris())} triangles`);
      }
    }
    // Only apply EXT_meshopt_compression to non-skinned static meshes (preserving single-skin rigs on characters)
    if (doc.getRoot().listSkins().length === 0) {
      await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    }
    await io.write(job.dst, doc);
    const mb = (n) => (n / 1e6).toFixed(1);
    console.log(
      `[optimize-models] ${job.label}: ${mb(fs.statSync(job.src).size)} MB -> ${mb(fs.statSync(job.dst).size)} MB (${Date.now() - t0} ms)`
    );
    done++;
  } catch (err) {
    console.warn(`[optimize-models] ${job.label} failed, the original will be used:`, err.message);
    if (fs.existsSync(job.dst)) fs.unlinkSync(job.dst);
  }
}
fs.writeFileSync(stampFile, VERSION);
console.log(`[optimize-models] ${done} model(s) optimized, cache: ${path.relative(process.cwd(), OUT)}`);
