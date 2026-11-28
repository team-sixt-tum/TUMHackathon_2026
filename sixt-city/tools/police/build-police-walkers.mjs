// Builds the rigged (Mixamo skeleton) police officers for foot patrols and patrol-car crews:
//   node tools/police/build-police-walkers.mjs <policeman_rigged.glb> <policewoman_rigged.glb>
// Sources (CC BY 4.0, Sketchfab):
//   "PoliceMan" by SPP Animation Studio, https://sketchfab.com/3d-models/policeman-d47bb1f61fa340588b5801cdb63812c8
//   "Female Police Officer fully rigged 3d character" by Bad boy for life,
//   https://sketchfab.com/3d-models/female-police-officer-fully-rigged-3d-character-e4f9e18ac0e34312a2e26cb1fd180fe4
// Output: public/models/police/officer-m.glb, officer-f.glb
// - specular-glossiness materials -> metal-roughness (three.js no longer reads the old format)
// - textures resized with macOS sips (1024 px body, 512 px rest; PNG kept where there is alpha)
// - embedded clips dropped: the game plays the shared Mixamo clips (public/models/character/mixamo_anims.glb)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, metalRough, prune } from '@gltf-transform/functions';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(here, '../../public/models/police');
const [male, female] = process.argv.slice(2);
if (!male || !female || !fs.existsSync(male) || !fs.existsSync(female)) {
  console.error('usage: node tools/police/build-police-walkers.mjs <policeman_rigged.glb> <policewoman_rigged.glb>');
  process.exit(1);
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

async function build(src, outName, credits) {
  const doc = await io.read(src);
  const root = doc.getRoot();
  for (const anim of root.listAnimations()) anim.dispose();
  await doc.transform(metalRough(), dedup(), prune());

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'walker-tex-'));
  for (const [i, tex] of root.listTextures().entries()) {
    const isPng = tex.getMimeType() === 'image/png';
    const inFile = path.join(tmp, `${i}.${isPng ? 'png' : 'jpg'}`);
    fs.writeFileSync(inFile, Buffer.from(tex.getImage()));
    const info = execFileSync('sips', ['-g', 'hasAlpha', '-g', 'pixelWidth', inFile], { encoding: 'utf8' });
    const hasAlpha = /hasAlpha: yes/.test(info);
    const width = Number((info.match(/pixelWidth: (\d+)/) || [])[1] || 1024);
    const max = String(Math.min(width, width >= 1024 ? 1024 : 512));
    const outFile = path.join(tmp, `${i}-out.${hasAlpha ? 'png' : 'jpg'}`);
    const args = hasAlpha ? ['-Z', max, inFile, '--out', outFile] : ['-Z', max, '-s', 'format', 'jpeg', '-s', 'formatOptions', '85', inFile, '--out', outFile];
    execFileSync('sips', args, { stdio: 'ignore' });
    tex.setImage(new Uint8Array(fs.readFileSync(outFile))).setMimeType(hasAlpha ? 'image/png' : 'image/jpeg');
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  root.getAsset().extras = credits;
  const out = path.join(OUT_DIR, outName);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  await io.write(out, doc);
  let tris = 0;
  for (const m of root.listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
  console.log(`${outName}: ${Math.round(tris)} triangles, ${root.listSkins()[0]?.listJoints().length ?? 0} joints, ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
}

await build(male, 'officer-m.glb', {
  title: 'PoliceMan (game build)',
  author: 'SPP Animation Studio (https://sketchfab.com/spp_animation_studio)',
  license: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
  source: 'https://sketchfab.com/3d-models/policeman-d47bb1f61fa340588b5801cdb63812c8',
});
await build(female, 'officer-f.glb', {
  title: 'Female Police Officer fully rigged 3d character (game build)',
  author: 'Bad boy for life (https://sketchfab.com/AnnonymousCreator)',
  license: 'CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)',
  source: 'https://sketchfab.com/3d-models/female-police-officer-fully-rigged-3d-character-e4f9e18ac0e34312a2e26cb1fd180fe4',
});
