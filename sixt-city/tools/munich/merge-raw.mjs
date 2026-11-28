// Merges several Overpass JSON responses (deduplicated by element type + id).
// usage: node merge-raw.mjs out.json in1.json in2.json ...
import fs from 'fs';
const [, , out, ...inputs] = process.argv;
const seen = new Map();
for (const f of inputs) {
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const e of j.elements) seen.set(e.type + e.id, e);
}
fs.writeFileSync(out, JSON.stringify({ elements: [...seen.values()] }));
console.log(out, seen.size, 'elements');
