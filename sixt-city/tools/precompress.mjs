// Production only (Docker build): writes .br / .gz next to every compressible file in dist/, so
// the preview server can send them pre-compressed (see precompressedStatic in vite.config.ts).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const TEXT = /\.(js|mjs|css|html|json|svg|txt|xml|wasm)$/i;
const BINARY = /\.(glb|gltf|bin)$/i;
let files = 0;
let before = 0;
let after = 0;

function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (TEXT.test(p) || BINARY.test(p)) compress(p);
  }
}

function compress(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 1024) return;
  const quality = TEXT.test(file) ? 11 : 7;
  const br = zlib.brotliCompressSync(buf, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length },
  });
  // only worth it when it really saves bytes
  if (br.length > buf.length * 0.92) return;
  fs.writeFileSync(file + '.br', br);
  fs.writeFileSync(file + '.gz', zlib.gzipSync(buf, { level: 9 }));
  files++;
  before += buf.length;
  after += br.length;
}

walk(dist);
console.log(`[precompress] ${files} files: ${(before / 1e6).toFixed(1)} MB -> ${(after / 1e6).toFixed(1)} MB (brotli)`);
