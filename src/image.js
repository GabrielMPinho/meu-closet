function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Não consegui abrir essa foto. Tente outra.'));
    };
    img.src = url;
  });
}

function drawScaled(img, max) {
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return canvas;
}

const toBlob = (canvas, quality) =>
  new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));

/** Resize a photo for storage on the phone. */
export async function compressPhoto(file, max = 1100) {
  const { img, url } = await loadImage(file);
  try {
    const canvas = drawScaled(img, max);
    return { blob: await toBlob(canvas, 0.85), color: guessColor(canvas) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Smaller base64 JPEG for sending to the AI. */
export async function blobToBase64(blob, max = 768) {
  const { img, url } = await loadImage(blob);
  try {
    const canvas = drawScaled(img, max);
    return canvas.toDataURL('image/jpeg', 0.82).split(',')[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// Decodes locally (no fetch), so a backup can never point the app at a remote URL.
export async function dataURLToBlob(dataURL) {
  const m = /^data:(image\/[a-z+.-]+);base64,(.*)$/i.exec(dataURL);
  if (!m) throw new Error('not an image data URL');
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: m[1] });
}

// ---- Local color guess (used when the AI is off) ----
const PALETTE = [
  ['Preto', '#1d1d1f'], ['Branco', '#f7f7f5'], ['Off-white', '#efe9dc'], ['Cinza', '#8e8e8e'],
  ['Bege', '#d8c3a5'], ['Caramelo', '#b07a45'], ['Marrom', '#6b4a32'], ['Azul-marinho', '#1f2a44'],
  ['Azul', '#3b6bb5'], ['Jeans', '#5b7a9d'], ['Azul-claro', '#a9c4e0'], ['Verde', '#4f7a4a'],
  ['Verde-oliva', '#6b6b3a'], ['Vermelho', '#b3262e'], ['Vinho', '#6d1f2c'], ['Rosa', '#e7a1b0'],
  ['Rosa-claro', '#f2d0d6'], ['Amarelo', '#e8c547'], ['Laranja', '#e07b39'], ['Lilás', '#b8a1d1'],
  ['Roxo', '#6a3d8f'], ['Nude', '#e0b9a0'], ['Dourado', '#c9a24a'], ['Prateado', '#c0c0c0'],
];

const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbToHex = (r, g, b) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');

export function nearestColorName(hex) {
  const [r, g, b] = hexToRgb(hex);
  let best = PALETTE[0];
  let bestD = Infinity;
  for (const p of PALETTE) {
    const [pr, pg, pb] = hexToRgb(p[1]);
    const d = (r - pr) ** 2 * 0.3 + (g - pg) ** 2 * 0.59 + (b - pb) ** 2 * 0.11;
    if (d < bestD) { bestD = d; best = p; }
  }
  return best[0];
}

function guessColor(canvas) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const x0 = Math.floor(w * 0.3), y0 = Math.floor(h * 0.3);
  const data = ctx.getImageData(x0, y0, Math.max(1, Math.floor(w * 0.4)), Math.max(1, Math.floor(h * 0.4))).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < data.length; i += 16) { r += data[i]; g += data[i + 1]; b += data[i + 2]; n++; }
  const hex = rgbToHex(Math.round(r / n), Math.round(g / n), Math.round(b / n));
  return { hex, name: nearestColorName(hex) };
}
