// Background removal on the phone itself (no upload): the model is served by the app from /bg/.
// Output: the piece centered on a plain catalog background with a soft shadow (JPEG).
import { settings } from './db.js';
import { nearestColorName } from './image.js';

export const CATALOG_BG = '#f4f1ec';
const OUT_W = 1000;
const OUT_H = 1250; // 4:5, same as the photo frames

export const cutoutEnabled = () => settings.get('cutout', true);
export const setCutoutEnabled = (v) => settings.set('cutout', !!v);

let lib;
const load = () => (lib ||= import('@imgly/background-removal'));

/**
 * @param {Blob} blob  compressed JPEG of the piece
 * @param {(text: string) => void} [onStep]  progress text in pt-BR
 * @returns {Promise<{blob: Blob, color: {hex: string, name: string}} | null>}  null when no clear piece was found
 */
export async function catalogPhoto(blob, onStep) {
  const { removeBackground } = await load();
  let downloading = false;
  const png = await removeBackground(blob, {
    publicPath: new URL('./bg/', location.href).href,
    model: 'small',
    output: { format: 'image/png' },
    progress: (key, current, total) => {
      if (!onStep) return;
      if (key.startsWith('fetch:') && total > 0 && current < total) {
        downloading = true;
        onStep(`Preparando o removedor de fundo (só na primeira vez)… ${Math.round((current / total) * 100)}%`);
      } else if (key.startsWith('compute:')) {
        onStep('Removendo o fundo…');
      }
    },
  });
  if (downloading) onStep?.('Removendo o fundo…');
  return compose(png);
}

async function compose(png) {
  const bmp = await createImageBitmap(png);
  const w = bmp.width, h = bmp.height;
  const src = document.createElement('canvas');
  src.width = w;
  src.height = h;
  const sctx = src.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(bmp, 0, 0);
  const img = sctx.getImageData(0, 0, w, h);
  const { data } = img;
  cleanMask(data, w, h);
  sctx.putImageData(img, 0, 0);

  // bounding box of the piece + its average color
  let minX = w, minY = h, maxX = -1, maxY = -1, count = 0, r = 0, g = 0, b = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] < 128) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (data[i + 3] > 200) { count++; r += data[i]; g += data[i + 1]; b += data[i + 2]; }
    }
  }
  const area = count / (w * h);
  if (maxX < 0 || area < 0.03 || area > 0.97) return null; // nothing clear to cut out: keep the original

  const bw = maxX - minX + 1, bh = maxY - minY + 1;
  const scale = Math.min((OUT_W * 0.82) / bw, (OUT_H * 0.86) / bh);
  const dw = Math.round(bw * scale), dh = Math.round(bh * scale);
  const dx = Math.round((OUT_W - dw) / 2), dy = Math.round((OUT_H - dh) / 2);

  const out = document.createElement('canvas');
  out.width = OUT_W;
  out.height = OUT_H;
  const ctx = out.getContext('2d');
  ctx.fillStyle = CATALOG_BG;
  ctx.fillRect(0, 0, OUT_W, OUT_H);
  ctx.imageSmoothingQuality = 'high';
  ctx.shadowColor = 'rgba(40, 30, 20, 0.16)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 10;
  ctx.drawImage(src, minX, minY, bw, bh, dx, dy, dw, dh);
  bmp.close?.();

  const hex = '#' + [r, g, b].map((v) => Math.round(v / count).toString(16).padStart(2, '0')).join('');
  const blob = await new Promise((res) => out.toBlob(res, 'image/jpeg', 0.88));
  return { blob, color: { hex, name: nearestColorName(hex) } };
}

// Keeps only the real piece(s): solid blobs at least 15% the size of the biggest one
// (so both shoes of a pair stay), plus a thin soft edge around them. Specks and haze go away.
function cleanMask(data, w, h) {
  const n = w * h;
  const solid = new Uint8Array(n);
  for (let p = 0; p < n; p++) solid[p] = data[p * 4 + 3] >= 128 ? 1 : 0;

  const label = new Int32Array(n);
  const sizes = [0];
  const queue = new Int32Array(n);
  for (let p = 0; p < n; p++) {
    if (!solid[p] || label[p]) continue;
    const id = sizes.length;
    let head = 0, tail = 0, size = 0;
    queue[tail++] = p;
    label[p] = id;
    while (head < tail) {
      const q = queue[head++];
      size++;
      const x = q % w, y = (q - x) / w;
      if (x > 0 && solid[q - 1] && !label[q - 1]) { label[q - 1] = id; queue[tail++] = q - 1; }
      if (x < w - 1 && solid[q + 1] && !label[q + 1]) { label[q + 1] = id; queue[tail++] = q + 1; }
      if (y > 0 && solid[q - w] && !label[q - w]) { label[q - w] = id; queue[tail++] = q - w; }
      if (y < h - 1 && solid[q + w] && !label[q + w]) { label[q + w] = id; queue[tail++] = q + w; }
    }
    sizes.push(size);
  }
  const biggest = Math.max(0, ...sizes);
  const keepId = sizes.map((sz) => sz >= biggest * 0.15 && sz > 0);

  // kept area, grown by a few pixels so the soft edges survive
  const R = 3;
  const keep = new Uint8Array(n);
  for (let p = 0; p < n; p++) keep[p] = label[p] && keepId[label[p]] ? 1 : 0;
  const tmp = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let k = Math.max(0, x - R); k <= Math.min(w - 1, x + R) && !v; k++) v = keep[y * w + k];
      tmp[y * w + x] = v;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let k = Math.max(0, y - R); k <= Math.min(h - 1, y + R) && !v; k++) v = tmp[k * w + x];
      const a = p4(x, y, w) + 3;
      if (!v || data[a] < 40) data[a] = 0;
    }
  }
}

const p4 = (x, y, w) => (y * w + x) * 4;
