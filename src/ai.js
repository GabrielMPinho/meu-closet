import { settings } from './db.js';
import { blobToBase64 } from './image.js';
import { CATEGORIES, STYLES, SEASONS, OCCASIONS } from './constants.js';

const CLAUDE_MODEL = 'claude-opus-5-5';
// Tried in order: if the account has no access to one, the next is used.
const GPT_MODELS = ['gpt-5.4-mini', 'gpt-5-mini', 'gpt-4.1-mini'];

export const getApiKey = () => settings.get('apiKey', '');
export const setApiKey = (k) => {
  settings.set('apiKey', k.trim());
  settings.set('gptModel', null);
};
export const aiEnabled = () => !!getApiKey();
/** 'claude' | 'gpt' | null — decided by the key's format. */
export function aiProvider(key = getApiKey()) {
  if (!key) return null;
  return key.startsWith('sk-ant-') ? 'claude' : 'gpt';
}
export const providerName = (p = aiProvider()) => (p === 'claude' ? 'Claude' : p === 'gpt' ? 'ChatGPT' : '');

// ---------------- Claude ----------------
function claudeError(Anthropic, err) {
  if (err instanceof Anthropic.AuthenticationError) return 'A chave da IA não é válida. Confira nos Ajustes.';
  if (err instanceof Anthropic.PermissionDeniedError) return 'A chave da IA não tem permissão. Confira nos Ajustes.';
  if (err instanceof Anthropic.RateLimitError) return 'Muitos pedidos seguidos. Espere um minutinho e tente de novo.';
  if (err instanceof Anthropic.BadRequestError && /credit|balance|billing/i.test(err.message))
    return 'Os créditos da IA acabaram. Dá para recarregar no site da Anthropic.';
  if (err instanceof Anthropic.APIConnectionError) return 'Sem internet no momento. Tente de novo.';
  if (err instanceof Anthropic.APIError) return 'A IA está indisponível agora. Tente de novo em instantes.';
  return err?.message || 'Algo deu errado.';
}

