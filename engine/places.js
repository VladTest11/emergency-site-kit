// Admin-only grouping of free-text places ("Mesto i opština"), so the coordinator can filter cards by place.
// "Beograd, Višnjica", "beograd" and "Београд" land in one group: case, diacritics and script are ignored,
// and only the part before the first comma, dash, slash or bracket counts.

const CYR = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ђ: 'dj', е: 'e', ж: 'z', з: 'z', и: 'i', ј: 'j', к: 'k', л: 'l', љ: 'lj',
  м: 'm', н: 'n', њ: 'nj', о: 'o', п: 'p', р: 'r', с: 's', т: 't', ћ: 'c', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'c',
  џ: 'dz', ш: 's',
};
const LAT = { č: 'c', ć: 'c', š: 's', ž: 'z', đ: 'dj' };
// words people add around a place name that do not change the place
const NOISE = /\b(opstina|gradska|grad|go|selo|mesto)\b/g;

/** Lowercase, Latin, without diacritics: for comparing and searching. */
export function fold(text) {
  return String(text ?? '').toLowerCase()
    .replace(/[Ѐ-ӿ]/g, (ch) => CYR[ch] ?? ch)
    .replace(/[čćšžđ]/g, (ch) => LAT[ch])
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ').trim();
}

/** The group a place belongs to: key for comparing, label as the person wrote it. Empty text → key ''. */
export function placeKey(text) {
  const label = String(text ?? '').split(/[,(/;–—-]/)[0].trim();
  const key = fold(label).replace(NOISE, '').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
  return { key, label };
}

/** [{ key, label, count }], most frequent place first; the label is the most common spelling, capitalised preferred. */
export function groupPlaces(rows, field) {
  const groups = new Map();
  for (const r of rows) {
    const { key, label } = placeKey(r[field]);
    const g = groups.get(key) ?? { key, count: 0, labels: new Map() };
    g.count += 1;
    g.labels.set(label, (g.labels.get(label) ?? 0) + 1);
    groups.set(key, g);
  }
  const capital = (s) => (s[0] && s[0] !== s[0].toLowerCase() ? 0 : 1);
  return [...groups.values()]
    .map((g) => ({
      key: g.key,
      count: g.count,
      label: [...g.labels].sort((a, b) => b[1] - a[1] || capital(a[0]) - capital(b[0]) || a[0].localeCompare(b[0]))[0][0],
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** The module's place field: the one named in matching.suggest.area, else the first field with a search filter. */
export function placeField(config, module) {
  const pair = config.matching?.suggest?.area ?? [];
  return module.fields.find((f) => pair.includes(f.name))?.name
    ?? module.fields.find((f) => f.filter === 'search')?.name
    ?? null;
}
