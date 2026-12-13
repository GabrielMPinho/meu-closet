// Copies only the files the background remover needs (small model + single-thread WASM)
// from node_modules into public/bg, so the app serves them itself (no outside CDN).
import fs from 'node:fs';
import path from 'node:path';

const src = 'node_modules/@imgly/background-removal-data/dist';
const out = 'public/bg';
const KEEP = ['/models/small', '/onnxruntime-web/ort-wasm-simd.wasm', '/onnxruntime-web/ort-wasm.wasm'];

const all = JSON.parse(fs.readFileSync(path.join(src, 'resources.json'), 'utf8'));
const resources = Object.fromEntries(KEEP.map((k) => [k, all[k]]));

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
let bytes = 0;
for (const r of Object.values(resources)) {
  for (const c of r.chunks) {
    fs.copyFileSync(path.join(src, c.hash), path.join(out, c.hash));
    bytes += fs.statSync(path.join(out, c.hash)).size;
  }
}
fs.writeFileSync(path.join(out, 'resources.json'), JSON.stringify(resources));
console.log(`bg assets: ${(bytes / 1e6).toFixed(1)} MB in ${out}`);
