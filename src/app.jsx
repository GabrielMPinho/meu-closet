import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import * as db from './db.js';
import { compressPhoto, blobToDataURL, dataURLToBlob } from './image.js';
import { aiEnabled, analyzePiece, generateOutfitAI, getApiKey, setApiKey, testKey } from './ai.js';
import { completeLook, sanitizeLook, localText, isLookComplete } from './stylist.js';
import { CATEGORIES, CATEGORY_FILTERS, STYLES, SEASONS, OCCASIONS, currentSeason } from './constants.js';
import {
  IconSparkle, IconHanger, IconHeart, IconSettings, IconPlus, IconBack, IconRefresh,
  IconLock, IconCheck, IconTrash, IconX, IconCamera,
} from './icons.jsx';

// ---------- image urls ----------
const urlCache = new Map();
function imgUrl(item) {
  const k = item.id + ':' + (item.updatedAt || item.createdAt);
  let u = urlCache.get(k);
  if (!u) {
    u = URL.createObjectURL(item.image);
    urlCache.set(k, u);
  }
  return u;
}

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
    notify(next.favorite ? 'Look salvo nos favoritos ♥' : 'Removido dos favoritos');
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
    notify('Anotado! Você vai arrasar hoje ✨');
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
            notify('Peça salva no armário ✓');
            next();
          }}
          onSkip={next} onClose={() => setScreen(null)} />
      )}
      {screen?.name === 'item' && itemMap.get(screen.id) && (
        <ItemScreen item={itemMap.get(screen.id)} onClose={() => setScreen(null)}
          onSave={async (it) => { await saveItem(it); notify('Alterações salvas'); setScreen(null); }}
          onDelete={async (it) => { await deleteItem(it); notify('Peça excluída'); setScreen(null); }}
          onBuildAround={buildAround} />
      )}
      {screen?.name === 'result' && (
        <ResultScreen screen={screen} itemMap={itemMap} locked={lockedValid} onToggleLock={toggleLock}
          onClose={() => { genToken.current++; setScreen(null); }}
          onRegenerate={() => generate(screen.occasion)}
          onFavorite={toggleFavorite} onWear={wearOutfit} />
      )}

      {toast && <div class="toast" key={toast.id}>{toast.text}</div>}
    </div>
  );

  function next() {
    setScreen((s) => (s && s.index + 1 < s.files.length ? { ...s, index: s.index + 1 } : null));
  }
}

