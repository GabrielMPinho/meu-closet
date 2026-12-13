import Anthropic from '@anthropic-ai/sdk';
import { settings } from './db.js';
import { blobToBase64 } from './image.js';
import { CATEGORIES, STYLES, SEASONS, OCCASIONS } from './constants.js';

const MODEL = 'claude-opus-5-5';

export const getApiKey = () => settings.get('apiKey', '');
export const setApiKey = (k) => settings.set('apiKey', k.trim());
export const aiEnabled = () => !!getApiKey();

function client() {
  return new Anthropic({
    apiKey: getApiKey(),
    dangerouslyAllowBrowser: true, // key lives only on this phone
    maxRetries: 2,
    timeout: 120000,
  });
}

function friendlyError(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'A chave da IA não é válida. Confira nos Ajustes.';
  if (err instanceof Anthropic.PermissionDeniedError) return 'A chave da IA não tem permissão. Confira nos Ajustes.';
  if (err instanceof Anthropic.RateLimitError) return 'Muitos pedidos seguidos. Espere um minutinho e tente de novo.';
  if (err instanceof Anthropic.BadRequestError && /credit|balance|billing/i.test(err.message))
    return 'Os créditos da IA acabaram. Dá para recarregar no site da Anthropic.';
  if (err instanceof Anthropic.APIConnectionError) return 'Sem internet no momento. Tente de novo.';
  if (err instanceof Anthropic.APIError) return 'A IA está indisponível agora. Tente de novo em instantes.';
  return err?.message || 'Algo deu errado.';
}

/** One structured-output request. Returns parsed JSON. */
async function askJSON({ system, content, schema, effort = 'low' }) {
  const base = {
    model: MODEL,
    max_tokens: 8000,
    system,
    output_config: { effort, format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content }],
  };
  let res;
  try {
    try {
      // Server-side fallback: if the request is declined, the API retries on another model.
      res = await client().beta.messages.create({
        ...base,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
    } catch (e) {
      if (!(e instanceof Anthropic.BadRequestError) || !/fallback|beta/i.test(e.message)) throw e;
      res = await client().messages.create(base);
    }
  } catch (e) {
    throw new Error(friendlyError(e));
  }
  if (res.stop_reason === 'refusal') throw new Error('A IA não conseguiu analisar isso. Tente outra foto.');
  if (res.stop_reason === 'max_tokens') throw new Error('A resposta da IA veio incompleta. Tente de novo.');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('A IA respondeu num formato inesperado. Tente de novo.');
  }
}

export async function testKey() {
  const out = await askJSON({
    system: 'Responda apenas com o JSON pedido.',
    content: 'Diga ok.',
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
    styles: { type: 'array', items: { type: 'string', enum: Object.keys(STYLES) } },
    seasons: { type: 'array', items: { type: 'string', enum: Object.keys(SEASONS) } },
    occasions: { type: 'array', items: { type: 'string', enum: Object.keys(OCCASIONS) } },
  },
  required: ['is_clothing', 'category', 'name', 'color_name', 'color_hex', 'pattern', 'styles', 'seasons', 'occasions'],
  additionalProperties: false,
};

const ITEM_SYSTEM = `Você é uma stylist profissional que cataloga guarda-roupas femininos. Você recebe a foto de UMA peça (roupa, sapato ou acessório) e preenche a ficha dela em português do Brasil.

Como preencher:
- Se aparecerem várias peças, descreva a mais central e destacada. Se a foto não mostrar roupa, sapato ou acessório, marque is_clothing como false.
- category: top (blusas, camisas, camisetas, tops, regatas), bottom (calças, saias, shorts, bermudas), one_piece (vestidos, macacões, macaquinhos), outerwear (blazers, jaquetas, casacos, cardigãs, coletes), shoes (qualquer calçado), accessory (bolsas, cintos, colares, brincos, óculos, lenços, chapéus, relógios).
- name: nome curto e específico, como numa loja. Ex.: "Camisa de linho branca", "Calça jeans reta clara", "Scarpin nude", "Bolsa transversal caramelo".
- color_name: a cor predominante da peça (ignore o fundo), em português. color_hex: hexadecimal aproximado dessa cor, no formato #RRGGBB.
- pattern: "liso", "listrado", "xadrez", "floral", "poá", "animal print", "estampado" etc.
- styles: de 1 a 3 estilos que descrevem a peça.
- seasons: em quais estações a peça funciona bem no clima brasileiro (pode ser mais de uma).
- occasions: em quais destas ocasiões a peça cabe bem: casual (sair com amigos, passeios, bares, cinema), work (ambiente profissional), event (jantares, festas, eventos formais ou noturnos). Seja generosa: uma peça versátil pode ter as três.`;

export async function analyzePiece(blob) {
  const data = await blobToBase64(blob);
  const out = await askJSON({
    system: ITEM_SYSTEM,
    content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } },
      { type: 'text', text: 'Preencha a ficha desta peça.' },
    ],
    schema: ITEM_SCHEMA,
  });
  if (!out.is_clothing) throw new Error('Não encontrei uma peça de roupa nessa foto. Você pode preencher à mão.');
  return {
    category: out.category,
    name: out.name,
    colorName: out.color_name,
    colorHex: /^#[0-9a-f]{6}$/i.test(out.color_hex) ? out.color_hex : '#cccccc',
    pattern: out.pattern,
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

Textos (em português do Brasil, falando direto com ela, usando "você"):
- title: nome criativo e curto para o look (até 5 palavras).
- reasoning: 2 ou 3 frases explicando por que essa combinação funciona.
- tip: uma dica prática de styling (como usar uma peça, cabelo, maquiagem ou um detalhe que eleva o look).`;

export async function generateOutfitAI({ items, occasion, season, lockedIds, recent }) {
  const pieces = items.map((i) => ({
    id: i.id,
    tipo: i.category,
    nome: i.name,
    cor: i.colorName,
    estampa: i.pattern || 'liso',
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
    content: 'Monte o look.\n\n' + JSON.stringify(payload),
    schema: OUTFIT_SCHEMA,
    effort: 'medium',
  });
}
