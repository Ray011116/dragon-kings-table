const ranks = '〇一二三四五六七八九';
const honors = ['', '东', '南', '西', '北', '白', '发', '中'];
const suits: Record<string, string> = { m: '万', s: '索', p: '筒' };
const patterns = ['', '5', '28', '357', '1379', '13579', '134679', '1234679', '12346789', '123456789'];

export function tileName(p: string) {
  return p[0] === 'z' ? honors[+p[1]!]! : ranks[+p[1]!] + suits[p[0]!]!;
}

export function tileFace(p: string) {
  const suit = p[0], n = +p[1]!;
  const caption = tileName(p);
  let face: string;
  if (suit === 'z') face = `<b class="mj-honor mj-h${n}">${honors[n]}</b>`;
  else if (suit === 'm') face = `<b class="mj-man">${ranks[n]}<small>萬</small></b>`;
  else {
    const dots = Array.from({length: 9}, (_, i) => patterns[n]!.includes(String(i + 1)) ? '<i></i>' : '<span></span>');
    face = `<b class="mj-pattern mj-${suit} mj-n${n}">${dots.join('')}</b>`;
  }
  return `<span class="mj-face" aria-hidden="true">${face}</span><span class="mj-sr">${caption}</span>`;
}

export function smallTile(p: string, extra = '') {
  return `<span class="mj-tile mj-small ${extra}" title="${tileName(p)}">${tileFace(p)}</span>`;
}

export function meldName(m: string) {
  if ((m.match(/\d/g) ?? []).length === 4) return /[+=-]\d/.test(m) ? '加杠' : /[+=-]/.test(m) ? '明杠' : '暗杠';
  return m[1] === m[2] ? '碰' : '吃';
}

export function meldText(m: string) {
  return (m.match(/\d/g) ?? []).map(n => tileName(m[0] + n)).join(' ');
}

export function meldTiles(m: string) {
  const tiles = (m.match(/\d[+=-]?/g) ?? []).map(p => smallTile(m.charAt(0) + p.charAt(0), p.length > 1 ? 'mj-called' : ''));
  return `<span class="mj-meld" title="${meldName(m)} · ${meldText(m)}"><span>${meldName(m)}</span>${tiles.join('')}</span>`;
}

export function revealHand(serialized: string) {
  const [closed, ...melds] = serialized.split(',');
  const tiles = (closed!.match(/[mpsz]\d+/g) ?? []).flatMap(group => [...group.slice(1)].map(n => smallTile(group[0] + n)));
  return tiles.join('') + melds.filter(Boolean).map(meldTiles).join('');
}

const translated: Record<string, string> = {
  'ダブル立直': '两立直', '一発': '一发', '河底撈魚': '河底捞鱼', '嶺上開花': '岭上开花', '槍槓': '抢杠',
  '門前清自摸和': '门前清自摸和', '三色同順': '三色同顺', '一気通貫': '一气通贯', '混全帯幺九': '混全带幺九',
  '七対子': '七对子', '対々和': '对对和', '三槓子': '三杠子', '混老頭': '混老头', '純全帯幺九': '纯全带幺九',
  '国士無双十三面': '国士无双十三面', '国士無双': '国士无双', '四暗刻単騎': '四暗刻单骑',
  '緑一色': '绿一色', '清老頭': '清老头', '四槓子': '四杠子', '純正九蓮宝燈': '纯正九莲宝灯', '九蓮宝燈': '九莲宝灯',
  'ドラ': '宝牌', '裏ドラ': '里宝牌', '流し満貫': '流局满贯', '四風連打': '四风连打', '九種九牌': '九种九牌', '四開槓': '四杠散了',
};
export function label(name: string) {
  return translated[name] ?? name.replace('場風', '场风').replace('自風', '自风').replace('翻牌', '役牌').replace('東', '东').replace('發', '发');
}
