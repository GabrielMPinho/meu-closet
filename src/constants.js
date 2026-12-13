export const CATEGORIES = {
  top: 'Parte de cima',
  bottom: 'Parte de baixo',
  one_piece: 'Peça única',
  outerwear: 'Casaco',
  shoes: 'Sapato',
  accessory: 'Acessório',
};

export const CATEGORY_FILTERS = [
  ['all', 'Tudo'],
  ['top', 'Cima'],
  ['bottom', 'Baixo'],
  ['one_piece', 'Peça única'],
  ['outerwear', 'Casacos'],
  ['shoes', 'Sapatos'],
  ['accessory', 'Acessórios'],
];

export const STYLES = {
  casual: 'Casual',
  minimal: 'Minimalista',
  romantic: 'Romântico',
  smart_casual: 'Esporte fino',
  formal: 'Formal',
  party: 'Festa',
  sport: 'Esportivo',
  streetwear: 'Streetwear',
};

export const SEASONS = {
  summer: 'Verão',
  mid_season: 'Meia-estação',
  winter: 'Inverno',
};

export const OCCASIONS = {
  casual: {
    label: 'Sair com amigos',
    sub: 'Passeios, barzinho, cinema, dia a dia',
    tone: '#E9DCCB',
  },
  work: {
    label: 'Trabalho',
    sub: 'Reuniões e escritório, elegante e confortável',
    tone: '#D9DED6',
  },
  event: {
    label: 'Eventos chiques',
    sub: 'Jantares, festas e ocasiões especiais',
    tone: '#E3D3D6',
  },
};

// Southern hemisphere (Brazil)
export function currentSeason(date = new Date()) {
  const m = date.getMonth() + 1;
  if (m === 12 || m <= 3) return 'summer';
  if (m >= 6 && m <= 8) return 'winter';
  return 'mid_season';
}