async function askClaude({ system, parts, schema, effort }) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk'); // loaded only when used
  const client = new Anthropic({
    apiKey: getApiKey(), dangerouslyAllowBrowser: true, maxRetries: 2, timeout: 120000,
  });
  const content = parts.map((p) =>
    p.type === 'image'
      ? { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.data } }
      : { type: 'text', text: p.text }
  );
  const base = {
    model: CLAUDE_MODEL,
    max_tokens: 8000,
    system,
    output_config: { effort, format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content }],
  };
  let res;
  try {
    try {
      // Server-side fallback: if the request is declined, the API retries on another model.
      res = await client.beta.messages.create({ ...base, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
    } catch (e) {
      if (!(e instanceof Anthropic.BadRequestError) || !/fallback|beta/i.test(e.message)) throw e;
      res = await client.messages.create(base);
    }
  } catch (e) {
    throw new Error(claudeError(Anthropic, e));
  }
  if (res.stop_reason === 'refusal') throw new Error('A IA não conseguiu analisar isso. Tente outra foto.');
  if (res.stop_reason === 'max_tokens') throw new Error('A resposta da IA veio incompleta. Tente de novo.');
  return res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}

// ---------------- ChatGPT ----------------
function gptError(OpenAI, err) {
  if (err instanceof OpenAI.AuthenticationError) return 'A chave do ChatGPT não é válida. Confira nos Ajustes.';
  if (err instanceof OpenAI.PermissionDeniedError) return 'A chave do ChatGPT não tem permissão. Confira nos Ajustes.';
  if (err instanceof OpenAI.RateLimitError)
    return /quota|billing|credit/i.test(err.message)
      ? 'Os créditos do ChatGPT acabaram. Dá para recarregar em platform.openai.com.'
      : 'Muitos pedidos seguidos. Espere um minutinho e tente de novo.';
  if (err instanceof OpenAI.APIConnectionError) return 'Sem internet no momento. Tente de novo.';
  if (err instanceof OpenAI.APIError) return 'O ChatGPT está indisponível agora. Tente de novo em instantes.';
  return err?.message || 'Algo deu errado.';
}

async function askGPT({ system, parts, schema, effort }) {
  const { default: OpenAI } = await import('openai'); // loaded only when used
  const client = new OpenAI({
    apiKey: getApiKey(), dangerouslyAllowBrowser: true, maxRetries: 2, timeout: 120000,
  });
  const content = parts.map((p) =>
    p.type === 'image'
      ? { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${p.data}`, detail: 'high' } }
      : { type: 'text', text: p.text }
  );
  const saved = settings.get('gptModel', null);
  const models = saved ? [saved, ...GPT_MODELS.filter((m) => m !== saved)] : GPT_MODELS;
  let lastErr;
  for (const model of models) {
    try {
      const res = await client.chat.completions.create({
        model,
        max_completion_tokens: 8000,
        ...(model.startsWith('gpt-5') ? { reasoning_effort: effort === 'medium' ? 'medium' : 'low' } : {}),
        response_format: { type: 'json_schema', json_schema: { name: 'resposta', strict: true, schema } },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content },
        ],
      });
      settings.set('gptModel', model);
      const choice = res.choices[0];
      if (choice.message.refusal) throw new Error('A IA não conseguiu analisar isso. Tente outra foto.');
      if (choice.finish_reason === 'length') throw new Error('A resposta da IA veio incompleta. Tente de novo.');
      return choice.message.content || '';
    } catch (e) {
      lastErr = e;
      // model not available for this account: try the next one
      if (e instanceof OpenAI.NotFoundError || (e instanceof OpenAI.BadRequestError && /model/i.test(e.message))) continue;
      if (e instanceof OpenAI.APIError || e instanceof OpenAI.APIConnectionError) throw new Error(gptError(OpenAI, e));
      throw e;
    }
  }
  throw new Error(gptError(OpenAI, lastErr));
}

/** One structured-output request to whichever AI the key belongs to. Returns parsed JSON. */
async function askJSON({ system, parts, schema, effort = 'low' }) {
  const text = aiProvider() === 'claude'
    ? await askClaude({ system, parts, schema, effort })
    : await askGPT({ system, parts, schema, effort });
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('A IA respondeu num formato inesperado. Tente de novo.');
  }
}

export async function testKey() {
  const out = await askJSON({
    system: 'Responda apenas com o JSON pedido.',
    parts: [{ type: 'text', text: 'Diga ok.' }],
    schema: {
      type: 'object',
      properties: { ok: { type: 'boolean' } },
      required: ['ok'],
      additionalProperties: false,
    },
  });
  return !!out.ok;
}

// ---------------- Piece analysis ----------------
const ITEM_SCHEMA = {
  type: 'object',
  properties: {
    is_clothing: { type: 'boolean' },
    category: { type: 'string', enum: Object.keys(CATEGORIES) },
    name: { type: 'string' },
    color_name: { type: 'string' },
    color_hex: { type: 'string' },
    pattern: { type: 'string' },
    details: { type: 'string' },
    styles: { type: 'array', items: { type: 'string', enum: Object.keys(STYLES) } },
    seasons: { type: 'array', items: { type: 'string', enum: Object.keys(SEASONS) } },
    occasions: { type: 'array', items: { type: 'string', enum: Object.keys(OCCASIONS) } },
  },
  required: ['is_clothing', 'category', 'name', 'color_name', 'color_hex', 'pattern', 'details', 'styles', 'seasons', 'occasions'],
  additionalProperties: false,
};

const ITEM_SYSTEM = `Você é uma stylist profissional que cataloga guarda-roupas femininos. Você recebe a foto da FRENTE de UMA peça (roupa, sapato ou acessório) e, quando houver, também a foto das COSTAS da mesma peça. Preencha a ficha dela em português do Brasil.

Como preencher:
- Use as duas fotos juntas. As costas mostram o que a frente esconde: decote ou recorte nas costas, zíper, botões, amarração, laço, transparência, estampa ou bordado atrás, bolsos traseiros, comprimento diferente.
- Se aparecerem várias peças, descreva a mais central e destacada. Se a foto não mostrar roupa, sapato ou acessório, marque is_clothing como false.
- category: top (blusas, camisas, camisetas, tops, regatas), bottom (calças, saias, shorts, bermudas), one_piece (vestidos, macacões, macaquinhos), outerwear (blazers, jaquetas, casacos, cardigãs, coletes), shoes (qualquer calçado), accessory (bolsas, cintos, colares, brincos, óculos, lenços, chapéus, relógios).
- name: nome curto e específico, como numa loja. Ex.: "Camisa de linho branca", "Calça jeans reta clara", "Scarpin nude", "Bolsa transversal caramelo".
- color_name: a cor predominante da peça (ignore o fundo), em português. color_hex: hexadecimal aproximado dessa cor, no formato #RRGGBB.
- pattern: "liso", "listrado", "xadrez", "floral", "poá", "animal print", "estampado" etc.
- details: uma frase curta com os detalhes que importam na hora de montar um look, citando frente e costas. Ex.: "Decote V na frente e costas nuas com amarração", "Bolsos traseiros com pesponto", "Zíper invisível nas costas". Se não houver nada especial, escreva "Sem detalhes especiais".
- styles: de 1 a 3 estilos que descrevem a peça.
- seasons: em quais estações a peça funciona bem no clima brasileiro (pode ser mais de uma).
- occasions: em quais destas ocasiões a peça cabe bem: casual (sair com amigos, passeios, bares, cinema), work (ambiente profissional), event (jantares, festas, eventos formais ou noturnos). Seja generosa: uma peça versátil pode ter as três.`;

/** front is required; back is optional (Blob or null). */
export async function analyzePiece(front, back = null) {
  const parts = [{ type: 'text', text: 'Foto 1: FRENTE da peça.' }, { type: 'image', data: await blobToBase64(front) }];
  if (back) parts.push({ type: 'text', text: 'Foto 2: COSTAS da mesma peça.' }, { type: 'image', data: await blobToBase64(back) });
  parts.push({ type: 'text', text: back ? 'Preencha a ficha desta peça usando as duas fotos.' : 'Preencha a ficha desta peça. Não há foto das costas.' });
  const out = await askJSON({ system: ITEM_SYSTEM, parts, schema: ITEM_SCHEMA });
  if (!out.is_clothing) throw new Error('Não encontrei uma peça de roupa nessa foto. Você pode preencher à mão.');
  return {
    category: out.category,
    name: out.name,
    colorName: out.color_name,
    colorHex: /^#[0-9a-f]{6}$/i.test(out.color_hex) ? out.color_hex : '#cccccc',
    pattern: out.pattern,
    details: out.details,
    styles: out.styles.length ? out.styles : ['casual'],
    seasons: out.seasons.length ? out.seasons : Object.keys(SEASONS),
    occasions: out.occasions.length ? out.occasions : ['casual'],
  };
}

// ---------------- Look generation ----------------
const OUTFIT_SCHEMA = {
  type: 'object',
  properties: {
    item_ids: { type: 'array', items: { type: 'string' } },
    title: { type: 'string' },
    reasoning: { type: 'string' },
    tip: { type: 'string' },
  },
  required: ['item_ids', 'title', 'reasoning', 'tip'],
  additionalProperties: false,
};

const OUTFIT_SYSTEM = `Você é a personal stylist dela: calorosa, moderna e com olhar de editorial de moda. Você monta UM look completo usando somente as peças do guarda-roupa que ela te envia, sempre pelo id.

Regras do look:
- Use uma peça única (one_piece) OU uma parte de cima (top) + uma parte de baixo (bottom). Nunca as duas coisas juntas.
- Inclua 1 sapato (shoes) se existir algum no guarda-roupa.
- Casaco (outerwear) é opcional: use quando combinar com a estação e a ocasião.
- De 0 a 2 acessórios (accessory).
- Todas as peças em "pecas_fixas" precisam estar no look, e o resto é montado ao redor delas.
- Não repita nenhuma combinação de "looks_recentes". Busque variedade.
- Prefira peças adequadas à ocasião e à estação atual. Se faltar opção ideal, use a melhor disponível.
- Pense em harmonia de cores, proporção, texturas e no nível de formalidade da ocasião.
- Considere o look visto de frente E de costas: use os "detalhes" das peças (decote nas costas, amarração, bolsos, zíper). Se uma peça tem detalhe bonito nas costas, valorize-o (ex.: cabelo preso, casaco que não esconda).

Textos (em português do Brasil, falando direto com ela, usando "você"):
- title: nome criativo e curto para o look (até 5 palavras).
- reasoning: 2 ou 3 frases explicando por que essa combinação funciona, de frente e de costas.
- tip: uma dica prática de styling (como usar uma peça, cabelo, maquiagem ou um detalhe que eleva o look).`;

export async function generateOutfitAI({ items, occasion, season, lockedIds, recent }) {
  const pieces = items.map((i) => ({
    id: i.id,
    tipo: i.category,
    nome: i.name,
    cor: i.colorName,
    estampa: i.pattern || 'liso',
    detalhes: i.details || '',
    tem_foto_costas: !!i.imageBack,
    estilos: i.styles,
    estacoes: i.seasons,
    ocasioes: i.occasions,
    vezes_usada: i.timesWorn || 0,
  }));
  const payload = {
    ocasiao: `${occasion} (${OCCASIONS[occasion].label}: ${OCCASIONS[occasion].sub})`,
    estacao_atual: SEASONS[season],
    pecas_fixas: lockedIds,
    looks_recentes: recent,
    guarda_roupa: pieces,
  };
  return askJSON({
    system: OUTFIT_SYSTEM,
    parts: [{ type: 'text', text: 'Monte o look.\n\n' + JSON.stringify(payload) }],
    schema: OUTFIT_SCHEMA,
    effort: 'medium',
  });
}
