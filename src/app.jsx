import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import * as db from './db.js';
import { compressPhoto, blobToDataURL, dataURLToBlob } from './image.js';
import { parseBackup } from './backup.js';
import { catalogPhoto, cutoutEnabled, setCutoutEnabled } from './cutout.js';
import { aiEnabled, aiProvider, providerName, analyzePiece, generateOutfitAI, getApiKey, setApiKey, testKey } from './ai.js';
import { completeLook, sanitizeLook, localText, isLookComplete } from './stylist.js';
import { CATEGORIES, CATEGORY_FILTERS, STYLES, SEASONS, OCCASIONS, currentSeason } from './constants.js';
import {
  IconSparkle, IconHanger, IconHeart, IconSettings, IconPlus, IconBack, IconRefresh,
  IconLock, IconCheck, IconTrash, IconX, IconCamera, IconGlass, IconBriefcase, IconGem, IconFlip,
} from './icons.jsx';

const OCCASION_ICONS = { casual: IconGlass, work: IconBriefcase, event: IconGem };

// ---------- image urls ----------
const urlCache = new Map();
/** side: 'front' | 'back'. Falls back to the front photo when there is no back. */
function imgUrl(item, side = 'front') {
  const useBack = side === 'back' && item.imageBack;
  const k = item.id + ':' + (useBack ? 'b' : 'f') + ':' + (item.updatedAt || item.createdAt);
  let u = urlCache.get(k);
  if (!u) {
    u = URL.createObjectURL(useBack ? item.imageBack : item.image);
    urlCache.set(k, u);
  }
  return u;
}
const CLOTHING = new Set(['top', 'bottom', 'one_piece', 'outerwear']);
const needsBack = (item) => CLOTHING.has(item.category) && !item.imageBack;

const SLOT_ORDER = ['outerwear', 'top', 'one_piece', 'bottom', 'shoes', 'accessory'];
const sortLook = (list) => [...list].sort((a, b) => SLOT_ORDER.indexOf(a.category) - SLOT_ORDER.indexOf(b.category));

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

