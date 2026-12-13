// Serbian Latin -> Cyrillic transliteration.
// Source text in this kit is always written in Latin; Cyrillic is derived, never hand-maintained.
// Words that are clearly not Serbian (contain q/w/x/y), URLs, e-mails and domains are left alone.

const DIGRAPHS = [
  ['DŽ', 'Џ'], ['Dž', 'Џ'], ['dž', 'џ'],
  ['LJ', 'Љ'], ['Lj', 'Љ'], ['lj', 'љ'],
  ['NJ', 'Њ'], ['Nj', 'Њ'], ['nj', 'њ'],
];

const SINGLE = {
  A: 'А', B: 'Б', V: 'В', G: 'Г', D: 'Д', Đ: 'Ђ', E: 'Е', Ž: 'Ж', Z: 'З', I: 'И', J: 'Ј', K: 'К',
  L: 'Л', M: 'М', N: 'Н', O: 'О', P: 'П', R: 'Р', S: 'С', T: 'Т', Ć: 'Ћ', U: 'У', F: 'Ф', H: 'Х',
  C: 'Ц', Č: 'Ч', Š: 'Ш',
  a: 'а', b: 'б', v: 'в', g: 'г', d: 'д', đ: 'ђ', e: 'е', ž: 'ж', z: 'з', i: 'и', j: 'ј', k: 'к',
  l: 'л', m: 'м', n: 'н', o: 'о', p: 'п', r: 'р', s: 'с', t: 'т', ć: 'ћ', u: 'у', f: 'ф', h: 'х',
  c: 'ц', č: 'ч', š: 'ш',
};

const LEAVE_ALONE = /[qwxyQWXY@]|:\/\/|^www\.|\.(rs|com|org|net|io|eu|srb|gov)\b/;

function word(w) {
  if (LEAVE_ALONE.test(w)) return w;
  let out = '';
  for (let i = 0; i < w.length; i++) {
    const two = w.slice(i, i + 2);
    const d = DIGRAPHS.find(([lat]) => lat === two);
    if (d) { out += d[1]; i++; continue; }
    out += SINGLE[w[i]] ?? w[i];
  }
  return out;
}

export function toCyrillic(text) {
  if (!text) return text;
  // split keeps whitespace so spacing is preserved exactly
  return text.split(/(\s+)/).map((part) => (/^\s+$/.test(part) ? part : word(part))).join('');
}
