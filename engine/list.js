// Public list of approved entries, built from the module definition (only "public": true fields reach here —
// the database view never returns anything else).
import { h, clear, fmtDate } from './util.js';
import { t, L, state, base, applyScript } from './i18n.js';
import { db } from './db.js';

export function formatValue(f, v) {
  if (v === null || v === undefined || v === '') return '';
  switch (f.type) {
    case 'select': return L(f.options.find((o) => o.value === v)?.label) || v;
    case 'boolean': return v ? t('yes') : t('no');
    case 'date': return fmtDate(v, state.lang);
    default: return String(v);
  }
}

// Serbian plural: 1, 21 osoba · 2–4, 22–24 osobe · 5–20 osoba
function people(n) {
  if (base() === 'en') return Number(n) === 1 ? 'person' : t('people');
  const d = n % 10; const dd = n % 100;
  return d >= 2 && d <= 4 && !(dd >= 12 && dd <= 14) ? 'osobe' : 'osoba';
}

function card(module, row, config) {
  const pub = module.fields.filter((f) => f.public);
  const titleField = pub.find((f) => f.name === module.cardTitleField);
  const cap = pub.find((f) => f.type === 'integer');
  const title = [titleField ? formatValue(titleField, row[titleField.name]) : '', cap ? `${row[cap.name]} ${people(row[cap.name])}` : '']
    .filter(Boolean).join(' · ');
  const chips = pub.filter((f) => f.type === 'boolean' && row[f.name]).map((f) => h('span', { class: 'chip' }, L(f.label)));
  const details = pub
    .filter((f) => f !== titleField && f !== cap && f.type !== 'boolean' && f.type !== 'textarea' && formatValue(f, row[f.name]) !== '')
    .map((f) => h('div', { class: 'kv' }, h('span', { class: 'k' }, `${L(f.label)}: `), h('span', { class: 'v' }, formatValue(f, row[f.name]))));
  const texts = pub.filter((f) => f.type === 'textarea' && row[f.name]).map((f) => h('p', { class: 'desc' }, row[f.name]));
  const m = config.matching;
  const action = m && m.to === module.id
    ? h('a', { class: 'btn primary', href: `#/form/${m.from}?${m.refField}=${row.id}` }, t('want_this'))
    : '';
  return h('article', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, title), h('span', { class: 'ref', 'data-latin': true }, `${t('ref')} ${row.id}`)),
    details, chips.length ? h('div', { class: 'chips' }, chips) : '', texts, action);
}

export function renderList(module, ctx) {
  const results = h('div', { class: 'cards' }, h('p', {}, t('loading')));
  const counter = h('p', { class: 'small' });
  const filters = {};
  const filterEls = module.fields.filter((f) => f.public && f.filter).map((f) => {
    if (f.filter === 'search') {
      const el = h('input', { type: 'search', placeholder: t('search') });
      filters[f.name] = () => el.value.trim().toLowerCase();
      return h('label', { class: 'filter' }, el);
    }
    if (f.filter === 'select') {
      const el = h('select', {}, h('option', { value: '' }, `${L(f.label)}: ${t('any')}`),
        f.options.map((o) => h('option', { value: o.value }, L(o.label))));
      filters[f.name] = () => el.value;
      return h('label', { class: 'filter' }, el);
    }
    if (f.filter === 'min') {
      const el = h('input', { type: 'number', min: f.min ?? 0, max: f.max, placeholder: t('min_capacity'), inputmode: 'numeric' });
      filters[f.name] = () => el.value;
      return h('label', { class: 'filter' }, el);
    }
    const el = h('input', { type: 'checkbox' });
    filters[f.name] = () => el.checked;
    return h('label', { class: 'filter check' }, el, ' ', L(f.label));
  });

  let rows = [];
  const apply = () => {
    const shown = rows.filter((r) => module.fields.every((f) => {
      const get = filters[f.name];
      if (!get) return true;
      const want = get();
      if (want === '' || want === false) return true;
      if (f.filter === 'search') return String(r[f.name] ?? '').toLowerCase().includes(want);
      if (f.filter === 'select') return r[f.name] === want;
      if (f.filter === 'min') return Number(r[f.name]) >= Number(want);
      return r[f.name] === true;
    }));
    clear(results);
    results.append(...(shown.length ? shown.map((r) => card(module, r, ctx.config)) : [h('p', { class: 'empty' }, t('no_results'))]));
    counter.textContent = t('count', { n: shown.length });
    applyScript(results); applyScript(counter);
  };
  const filterBox = h('div', { class: 'filters', oninput: apply, onchange: apply }, filterEls);

  db().listPublic(module).then((data) => { rows = data; apply(); })
    .catch((e) => { console.error(e); clear(results).append(h('p', { class: 'error' }, t('err_network'))); });

  return h('section', { class: 'page' },
    h('h1', {}, L(module.listTitle ?? module.title)),
    h('p', { class: 'note' }, t('list_note')),
    filterEls.length ? filterBox : '', counter, results);
}
