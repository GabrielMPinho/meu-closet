// Look builder that runs on the phone: validates AI looks and works offline/without AI.
import { OCCASIONS } from './constants.js';

const NEUTRAL_WORDS = /(preto|branco|off|cinza|bege|nude|creme|caramelo|marrom|marinho|jeans|areia|camel|prata|dourad|chumbo|grafite|cáqui|caqui|terra)/i;

function hexToHsl(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return [0, 0, 0.5];
  let [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}

const isNeutral = (i) => NEUTRAL_WORDS.test(i.colorName || '') || hexToHsl(i.colorHex)[1] < 0.18;

function pairScore(a, b) {
  if (isNeutral(a) || isNeutral(b)) return 2;
  const da = Math.abs(hexToHsl(a.colorHex)[0] - hexToHsl(b.colorHex)[0]);
  const d = Math.min(da, 360 - da);
  if (d < 35) return 1.5; // analogous
  if (d > 150) return 1; // complementary
  return -1.5;
}

function patternPenalty(list) {
  const printed = list.filter((i) => i.pattern && !/liso/i.test(i.pattern)).length;
  return printed > 1 ? -2 * (printed - 1) : 0;
}

function itemScore(item, occasion, season) {
  let s = 0;
  if (item.occasions?.includes(occasion)) s += 3;
  if (item.seasons?.includes(season)) s += 1.5;
  s -= Math.min(item.timesWorn || 0, 10) * 0.08; // favor less-worn pieces a bit
  return s;
}

function pick(candidates, chosen, occasion, season, jitter = 1.6) {
  if (!candidates.length) return null;
  const scored = candidates.map((c) => {
    let s = itemScore(c, occasion, season);
    for (const o of chosen) s += pairScore(c, o);
    s += patternPenalty([...chosen, c]);
    s += Math.random() * jitter;
    return [s, c];
  });
  scored.sort((a, b) => b[0] - a[0]);
  return scored[0][1];
}

const byCat = (items, cat) => items.filter((i) => i.category === cat);
const key = (ids) => [...ids].sort().join('|');

/** Fill in any missing slots around the pieces already chosen. */
export function completeLook({ items, occasion, season, baseIds = [], recent = [] }) {
  const map = new Map(items.map((i) => [i.id, i]));
  // how recently each combination was shown (higher = more recent)
  const recency = new Map(recent.map((ids, i) => [key(ids), i + 1]));
  let best = null;
  let bestRecency = Infinity;

  for (let attempt = 0; attempt < 30; attempt++) {
    const chosen = baseIds.map((id) => map.get(id)).filter(Boolean);
    const has = (cat) => chosen.some((i) => i.category === cat);
    const jitter = 1.6 + attempt * 1.5; // explore more when the look repeats
    const add = (cat) => {
      const it = pick(byCat(items, cat).filter((i) => !chosen.includes(i)), chosen, occasion, season, jitter);
      if (it) chosen.push(it);
      return it;
    };

    if (!has('one_piece') && !(has('top') && has('bottom'))) {
      const dresses = byCat(items, 'one_piece');
      const canSeparates = byCat(items, 'top').length && byCat(items, 'bottom').length;
      const useDress =
        !has('top') && !has('bottom') && dresses.length &&
        (!canSeparates || Math.random() < (occasion === 'event' ? 0.6 : 0.35));
      if (useDress) add('one_piece');
      else {
        if (!has('top')) add('top');
        if (!has('bottom')) add('bottom');
      }
    }
    if (!has('shoes')) add('shoes');
    if (!has('outerwear')) {
      const wantCoat = season === 'winter' ? 0.75 : season === 'mid_season' ? 0.4 : occasion === 'work' ? 0.25 : 0.1;
      if (Math.random() < wantCoat) add('outerwear');
    }
    const accCount = chosen.filter((i) => i.category === 'accessory').length;
    const wantAcc = Math.max(0, (occasion === 'event' ? 2 : 1) - accCount);
    for (let k = 0; k < wantAcc; k++) if (Math.random() < 0.8) add('accessory');

    const r = recency.get(key(chosen.map((i) => i.id))) || 0;
    if (r < bestRecency) { best = chosen; bestRecency = r; }
    if (r === 0) break; // never shown before
  }
  return best.map((i) => i.id);
}

/** Make sure a look (from AI or not) follows the rules. Returns clean ids. */
export function sanitizeLook({ ids, items, lockedIds, occasion, season, recent }) {
  const map = new Map(items.map((i) => [i.id, i]));
  let clean = [...new Set([...lockedIds, ...ids])].filter((id) => map.has(id));
  const cats = (c) => clean.filter((id) => map.get(id).category === c);
  // one_piece vs separates
  if (cats('one_piece').length && (cats('top').length || cats('bottom').length)) {
    const lockedSeparates = lockedIds.some((id) => ['top', 'bottom'].includes(map.get(id)?.category));
    clean = clean.filter((id) => (lockedSeparates ? map.get(id).category !== 'one_piece' : !['top', 'bottom'].includes(map.get(id).category)));
  }
  // at most one of each main slot (keep locked ones first)
  const order = [...lockedIds, ...clean];
  const seen = {};
  const limits = { top: 1, bottom: 1, one_piece: 1, shoes: 1, outerwear: 1, accessory: 2 };
  clean = [...new Set(order)].filter((id) => {
    const c = map.get(id)?.category;
    if (!c) return false;
    seen[c] = (seen[c] || 0) + 1;
    return seen[c] <= limits[c];
  });
  return completeLook({ items, occasion, season, baseIds: clean, recent });
}

export function isLookComplete(ids, items) {
  const map = new Map(items.map((i) => [i.id, i]));
  const cats = ids.map((id) => map.get(id)?.category);
  return cats.includes('one_piece') || (cats.includes('top') && cats.includes('bottom'));
}

const TITLES = {
  casual: ['Leveza de fim de tarde', 'Casual com charme', 'Pronta pro rolê', 'Descontraída e linda'],
  work: ['Elegância no dia a dia', 'Reunião com estilo', 'Profissional e leve', 'Chique sem esforço'],
  event: ['Noite especial', 'Brilho na medida', 'Elegância de jantar', 'Pronta pra brilhar'],
};

export function localText(ids, items, occasion) {
  const map = new Map(items.map((i) => [i.id, i]));
  const look = ids.map((id) => map.get(id));
  const main = look.filter((i) => ['top', 'bottom', 'one_piece'].includes(i.category));
  const neutrals = look.filter(isNeutral).length;
  const colorLine =
    neutrals >= look.length - 1
      ? 'A base em tons neutros deixa o visual harmônico e fácil de acertar.'
      : 'As cores conversam entre si sem competir, então o look fica equilibrado.';
  const mainNames = main.map((i) => i.name.toLowerCase()).join(' com ');
  const occ = OCCASIONS[occasion].label.toLowerCase();
  const titles = TITLES[occasion];
  return {
    title: titles[Math.floor(Math.random() * titles.length)],
    reasoning: `${mainNames.charAt(0).toUpperCase() + mainNames.slice(1)} cria uma base certeira para ${occ}. ${colorLine}`,
    tip: occasion === 'event'
      ? 'Aposte num batom marcante ou num brinco statement para elevar o look.'
      : occasion === 'work'
      ? 'Dobre a manga ou coloque a blusa por dentro para um ar mais arrumado.'
      : 'Uma bolsa pequena e um óculos de sol deixam o casual com cara de editorial.',
  };
}
