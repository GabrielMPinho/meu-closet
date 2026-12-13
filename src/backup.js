// Validates a backup file before it touches the database.
// Only known fields with the expected types pass; images must be inline image data.
import { CATEGORIES, STYLES, SEASONS, OCCASIONS } from './constants.js';

const MAX_FILE = 200 * 1024 * 1024; // 200 MB
const MAX_IMAGE = 15 * 1024 * 1024; // per photo, as data URL text
const IMAGE_RE = /^data:image\/(jpeg|png|webp|heic|gif);base64,[A-Za-z0-9+/=]+$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v) => (Number.isFinite(v) ? v : null);
const oneOf = (v, map) => (typeof v === 'string' && Object.hasOwn(map, v) ? v : null);
const listOf = (v, map) => (Array.isArray(v) ? [...new Set(v.filter((x) => oneOf(x, map)))] : []);

function image(v) {
  if (typeof v !== 'string' || v.length > MAX_IMAGE || !IMAGE_RE.test(v)) return null;
  return v;
}

function item(i) {
  if (!i || typeof i !== 'object' || !ID_RE.test(i.id)) return null;
  const front = image(i.image);
  const category = oneOf(i.category, CATEGORIES);
  if (!front || !category) return null;
  return {
    id: i.id,
    createdAt: num(i.createdAt) ?? Date.now(),
    updatedAt: num(i.updatedAt) ?? undefined,
    image: front,
    imageBack: image(i.imageBack),
    category,
    name: str(i.name, 80),
    colorName: str(i.colorName, 40),
    colorHex: HEX_RE.test(i.colorHex) ? i.colorHex : '#999999',
    pattern: str(i.pattern, 40),
    details: str(i.details, 300),
    styles: listOf(i.styles, STYLES),
    seasons: listOf(i.seasons, SEASONS),
    occasions: listOf(i.occasions, OCCASIONS),
    timesWorn: Math.max(0, Math.floor(num(i.timesWorn) ?? 0)),
    lastWornAt: num(i.lastWornAt),
  };
}

function outfit(o, itemIds) {
  if (!o || typeof o !== 'object' || !ID_RE.test(o.id)) return null;
  const occasion = oneOf(o.occasion, OCCASIONS);
  const ids = Array.isArray(o.itemIds) ? o.itemIds.filter((id) => itemIds.has(id)) : [];
  if (!occasion || !ids.length) return null;
  return {
    id: o.id,
    createdAt: num(o.createdAt) ?? Date.now(),
    occasion,
    itemIds: ids.slice(0, 8),
    title: str(o.title, 120),
    reasoning: str(o.reasoning, 1200),
    tip: str(o.tip, 400),
    favorite: o.favorite === true,
    source: o.source === 'ai' ? 'ai' : 'local',
    wornAt: num(o.wornAt) ?? undefined,
  };
}

// Returns { items, outfits } with clean data, or throws.
export async function parseBackup(file) {
  if (!file || file.size > MAX_FILE) throw new Error('size');
  const data = JSON.parse(await file.text());
  if (!data || data.app !== 'meu-closet' || !Array.isArray(data.items)) throw new Error('format');
  const items = data.items.map(item).filter(Boolean);
  if (!items.length) throw new Error('empty');
  const ids = new Set(items.map((i) => i.id));
  const outfits = (Array.isArray(data.outfits) ? data.outfits : []).map((o) => outfit(o, ids)).filter(Boolean);
  return { items, outfits, skipped: data.items.length - items.length };
}