// =====================================================================
export function App() {
  const [items, setItems] = useState([]);
  const [outfits, setOutfits] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState('looks');
  const [screen, setScreen] = useState(null);
  const [locked, setLocked] = useState([]);
  const [toast, setToast] = useState(null);
  const fileRef = useRef();
  const genToken = useRef(0);

  const notify = (text) => {
    setToast({ text, id: Date.now() });
  };
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3600);
    return () => clearTimeout(t);
  }, [toast]);

  const reload = async () => {
    const [it, of] = await Promise.all([db.getAll('items'), db.getAll('outfits')]);
    it.sort((a, b) => b.createdAt - a.createdAt);
    of.sort((a, b) => a.createdAt - b.createdAt);
    setItems(it);
    setOutfits(of);
    setLoaded(true);
  };
  useEffect(() => { reload(); }, []);

  useEffect(() => {
    document.body.style.overflow = screen ? 'hidden' : '';
  }, [screen]);

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const lockedValid = locked.filter((id) => itemMap.has(id));
  const toggleLock = (id) => setLocked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));

  // ---------- add pieces ----------
  const openPicker = () => fileRef.current?.click();
  const onFiles = (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    if (files.length) setScreen({ name: 'review', files, index: 0 });
  };
  const saveItem = async (item) => {
    await db.put('items', item);
    await reload();
  };
  const deleteItem = async (item) => {
    await db.remove('items', item.id);
    setLocked((l) => l.filter((x) => x !== item.id));
    await reload();
  };

  // ---------- looks ----------
  const generate = async (occasion) => {
    if (!isLookComplete(items.map((i) => i.id), items)) {
      notify('Cadastre pelo menos uma parte de cima e uma de baixo (ou um vestido) para gerar looks.');
      setTab('closet');
      return;
    }
    const token = ++genToken.current;
    setScreen({ name: 'result', occasion, loading: true });
    const season = currentSeason();
    const recent = outfits.filter((o) => o.occasion === occasion).slice(-8).map((o) => o.itemIds);
    let ids, text, source;
    if (aiEnabled()) {
      try {
        const out = await generateOutfitAI({ items, occasion, season, lockedIds: lockedValid, recent });
        ids = sanitizeLook({ ids: out.item_ids, items, lockedIds: lockedValid, occasion, season, recent });
        text = out;
        source = 'ai';
      } catch (e) {
        if (token === genToken.current) notify(e.message + ' Montei um look com a stylist offline.');
      }
    }
    if (!ids) {
      ids = completeLook({ items, occasion, season, baseIds: lockedValid, recent });
      text = localText(ids, items, occasion);
      source = 'local';
    }
    const outfit = {
      id: db.uid(), createdAt: Date.now(), occasion, itemIds: ids,
      title: text.title, reasoning: text.reasoning, tip: text.tip, favorite: false, source,
    };
    await db.put('outfits', outfit);
    // keep history small: drop oldest non-favorites beyond 40
    const history = [...outfits, outfit].filter((o) => !o.favorite);
    for (const old of history.slice(0, Math.max(0, history.length - 40))) await db.remove('outfits', old.id);
    await reload();
    if (token === genToken.current) setScreen({ name: 'result', occasion, outfit });
  };

  const toggleFavorite = async (outfit) => {
    const next = { ...outfit, favorite: !outfit.favorite };
    await db.put('outfits', next);
    await reload();
    setScreen((s) => (s?.outfit?.id === outfit.id ? { ...s, outfit: next } : s));
    notify(next.favorite ? 'Look salvo nos favoritos' : 'Removido dos favoritos');
  };

  const wearOutfit = async (outfit) => {
    const now = Date.now();
    for (const id of outfit.itemIds) {
      const it = itemMap.get(id);
      if (it) await db.put('items', { ...it, timesWorn: (it.timesWorn || 0) + 1, lastWornAt: now });
    }
    const next = { ...outfit, wornAt: now };
    await db.put('outfits', next);
    await reload();
    setScreen((s) => (s?.outfit?.id === outfit.id ? { ...s, outfit: next } : s));
    notify('Anotado! Você vai arrasar hoje.');
  };

  const buildAround = (item) => {
    setLocked([item.id]);
    setScreen(null);
    setTab('looks');
    notify('Peça fixada! Agora escolha a ocasião.');
  };

  if (!loaded) return <div class="boot"><span class="brand">Meu Closet</span></div>;

  return (
    <div class="app">
      <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={onFiles} />

      <main class="page">
        {tab === 'looks' && (
          <LooksTab items={items} itemMap={itemMap} locked={lockedValid} onUnlock={toggleLock}
            onClearLocks={() => setLocked([])} onGenerate={generate} onAdd={openPicker}
            outfits={outfits} onOpenOutfit={(o) => setScreen({ name: 'result', occasion: o.occasion, outfit: o })} />
        )}
        {tab === 'closet' && (
          <ClosetTab items={items} onAdd={openPicker} onOpen={(it) => setScreen({ name: 'item', id: it.id })} />
        )}
        {tab === 'favorites' && (
          <FavoritesTab outfits={outfits} itemMap={itemMap}
            onOpen={(o) => setScreen({ name: 'result', occasion: o.occasion, outfit: o })} />
        )}
        {tab === 'settings' && <SettingsTab items={items} outfits={outfits} reload={reload} notify={notify} />}
      </main>

      {tab === 'closet' && (
        <button class="fab" onClick={openPicker} aria-label="Adicionar peça"><IconPlus /></button>
      )}

      <nav class="tabbar">
        {[
          ['looks', 'Looks', IconSparkle],
          ['closet', 'Armário', IconHanger],
          ['favorites', 'Favoritos', IconHeart],
          ['settings', 'Ajustes', IconSettings],
        ].map(([k, label, Icon]) => (
          <button key={k} class={'tab' + (tab === k ? ' on' : '')} onClick={() => { setTab(k); window.scrollTo(0, 0); }}>
            <Icon />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {screen?.name === 'review' && (
        <ReviewScreen key={screen.index} file={screen.files[screen.index]} index={screen.index}
          total={screen.files.length} notify={notify}
          onSave={async (item) => {
            await saveItem(item);
            notify('Peça salva no armário');
            next();
          }}
          onSkip={next} onClose={() => setScreen(null)} />
      )}
      {screen?.name === 'item' && itemMap.get(screen.id) && (
        <ItemScreen item={itemMap.get(screen.id)} onClose={() => setScreen(null)}
          onSave={async (it) => { await saveItem(it); notify('Alterações salvas'); setScreen(null); }}
          onUpdatePhoto={async (it, msg) => { await saveItem(it); notify(msg); }}
          onDelete={async (it) => { await deleteItem(it); notify('Peça excluída'); setScreen(null); }}
          onBuildAround={buildAround} />
      )}
      {screen?.name === 'result' && (
        <ResultScreen screen={screen} itemMap={itemMap} locked={lockedValid} onToggleLock={toggleLock}
          onClose={() => { genToken.current++; setScreen(null); }}
          onRegenerate={() => generate(screen.occasion)}
          onFavorite={toggleFavorite} onWear={wearOutfit} />
      )}

      {toast && (
        <div class="toast" key={toast.id} role="status" onClick={() => setToast(null)}>{toast.text}</div>
      )}
    </div>
  );

  function next() {
    setScreen((s) => (s && s.index + 1 < s.files.length ? { ...s, index: s.index + 1 } : null));
  }
}

// =====================================================================
function PageHeader({ title, sub }) {
  return (
    <header class="page-header">
      <h1>{title}</h1>
      {sub && <p class="subtitle">{sub}</p>}
    </header>
  );
}

function Empty({ title, text, action, onAction }) {
  return (
    <div class="empty">
      <div class="empty-icon"><IconHanger width="34" height="34" /></div>
      <h3>{title}</h3>
      <p>{text}</p>
      {action && <button class="btn primary" onClick={onAction}><IconCamera /> {action}</button>}
    </div>
  );
}

// ---------- Looks ----------
function LooksTab({ items, itemMap, locked, onUnlock, onClearLocks, onGenerate, onAdd, outfits, onOpenOutfit }) {
  const recent = outfits.slice(-6).reverse().filter((o) => o.itemIds.some((id) => itemMap.has(id)));
  return (
    <>
      <PageHeader title="O que vamos vestir hoje?" sub={`${greeting()}! Escolha a ocasião e a stylist monta o look pensando no ${SEASONS[currentSeason()].toLowerCase()}.`} />

      {items.length === 0 && (
        <Empty title="Seu armário está vazio" text="Fotografe a frente e as costas de algumas peças (parte de cima, de baixo e sapatos) e a stylist começa a montar looks para você."
          action="Adicionar primeira peça" onAction={onAdd} />
      )}

      {locked.length > 0 && (
        <div class="locked-bar">
          <div class="locked-head">
            <span><IconLock width="16" height="16" /> Montar ao redor de</span>
            <button class="link" onClick={onClearLocks}>limpar</button>
          </div>
          <div class="locked-list">
            {locked.map((id) => (
              <button key={id} class="locked-chip" onClick={() => onUnlock(id)}>
                <img src={imgUrl(itemMap.get(id))} alt="" />
                <span>{itemMap.get(id).name}</span>
                <IconX width="14" height="14" />
              </button>
            ))}
          </div>
        </div>
      )}

      {items.length > 0 && (
        <section class="occasions">
          {Object.entries(OCCASIONS).map(([k, o]) => {
            const Icon = OCCASION_ICONS[k];
            return (
            <button key={k} class="occasion" style={{ '--tone': o.tone }} onClick={() => onGenerate(k)}>
              <span class="occ-icon"><Icon width="22" height="22" /></span>
              <span class="occ-text">
                <strong>{o.label}</strong>
                <small>{o.sub}</small>
              </span>
              <span class="occ-go"><IconSparkle width="20" height="20" /></span>
            </button>
            );
          })}
        </section>
      )}

      {recent.length > 0 && (
        <section>
          <h2 class="section-title">Looks recentes</h2>
          <div class="hscroll">
            {recent.map((o) => (
              <button key={o.id} class="mini-look" onClick={() => onOpenOutfit(o)}>
                <Collage ids={o.itemIds} itemMap={itemMap} />
                <span>{o.title}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

function Collage({ ids, itemMap }) {
  const list = sortLook(ids.map((id) => itemMap.get(id)).filter(Boolean)).slice(0, 4);
  return (
    <div class={'collage n' + list.length}>
      {list.map((it) => <img key={it.id} src={imgUrl(it)} alt="" loading="lazy" />)}
    </div>
  );
}

// ---------- Closet ----------
function ClosetTab({ items, onAdd, onOpen }) {
  const [filter, setFilter] = useState('all');
  const shown = filter === 'all' ? items : items.filter((i) => i.category === filter);
  const missing = items.filter(needsBack).length;
  return (
    <>
      <PageHeader title="Meu armário" sub={items.length ? `${items.length} ${items.length === 1 ? 'peça' : 'peças'}${missing ? ` · ${missing} sem foto das costas` : ''}` : null} />
      {items.length === 0 ? (
        <Empty title="Nada por aqui ainda" text="Estenda a peça num fundo liso, com boa luz, e fotografe a frente e depois as costas. A IA identifica tipo, cor e estilo para você."
          action="Adicionar peça" onAction={onAdd} />
      ) : (
        <>
          <div class="chips scroll">
            {CATEGORY_FILTERS.map(([k, label]) => {
              const n = k === 'all' ? items.length : items.filter((i) => i.category === k).length;
              return (
                <button key={k} class={'chip' + (filter === k ? ' on' : '')} onClick={() => setFilter(k)}>
                  {label} <em>{n}</em>
                </button>
              );
            })}
          </div>
          {shown.length === 0 ? (
            <p class="muted center pad">Nenhuma peça nesta categoria.</p>
          ) : (
            <div class="masonry">
              {shown.map((it) => (
                <button key={it.id} class="card" onClick={() => onOpen(it)}>
                  <span class="card-photo">
                    <img src={imgUrl(it)} alt={it.name} loading="lazy" />
                    {needsBack(it) && <span class="card-flag">Falta costas</span>}
                  </span>
                  <span class="card-meta">
                    <i class="dot" style={{ background: it.colorHex }} />
                    {it.name}
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}

// ---------- Favorites ----------
function FavoritesTab({ outfits, itemMap, onOpen }) {
  const favs = outfits.filter((o) => o.favorite).reverse();
  return (
    <>
      <PageHeader title="Favoritos" sub={favs.length ? `${favs.length} ${favs.length === 1 ? 'look salvo' : 'looks salvos'}` : null} />
      {favs.length === 0 ? (
        <div class="empty">
          <div class="empty-icon"><IconHeart width="32" height="32" /></div>
          <h3>Nenhum favorito ainda</h3>
          <p>Quando um look ficar perfeito, toque no coração para guardar aqui.</p>
        </div>
      ) : (
        <div class="fav-grid">
          {favs.map((o) => (
            <button key={o.id} class="fav" onClick={() => onOpen(o)}>
              <Collage ids={o.itemIds} itemMap={itemMap} />
              <strong>{o.title}</strong>
              <small>{OCCASIONS[o.occasion].label}</small>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

// ---------- Item form ----------
function Chips({ options, value, multi, onChange }) {
  const toggle = (k) => {
    if (!multi) return onChange(k);
    onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k]);
  };
  return (
    <div class="chips wrap">
      {Object.entries(options).map(([k, label]) => {
        const on = multi ? value.includes(k) : value === k;
        return (
          <button type="button" key={k} class={'chip' + (on ? ' on' : '')} onClick={() => toggle(k)}>
            {typeof label === 'string' ? label : label.label}
          </button>
        );
      })}
    </div>
  );
}

function ItemForm({ form, setForm }) {
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <div class="form">
      <label class="field">
        <span>Nome da peça</span>
        <input value={form.name} placeholder="Ex.: Camisa de linho branca" onInput={(e) => set('name')(e.target.value)} />
      </label>
      <div class="field">
        <span>Tipo</span>
        <Chips options={CATEGORIES} value={form.category} onChange={set('category')} />
      </div>
      <div class="field row">
        <label class="grow">
          <span>Cor</span>
          <input value={form.colorName} onInput={(e) => set('colorName')(e.target.value)} />
        </label>
        <label class="swatch" style={{ background: form.colorHex }}>
          <input type="color" value={form.colorHex} onInput={(e) => set('colorHex')(e.target.value)} aria-label="Escolher cor" />
        </label>
      </div>
      <label class="field">
        <span>Estampa</span>
        <input value={form.pattern} placeholder="liso, listrado, floral…" onInput={(e) => set('pattern')(e.target.value)} />
      </label>
      <label class="field">
        <span>Detalhes (frente e costas)</span>
        <textarea rows="2" value={form.details || ''} placeholder="Ex.: decote V na frente, costas com amarração"
          onInput={(e) => set('details')(e.target.value)} />
      </label>
      <div class="field">
        <span>Estilo</span>
        <Chips options={STYLES} value={form.styles} multi onChange={set('styles')} />
      </div>
      <div class="field">
        <span>Estação</span>
        <Chips options={SEASONS} value={form.seasons} multi onChange={set('seasons')} />
      </div>
      <div class="field">
        <span>Combina com</span>
        <Chips options={OCCASIONS} value={form.occasions} multi onChange={set('occasions')} />
      </div>
    </div>
  );
}

function formErrors(form) {
  if (!form.name.trim()) return 'Dê um nome para a peça.';
  if (!form.occasions.length) return 'Escolha pelo menos uma ocasião.';
  return null;
}

// ---------- Front / back photo viewer ----------
function SideSwitch({ side, setSide, backMissing }) {
  return (
    <div class="seg" role="tablist" aria-label="Lado da peça">
      {[['front', 'Frente'], ['back', 'Costas']].map(([k, label]) => (
        <button key={k} role="tab" aria-selected={side === k} class={side === k ? 'on' : ''} onClick={() => setSide(k)}>
          {label}
          {k === 'back' && backMissing && <i class="seg-dot" aria-label="falta foto" />}
        </button>
      ))}
    </div>
  );
}

// Compress, then (if on) remove the background so the photo looks like a catalog shot.
// Keeps the original so she can switch back. onStep shows progress text.
async function preparePhoto(file, onShow, onStep) {
  const { blob, color } = await compressPhoto(file);
  const original = { blob, url: URL.createObjectURL(blob) };
  onShow?.({ ...original, other: null, cut: false });
  if (!cutoutEnabled()) return { photo: { ...original, other: null, cut: false }, color };
  try {
    onStep?.('Removendo o fundo…');
    const res = await catalogPhoto(blob, onStep);
    if (!res) return { photo: { ...original, other: null, cut: false }, color, note: 'Não achei a peça com clareza para tirar o fundo. Mantive a foto original.' };
    const cut = { blob: res.blob, url: URL.createObjectURL(res.blob) };
    return { photo: { ...cut, other: original, cut: true }, color: res.color };
  } catch (e) {
    console.warn('cutout failed', e);
    return { photo: { ...original, other: null, cut: false }, color, note: 'Não consegui tirar o fundo desta foto. Mantive a original.' };
  } finally {
    onStep?.('');
  }
}

const swapPhoto = (p) => (p?.other ? { ...p.other, other: { blob: p.blob, url: p.url }, cut: !p.cut } : p);
const revokePhoto = (p) => { if (p) { URL.revokeObjectURL(p.url); if (p.other) URL.revokeObjectURL(p.other.url); } };

function PhotoSides({ frontUrl, backUrl, side, setSide, onPickBack, onPickFront, overlay, backHint, extra }) {
  const backRef = useRef();
  const frontRef = useRef();
  const pick = (ref) => ref.current?.click();
  const onFile = (cb) => (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) cb(f);
  };
  const showingBack = side === 'back';
  return (
    <div class="photo-sides">
      <SideSwitch side={side} setSide={setSide} backMissing={!backUrl} />
      <div class="photo">
        {showingBack && !backUrl ? (
          <button class="photo-empty" onClick={() => pick(backRef)}>
            <span class="photo-empty-icon"><IconCamera width="28" height="28" /></span>
            <strong>Adicionar foto das costas</strong>
            <small>{backHint || 'Vire a peça do avesso e fotografe no mesmo fundo.'}</small>
          </button>
        ) : (showingBack ? backUrl : frontUrl) ? (
          <img src={showingBack ? backUrl : frontUrl} alt={showingBack ? 'Costas da peça' : 'Frente da peça'} />
        ) : (
          <div class="shimmer" />
        )}
        {overlay}
      </div>
      {(((showingBack && backUrl && onPickBack) || (!showingBack && frontUrl && onPickFront)) || extra) && (
        <div class="photo-links">
          {extra}
          {((showingBack && backUrl && onPickBack) || (!showingBack && frontUrl && onPickFront)) && (
            <button class="link photo-replace" onClick={() => pick(showingBack ? backRef : frontRef)}>
              Trocar foto {showingBack ? 'das costas' : 'da frente'}
            </button>
          )}
        </div>
      )}
      <input ref={backRef} type="file" accept="image/*" hidden onChange={onFile((f) => onPickBack?.(f))} />
      <input ref={frontRef} type="file" accept="image/*" hidden onChange={onFile((f) => onPickFront?.(f))} />
    </div>
  );
}

// ---------- Review (new piece) ----------
function ReviewScreen({ file, index, total, onSave, onSkip, onClose, notify }) {
  const [photo, setPhoto] = useState(null); // {blob,url}
  const [back, setBack] = useState(null); // {blob,url}
  const [side, setSide] = useState('front');
  const [form, setForm] = useState(null);
  const [status, setStatus] = useState('loading'); // loading | analyzing | ready
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const touched = useRef(new Set()); // fields she edited by hand: the AI never overwrites them
  const setFormByUser = (fn) =>
    setForm((prev) => {
      const next = fn(prev);
      for (const k of Object.keys(next)) if (next[k] !== prev[k]) touched.current.add(k);
      return next;
    });

  const [step, setStep] = useState('');
  const photoRef = useRef(null);
  const backRef2 = useRef(null);
  useEffect(() => { photoRef.current = photo; }, [photo]);
  useEffect(() => { backRef2.current = back; }, [back]);
  useEffect(() => () => { revokePhoto(photoRef.current); revokePhoto(backRef2.current); }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { photo: ready, color, note: cutNote } = await preparePhoto(file,
          (p) => alive && setPhoto(p), (t) => alive && setStep(t));
        if (!alive) return revokePhoto(ready);
        setPhoto(ready);
        if (cutNote) notify(cutNote);
        const blob = ready.blob;
        const base = {
          name: '', category: 'top', colorName: color.name, colorHex: color.hex, pattern: 'liso', details: '',
          styles: ['casual'], seasons: ['summer', 'mid_season'], occasions: ['casual'],
        };
        if (!aiEnabled()) {
          setForm(base);
          setNote('Preencha os detalhes. Ative a IA nos Ajustes para isso ser automático.');
          setStatus('ready');
          return;
        }
        setStatus('analyzing');
        try {
          const ai = await analyzePiece(blob);
          if (alive) { setForm({ ...base, ...ai }); setNote('A IA preencheu tudo. Confira e ajuste se quiser.'); }
        } catch (e) {
          if (alive) { setForm(base); setNote(e.message); }
        }
        if (alive) setStatus('ready');
      } catch (e) {
        notify(e.message);
        onSkip();
      }
    })();
    return () => { alive = false; };
  }, [file]);

  const pickBack = async (f) => {
    let ready;
    setSide('back');
    try {
      const out = await preparePhoto(f, (p) => setBack(p), setStep);
      ready = out.photo;
      if (out.note) notify(out.note);
    } catch (e) {
      return notify(e.message);
    }
    setBack(ready);
    const blob = ready.blob;
    if (!aiEnabled() || !photo) return;
    // look again with both sides
    setStatus('analyzing');
    try {
      const ai = await analyzePiece(photo.blob, blob);
      setForm((prev) => {
        const next = { ...prev };
        for (const [k, v] of Object.entries(ai)) if (!touched.current.has(k)) next[k] = v;
        return next;
      });
      setNote('A IA olhou a frente e as costas. Confira os detalhes.');
    } catch (e) {
      setNote(e.message);
    }
    setStatus('ready');
  };

  const isClothing = form && CLOTHING.has(form.category);
  const save = async () => {
    const err = formErrors(form);
    if (err) return notify(err);
    if (isClothing && !back && !confirm('Salvar sem a foto das costas? Você pode adicionar depois.')) {
      setSide('back');
      return;
    }
    setSaving(true);
    await onSave({
      id: db.uid(), createdAt: Date.now(), image: photo.blob, imageBack: back?.blob || null,
      ...form, name: form.name.trim(), timesWorn: 0, lastWornAt: null,
    });
  };
  const discard = () => {
    if (confirm('Descartar esta foto?')) onSkip();
  };
  const close = () => {
    const left = total - index;
    if (confirm(left > 1 ? `Sair? As ${left} fotos que faltam não serão salvas.` : 'Sair sem salvar esta peça?')) onClose();
  };

  return (
    <div class="screen">
      <div class="topbar">
        <button class="icon-btn" onClick={close} aria-label="Fechar"><IconX /></button>
        <span class="topbar-title">{total > 1 ? `Nova peça ${index + 1} de ${total}` : 'Nova peça'}</span>
        <span class="icon-btn ghost" />
      </div>
      <div class="screen-body">
        <PhotoSides frontUrl={photo?.url} backUrl={back?.url} side={side} setSide={setSide}
          onPickBack={pickBack}
          extra={!step && (side === 'back' ? back : photo)?.other && (
            <button class="link" onClick={() => (side === 'back' ? setBack(swapPhoto) : setPhoto(swapPhoto))}>
              {(side === 'back' ? back : photo).cut ? 'Usar foto original' : 'Usar sem fundo'}
            </button>
          )}
          overlay={(step || status === 'analyzing') && (
            <div class="photo-overlay" role="status"><span class="pulse"><IconSparkle /></span>
              {step || (back ? 'Olhando frente e costas…' : 'Analisando a peça…')}</div>
          )} />
        {form && status !== 'loading' && !(status === 'analyzing' && !back) && (
          <>
            {isClothing && !back ? (
              <button class="note action" onClick={() => setSide('back')}>
                <IconFlip width="20" height="20" />
                <span><b>Falta a foto das costas.</b> Toque em “Costas” acima para fotografar.</span>
              </button>
            ) : (
              note && <p class="note">{note}</p>
            )}
            <ItemForm form={form} setForm={setFormByUser} />
          </>
        )}
      </div>
      {form && status !== 'loading' && !(status === 'analyzing' && !back) && (
        <div class="actionbar">
          <button class="btn ghost" onClick={discard}>Descartar</button>
          <button class="btn primary grow" disabled={saving || status === 'analyzing' || !!step} onClick={save}>
            {saving ? 'Salvando…' : total > 1 && index + 1 < total ? 'Salvar e próxima' : 'Salvar peça'}
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- Item detail ----------
function ItemScreen({ item, onClose, onSave, onUpdatePhoto, onDelete, onBuildAround }) {
  const pickFields = (it) => ({
    name: it.name, category: it.category, colorName: it.colorName, colorHex: it.colorHex,
    pattern: it.pattern || '', details: it.details || '', styles: it.styles, seasons: it.seasons, occasions: it.occasions,
  });
  const [form, setForm] = useState(pickFields(item));
  const [side, setSide] = useState('front');
  const dirty = JSON.stringify(form) !== JSON.stringify(pickFields(item));
  const save = () => {
    const err = formErrors(form);
    if (err) return alert(err);
    onSave({ ...item, ...form, name: form.name.trim() });
  };
  const [looking, setLooking] = useState(false);
  const [step, setStep] = useState('');
  const replace = (key, msg) => async (f) => {
    let out;
    try {
      out = await preparePhoto(f, null, setStep);
    } catch (e) {
      return alert(e.message);
    }
    revokePhoto(out.photo); // the item keeps the blob; the screen uses its own URLs
    let next = { ...item, [key]: out.photo.blob, updatedAt: Date.now() };
    await onUpdatePhoto(next, out.note || msg);
    if (!aiEnabled()) return;
    // the AI re-reads both sides and notes the details (other fields stay as they are)
    setLooking(true);
    try {
      const ai = await analyzePiece(next.image, next.imageBack);
      if (ai.details && ai.details !== next.details) {
        next = { ...next, details: ai.details };
        setForm((f2) => ({ ...f2, details: ai.details }));
        await onUpdatePhoto(next, 'A IA anotou os detalhes de frente e costas.');
      }
    } catch (e) {
      alert(e.message);
    }
    setLooking(false);
  };
  const removeBg = async () => {
    const key = side === 'back' ? 'imageBack' : 'image';
    setStep('Removendo o fundo…');
    try {
      const res = await catalogPhoto(item[key], setStep);
      if (!res) return alert('Não achei a peça com clareza para tirar o fundo.');
      await onUpdatePhoto({ ...item, [key]: res.blob, updatedAt: Date.now() }, 'Fundo removido');
    } catch (e) {
      console.warn(e);
      alert('Não consegui tirar o fundo desta foto.');
    } finally {
      setStep('');
    }
  };
  return (
    <div class="screen">
      <div class="topbar">
        <button class="icon-btn" onClick={onClose} aria-label="Voltar"><IconBack /></button>
        <span class="topbar-title">{CATEGORIES[item.category]}</span>
        <button class="icon-btn" aria-label="Excluir peça"
          onClick={() => confirm('Excluir esta peça do armário?') && onDelete(item)}><IconTrash /></button>
      </div>
      <div class="screen-body">
        <PhotoSides frontUrl={imgUrl(item, 'front')} backUrl={item.imageBack ? imgUrl(item, 'back') : null}
          side={side} setSide={setSide}
          onPickBack={replace('imageBack', item.imageBack ? 'Foto das costas trocada' : 'Foto das costas adicionada')}
          onPickFront={replace('image', 'Foto da frente trocada')}
          extra={!step && !looking && (side === 'front' || item.imageBack) && (
            <button class="link" onClick={removeBg}>Remover fundo</button>
          )}
          overlay={(step || looking) && (
            <div class="photo-overlay" role="status"><span class="pulse"><IconSparkle /></span>{step || 'Olhando frente e costas…'}</div>
          )} />
        <p class="stat">
          {item.timesWorn ? `Usada ${item.timesWorn} ${item.timesWorn === 1 ? 'vez' : 'vezes'}` : 'Ainda não usada em um look'}
        </p>
        <ItemForm form={form} setForm={setForm} />
      </div>
      <div class="actionbar">
        {dirty ? (
          <button class="btn primary grow" onClick={save}>Salvar alterações</button>
        ) : (
          <button class="btn primary grow" onClick={() => onBuildAround(item)}>
            <IconSparkle width="18" height="18" /> Montar look com esta peça
          </button>
        )}
      </div>
    </div>
  );
}

// ---------- Result ----------
const WAIT_LINES = ['Olhando seu armário…', 'Combinando cores e texturas…', 'Pensando na ocasião…', 'Escrevendo a dica da stylist…'];

function ResultScreen({ screen, itemMap, locked, onToggleLock, onClose, onRegenerate, onFavorite, onWear }) {
  const { occasion, outfit, loading } = screen;
  const [side, setSide] = useState('front');
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (!loading) return;
    setWait(0);
    const t = setInterval(() => setWait((w) => (w + 1) % WAIT_LINES.length), 2600);
    return () => clearInterval(t);
  }, [loading]);
  const pieces = outfit ? sortLook(outfit.itemIds.map((id) => itemMap.get(id)).filter(Boolean)) : [];
  const anyMissing = pieces.some(needsBack);
  return (
    <div class="screen">
      <div class="topbar">
        <button class="icon-btn" onClick={onClose} aria-label="Voltar"><IconBack /></button>
        <span class="topbar-title">{OCCASIONS[occasion].label}</span>
        <span class="icon-btn ghost" />
      </div>
      <div class="screen-body has-float">
        {loading || !outfit ? (
          <div class="loading-look" aria-busy="true">
            <div class="look-grid">
              <div class="tile big shimmer" /><div class="tile big shimmer" />
              <div class="tile shimmer" /><div class="tile shimmer" />
            </div>
            <p class="loading-text" role="status"><span class="pulse"><IconSparkle /></span>{WAIT_LINES[wait]}</p>
          </div>
        ) : (
          <>
            <h2 class="look-title">{outfit.title}</h2>
            <div class={'look-grid' + (side === 'back' ? ' show-back' : '')}>
              {pieces.map((it, i) => {
                const isLocked = locked.includes(it.id);
                const missingBack = needsBack(it);
                return (
                  <button key={it.id} class={'tile flip' + (CLOTHING.has(it.category) ? ' big' : '') + (isLocked ? ' locked' : '')}
                    style={{ '--i': i }} onClick={() => onToggleLock(it.id)}
                    aria-label={`${isLocked ? 'Destravar' : 'Travar'} ${it.name}`} aria-pressed={isLocked}>
                    <span class="flip-inner">
                      <span class="face front">
                        <img class="face-bg" src={imgUrl(it, 'front')} alt="" aria-hidden="true" />
                        <img src={imgUrl(it, 'front')} alt="" />
                      </span>
                      <span class={'face back' + (missingBack ? ' missing' : '')}>
                        <img class="face-bg" src={imgUrl(it, 'back')} alt="" aria-hidden="true" />
                        <img src={imgUrl(it, 'back')} alt="" />
                        {missingBack && <span class="face-note">Sem foto das costas</span>}
                      </span>
                    </span>
                    <span class="lock-badge"><IconLock open={!isLocked} width="15" height="15" /></span>
                    <span class="tile-name">{it.name}</span>
                  </button>
                );
              })}
            </div>
            <p class="hint"><IconLock width="14" height="14" /> Toque numa peça para fixá-la. Ao gerar outro look, ela continua.</p>
            <div class="why">
              <h3>Por que funciona</h3>
              <p>{outfit.reasoning}</p>
              {outfit.tip && (<><h3>Dica da stylist</h3><p>{outfit.tip}</p></>)}
            </div>
          </>
        )}
      </div>
      {outfit && !loading && (
        <div class="float-switch">
          <SideSwitch side={side} setSide={setSide} backMissing={anyMissing} />
        </div>
      )}
      <div class="actionbar">
        <button class={'act' + (outfit?.favorite ? ' on' : '')} disabled={!outfit || loading}
          onClick={() => onFavorite(outfit)} aria-pressed={!!outfit?.favorite}>
          <span class="round"><IconHeart filled={outfit?.favorite} /></span>
          <small>{outfit?.favorite ? 'Salvo' : 'Salvar'}</small>
        </button>
        <button class="btn primary grow" disabled={loading} onClick={() => { setSide('front'); onRegenerate(); }}>
          <IconRefresh width="18" height="18" /> Gerar outro
        </button>
        <button class={'act' + (outfit?.wornAt ? ' on' : '')} disabled={!outfit || loading || !!outfit?.wornAt}
          onClick={() => onWear(outfit)}>
          <span class="round"><IconCheck /></span>
          <small>{outfit?.wornAt ? 'Usado' : 'Vou usar'}</small>
        </button>
      </div>
    </div>
  );
}

// ---------- Settings ----------
function SettingsTab({ items, outfits, reload, notify }) {
  const [key, setKey] = useState(getApiKey());
  const [testing, setTesting] = useState(false);
  const [busy, setBusy] = useState(false);
  const importRef = useRef();
  const [cutout, setCutout] = useState(cutoutEnabled());
  const enabled = !!getApiKey();
  const detected = aiProvider(key.trim());

  const saveKey = async () => {
    setApiKey(key);
    if (!key.trim()) return notify('IA desativada.');
    setTesting(true);
    try {
      await testKey();
      notify('Tudo certo! A IA está ativada.');
    } catch (e) {
      notify(e.message);
    } finally {
      setTesting(false);
    }
  };

  const exportBackup = async () => {
    setBusy(true);
    try {
      const data = {
        app: 'meu-closet', version: 1, exportedAt: new Date().toISOString(),
        items: await Promise.all(items.map(async (i) => ({
          ...i,
          image: await blobToDataURL(i.image),
          imageBack: i.imageBack ? await blobToDataURL(i.imageBack) : null,
        }))),
        outfits,
      };
      const name = `meu-closet-backup-${new Date().toISOString().slice(0, 10)}.json`;
      const file = new File([JSON.stringify(data)], name, { type: 'application/json' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Backup Meu Closet' });
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(file);
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      }
    } catch (e) {
      if (e?.name !== 'AbortError') notify('Não consegui gerar o backup.');
    } finally {
      setBusy(false);
    }
  };

  const importBackup = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true);
    try {
      const data = await parseBackup(f);
      for (const i of data.items) {
        await db.put('items', {
          ...i,
          image: await dataURLToBlob(i.image),
          imageBack: i.imageBack ? await dataURLToBlob(i.imageBack) : null,
        });
      }
      for (const o of data.outfits) await db.put('outfits', o);
      await reload();
      notify(`Backup restaurado: ${data.items.length} peças.` + (data.skipped ? ` ${data.skipped} ${data.skipped === 1 ? 'ignorada por estar' : 'ignoradas por estarem'} com defeito.` : ''));
    } catch {
      notify('Esse arquivo não é um backup válido do Meu Closet.');
    } finally {
      setBusy(false);
    }
  };

  const wipe = async () => {
    if (!confirm('Apagar TODAS as peças e looks deste celular? Isso não pode ser desfeito.')) return;
    await db.clear('items');
    await db.clear('outfits');
    await reload();
    notify('Tudo apagado.');
  };

  return (
    <>
      <PageHeader title="Ajustes" />

      <section class="panel">
        <div class="panel-head">
          <h3>Stylist com IA</h3>
          <span class={'badge' + (enabled ? ' ok' : '')}>{enabled ? `Ativada · ${providerName()}` : 'Desativada'}</span>
        </div>
        <p class="muted">Com a IA, o app reconhece suas peças pela foto e cria looks com explicação. Sem ela, você preenche as peças à mão e os looks são montados por regras de combinação.</p>
        <label class="field">
          <span>Chave da IA (ChatGPT ou Claude)</span>
          <input type="password" autocomplete="off" autocapitalize="off" spellcheck={false} placeholder="Cole aqui a chave (começa com sk-)"
            value={key} onInput={(e) => setKey(e.target.value)} />
          {detected && <small class="field-hint">Chave do {providerName(detected)} reconhecida.</small>}
        </label>
        <button class="btn primary full" disabled={testing} onClick={saveKey}>{testing ? 'Testando…' : 'Salvar e testar'}</button>
        <details class="howto">
          <summary>Como conseguir a chave do ChatGPT</summary>
          <ol>
            <li>Acesse <b>platform.openai.com</b> e entre na sua conta.</li>
            <li>Em <b>Billing</b>, adicione créditos (US$ 5 já duram bastante).</li>
            <li>Em <b>API keys</b>, toque em <b>Create new secret key</b> e copie a chave.</li>
            <li>Cole aqui e toque em <b>Salvar e testar</b>.</li>
          </ol>
          <p class="muted">Também funciona com a chave do Claude (console.anthropic.com), que começa com sk-ant-.</p>
          <p class="muted">A chave fica guardada só neste celular. Dica: defina um limite de gastos mensal no próprio site.</p>
        </details>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h3>Fotos de catálogo</h3>
          <label class="switch">
            <input type="checkbox" role="switch" checked={cutout}
              onChange={(e) => { setCutoutEnabled(e.target.checked); setCutout(e.target.checked); }} />
            <span aria-hidden="true" />
            <span class="sr-only">Remover fundo automaticamente</span>
          </label>
        </div>
        <p class="muted">Remove o fundo de cada foto nova e deixa a peça centralizada, como num catálogo. Tudo acontece no próprio iPhone; as fotos não saem do celular. Na primeira vez, o app baixa o removedor (cerca de 55 MB, melhor no Wi-Fi).</p>
      </section>

      <section class="panel">
        <h3>Backup</h3>
        <p class="muted">Suas peças ficam salvas neste iPhone. Faça um backup de vez em quando e guarde no Arquivos ou iCloud.</p>
        <div class="row gap">
          <button class="btn grow" disabled={busy || !items.length} onClick={exportBackup}>Fazer backup</button>
          <button class="btn grow" disabled={busy} onClick={() => importRef.current.click()}>Restaurar</button>
        </div>
        <input ref={importRef} type="file" accept="application/json,.json" hidden onChange={importBackup} />
      </section>

      <section class="panel">
        <h3>Sobre</h3>
        <p class="muted">{items.length} peças · {outfits.filter((o) => o.favorite).length} looks favoritos</p>
        <button class="btn danger full" onClick={wipe}>Apagar todos os dados</button>
      </section>
      <p class="muted center small">Meu Closet · feito com carinho</p>
    </>
  );
}