// =====================================================================
function PageHeader({ kicker, title, children }) {
  return (
    <header class="page-header">
      {kicker && <p class="kicker">{kicker}</p>}
      <h1>{title}</h1>
      {children}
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
      <PageHeader kicker={`${greeting()} ✦ ${SEASONS[currentSeason()]}`} title="O que vamos vestir hoje?" />

      {items.length === 0 && (
        <Empty title="Seu armário está vazio" text="Fotografe algumas peças (parte de cima, de baixo e sapatos) e a stylist começa a montar looks para você."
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
          {Object.entries(OCCASIONS).map(([k, o], i) => (
            <button key={k} class="occasion" style={{ '--tone': o.tone }} onClick={() => onGenerate(k)}>
              <span class="occ-num">0{i + 1}</span>
              <span class="occ-text">
                <strong>{o.label}</strong>
                <small>{o.sub}</small>
              </span>
              <span class="occ-go"><IconSparkle width="20" height="20" /></span>
            </button>
          ))}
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
  return (
    <>
      <PageHeader kicker={`${items.length} ${items.length === 1 ? 'peça' : 'peças'}`} title="Meu armário" />
      {items.length === 0 ? (
        <Empty title="Nada por aqui ainda" text="Tire uma foto da peça num fundo liso ou escolha da galeria. A IA identifica tipo, cor e estilo para você."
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
                  <img src={imgUrl(it)} alt={it.name} loading="lazy" />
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
      <PageHeader kicker="Looks salvos" title="Favoritos" />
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

// ---------- Review (new piece) ----------
function ReviewScreen({ file, index, total, onSave, onSkip, onClose, notify }) {
  const [photo, setPhoto] = useState(null); // {blob,url}
  const [form, setForm] = useState(null);
  const [status, setStatus] = useState('loading'); // loading | analyzing | ready
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    let url;
    (async () => {
      try {
        const { blob, color } = await compressPhoto(file);
        url = URL.createObjectURL(blob);
        if (!alive) return;
        setPhoto({ blob, url });
        const base = {
          name: '', category: 'top', colorName: color.name, colorHex: color.hex, pattern: 'liso',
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
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [file]);

  const save = async () => {
    const err = formErrors(form);
    if (err) return notify(err);
    setSaving(true);
    await onSave({
      id: db.uid(), createdAt: Date.now(), image: photo.blob, ...form, name: form.name.trim(),
      timesWorn: 0, lastWornAt: null,
    });
  };

  return (
    <div class="screen">
      <div class="topbar">
        <button class="icon-btn" onClick={onClose} aria-label="Fechar"><IconX /></button>
        <span class="topbar-title">{total > 1 ? `Nova peça ${index + 1} de ${total}` : 'Nova peça'}</span>
        <span class="icon-btn ghost" />
      </div>
      <div class="screen-body">
        <div class="photo">
          {photo ? <img src={photo.url} alt="" /> : <div class="shimmer" />}
          {status === 'analyzing' && (
            <div class="photo-overlay"><span class="pulse"><IconSparkle /></span>Analisando a peça…</div>
          )}
        </div>
        {status === 'ready' && form && (
          <>
            {note && <p class="note">{note}</p>}
            <ItemForm form={form} setForm={setForm} />
          </>
        )}
      </div>
      {status === 'ready' && form && (
        <div class="actionbar">
          <button class="btn ghost" onClick={onSkip}>Descartar</button>
          <button class="btn primary grow" disabled={saving} onClick={save}>
            {saving ? 'Salvando…' : total > 1 && index + 1 < total ? 'Salvar e próxima' : 'Salvar peça'}
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- Item detail ----------
function ItemScreen({ item, onClose, onSave, onDelete, onBuildAround }) {
  const [form, setForm] = useState({
    name: item.name, category: item.category, colorName: item.colorName, colorHex: item.colorHex,
    pattern: item.pattern || '', styles: item.styles, seasons: item.seasons, occasions: item.occasions,
  });
  const dirty = JSON.stringify(form) !== JSON.stringify({
    name: item.name, category: item.category, colorName: item.colorName, colorHex: item.colorHex,
    pattern: item.pattern || '', styles: item.styles, seasons: item.seasons, occasions: item.occasions,
  });
  const save = () => {
    const err = formErrors(form);
    if (err) return alert(err);
    onSave({ ...item, ...form, name: form.name.trim(), updatedAt: item.updatedAt || item.createdAt });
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
        <div class="photo"><img src={imgUrl(item)} alt={item.name} /></div>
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
function ResultScreen({ screen, itemMap, locked, onToggleLock, onClose, onRegenerate, onFavorite, onWear }) {
  const { occasion, outfit, loading } = screen;
  const pieces = outfit ? sortLook(outfit.itemIds.map((id) => itemMap.get(id)).filter(Boolean)) : [];
  const big = new Set(['top', 'bottom', 'one_piece', 'outerwear']);
  return (
    <div class="screen">
      <div class="topbar">
        <button class="icon-btn" onClick={onClose} aria-label="Voltar"><IconBack /></button>
        <span class="topbar-title">{OCCASIONS[occasion].label}</span>
        <span class="icon-btn ghost" />
      </div>
      <div class="screen-body">
        {loading || !outfit ? (
          <div class="loading-look">
            <div class="look-grid">
              <div class="tile big shimmer" /><div class="tile shimmer" />
              <div class="tile big shimmer" /><div class="tile shimmer" />
            </div>
            <p class="loading-text"><span class="pulse"><IconSparkle /></span>Sua stylist está montando o look…</p>
          </div>
        ) : (
          <>
            <h2 class="look-title">{outfit.title}</h2>
            <div class="look-grid">
              {pieces.map((it) => {
                const isLocked = locked.includes(it.id);
                return (
                  <button key={it.id} class={'tile' + (big.has(it.category) ? ' big' : '') + (isLocked ? ' locked' : '')}
                    onClick={() => onToggleLock(it.id)} aria-label={(isLocked ? 'Destravar ' : 'Travar ') + it.name}>
                    <img src={imgUrl(it)} alt="" />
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
      <div class="actionbar">
        <button class={'round' + (outfit?.favorite ? ' on' : '')} disabled={!outfit || loading}
          onClick={() => onFavorite(outfit)} aria-label="Favoritar">
          <IconHeart filled={outfit?.favorite} />
        </button>
        <button class="btn primary grow" disabled={loading} onClick={onRegenerate}>
          <IconRefresh width="18" height="18" /> Gerar outro
        </button>
        <button class={'round' + (outfit?.wornAt ? ' on' : '')} disabled={!outfit || loading || !!outfit?.wornAt}
          onClick={() => onWear(outfit)} aria-label="Vou usar este look">
          <IconCheck />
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
  const enabled = !!getApiKey();

  const saveKey = async () => {
    setApiKey(key);
    if (!key.trim()) return notify('IA desativada.');
    setTesting(true);
    try {
      await testKey();
      notify('Tudo certo! A IA está ativada ✨');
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
        items: await Promise.all(items.map(async (i) => ({ ...i, image: await blobToDataURL(i.image) }))),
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
      const data = JSON.parse(await f.text());
      if (data.app !== 'meu-closet') throw new Error();
      for (const i of data.items) await db.put('items', { ...i, image: await dataURLToBlob(i.image) });
      for (const o of data.outfits || []) await db.put('outfits', o);
      await reload();
      notify(`Backup restaurado: ${data.items.length} peças.`);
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
      <PageHeader kicker="Configurações" title="Ajustes" />

      <section class="panel">
        <div class="panel-head">
          <h3>Stylist com IA</h3>
          <span class={'badge' + (enabled ? ' ok' : '')}>{enabled ? 'Ativada' : 'Desativada'}</span>
        </div>
        <p class="muted">Com a IA, o app reconhece suas peças pela foto e cria looks com explicação. Sem ela, você preenche as peças à mão e os looks são montados por regras de combinação.</p>
        <label class="field">
          <span>Chave da IA (Anthropic)</span>
          <input type="password" autocomplete="off" placeholder="sk-ant-…" value={key} onInput={(e) => setKey(e.target.value)} />
        </label>
        <button class="btn primary full" disabled={testing} onClick={saveKey}>{testing ? 'Testando…' : 'Salvar e testar'}</button>
        <details class="howto">
          <summary>Como conseguir a chave (peça ajuda ao Gabriel)</summary>
          <ol>
            <li>Acesse <b>console.anthropic.com</b> e crie uma conta.</li>
            <li>Em <b>Billing</b>, adicione créditos (US$ 5 já duram bastante).</li>
            <li>Em <b>API Keys</b>, toque em <b>Create Key</b> e copie a chave.</li>
            <li>Cole aqui e toque em <b>Salvar e testar</b>.</li>
          </ol>
          <p class="muted">A chave fica guardada só neste celular. Dica: defina um limite de gastos mensal no próprio site.</p>
        </details>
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
      <p class="muted center small">Meu Closet · feito com carinho 💛</p>
    </>
  );
}
