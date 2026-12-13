// Entry point: loads config.json + module definitions, routes by URL hash, renders pages.
// Routes:  #/  ·  #/form/<module>[?field=value]  ·  #/list/<module>  ·  #/page/<name>  ·  #/admin
import { h, clear, markdown, fillPlaceholders, fmtDate, pluralKey } from './util.js';
import { state, t, L, base, applyScript, langAttr } from './i18n.js';
import { initDb, db } from './db.js';
import { renderForm } from './form.js';
import { renderList } from './list.js';
import { renderAdmin } from './admin.js';
import { toCyrillic } from './translit.js';

const ctx = { config: null, modules: {}, root: document.getElementById('app'), rerender: () => render() };
const contentCache = {};

async function getJson(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

// First visit always opens in the site's first language (config.languages[0], e.g. Serbian Latin), whatever the
// phone's language — the people this is for are local, and many phones are set to English. A visitor's own choice
// from the language buttons is remembered.
function chooseLanguage(langs) {
  const saved = localStorage.getItem('fb:lang');
  return saved && langs.includes(saved) ? saved : langs[0];
}

function vars() {
  const c = ctx.config;
  const coord = [c.coordinator?.email, c.coordinator?.phone].filter(Boolean).join(', ');
  return {
    updated: fmtDate(c.updated, state.lang),
    retentionUntil: fmtDate(c.retentionUntil, state.lang),
    controller: L(c.controller) || L(c.title),
    coordinatorContact: coord || t('coordinator_missing'),
    siteTitle: L(c.title),
  };
}

function header() {
  const c = ctx.config;
  const names = { 'sr-Latn': 'Latinica', 'sr-Cyrl': 'Ћирилица', en: 'English' };
  return h('div', { class: 'bar' },
    h('a', { href: '#/', class: 'brand' }, L(c.title)),
    h('nav', {},
      c.pages.includes('info') ? h('a', { href: '#/page/info' }, t('nav_info')) : '',
      c.pages.includes('safety') ? h('a', { href: '#/page/safety' }, t('nav_safety')) : ''),
    h('div', { class: 'langs', 'data-latin': true },
      c.languages.map((l) => h('button', {
        class: state.lang === l ? 'active' : '',
        'aria-pressed': state.lang === l ? 'true' : 'false',
        onclick: () => { state.lang = l; localStorage.setItem('fb:lang', l); render(); },
      }, names[l] ?? l))));
}

function footer() {
  const c = ctx.config;
  return h('div', { class: 'foot' },
    h('p', {}, t('unofficial')),
    h('p', {},
      c.pages.map((p) => h('a', { href: `#/page/${p}` }, t(`nav_${p}`))),
      h('a', { href: '#/admin', class: 'muted' }, t('nav_admin'))),
    c.updated ? h('p', { class: 'small' }, `${t('updated')}: ${fmtDate(c.updated, state.lang)}`) : '');
}

function home() {
  const c = ctx.config;
  const actions = c.home.map((a) => {
    const m = ctx.modules[a.module];
    const label = a.view === 'list' ? L(m.listTitle ?? m.title) : L(m.title);
    return h('a', { class: `btn big ${a.style === 'primary' ? 'primary' : ''}`, href: `#/${a.view}/${a.module}` }, label);
  });
  const coordinator = h('div', { class: 'box' },
    h('h2', {}, t('coordinator_title')),
    c.coordinator?.phone || c.coordinator?.email
      ? h('p', {},
        c.coordinator.phone ? h('a', { href: `tel:${c.coordinator.phone.replace(/[^\d+]/g, '')}`, 'data-latin': true }, c.coordinator.phone) : '',
        c.coordinator.phone && c.coordinator.email ? ' · ' : '',
        c.coordinator.email ? h('a', { href: `mailto:${c.coordinator.email}`, 'data-latin': true }, c.coordinator.email) : '',
        c.coordinator.hours ? h('span', { class: 'small' }, ` (${L(c.coordinator.hours)})`) : '')
      : h('p', { class: 'small' }, t('coordinator_missing')));
  const contacts = h('div', { class: 'box' },
    h('h2', {}, t('contacts_title')),
    h('ul', { class: 'contacts' }, c.contacts.map((k) => h('li', {},
      h('span', {}, L(k.label)), ' ',
      h('a', { href: `tel:${k.phone.replace(/[^\d+]/g, '')}`, class: 'tel', 'data-latin': true }, k.phone),
      k.verified ? '' : h('span', { class: 'chip warn' }, t('unverified'))))),
    c.pages.includes('info') ? h('p', {}, h('a', { href: '#/page/info' }, t('more_info'))) : '');
  // "N families are waiting": only a number from the database, shown when it is above zero (see publicCount)
  const waiting = h('div', { class: 'waiting', 'aria-live': 'polite' });
  for (const m of c.modules.map((id) => ctx.modules[id]).filter((x) => x?.publicCount)) {
    db().count(m).then((n) => {
      if (!(n > 0)) return;
      const forms = m.publicCount.text[state.lang === 'en' ? 'en' : 'sr'];
      waiting.append(h('p', {}, h('strong', {}, fillPlaceholders(forms[pluralKey(state.lang, n)], { n: String(n) })), ' ', L(m.publicCount.cta)));
      applyScript(waiting);
    }).catch(() => {}); // the count is a nice-to-have: never show an error for it
  }
  const links = c.links?.length
    ? h('div', { class: 'box' }, h('h2', {}, t('links_title')),
      h('ul', {}, c.links.map((l) => h('li', {}, h('a', { href: l.url, rel: 'noopener', target: '_blank' }, L(l.label))))))
    : '';
  return h('section', { class: 'page home' },
    h('h1', {}, L(c.title)),
    h('p', { class: 'intro' }, L(c.tagline)),
    h('div', { class: 'actions-home' }, actions),
    waiting,
    h('p', { class: 'note' }, t('unofficial')),
    coordinator, contacts, links);
}

function page(name) {
  const el = h('section', { class: 'page content' }, h('p', {}, t('loading')));
  const lang = base();
  const key = `${name}.${lang}`;
  const load = contentCache[key] ??= fetch(`content/${name}.${lang}.md`, { cache: 'no-cache' })
    .then((r) => (r.ok ? r.text() : fetch(`content/${name}.sr.md`).then((r2) => r2.text())));
  load.then((md) => {
    el.innerHTML = markdown(fillPlaceholders(md, vars())); // our own authored content, escaped by markdown()
    el.append(h('p', {}, h('a', { href: '#/' }, t('back'))));
    applyScript(el);
  });
  return el;
}

function notFound() { return h('section', { class: 'page' }, h('p', {}, h('a', { href: '#/' }, t('back')))); }

function render() {
  const [path, query] = (location.hash.replace(/^#/, '') || '/').split('?');
  const parts = path.split('/').filter(Boolean);
  const params = Object.fromEntries(new URLSearchParams(query || ''));
  document.documentElement.lang = langAttr();

  clear(document.getElementById('top')).append(header());
  clear(document.getElementById('footer')).append(footer());
  const banner = clear(document.getElementById('banner'));
  if (db().mode === 'local') banner.append(h('div', { class: 'demo' }, t('demo')));

  let view;
  const mod = ctx.modules[parts[1]];
  if (parts.length === 0) view = home();
  else if (parts[0] === 'form' && mod) {
    const prefill = {};
    for (const f of mod.fields) if (params[f.name] !== undefined) prefill[f.name] = params[f.name];
    view = renderForm(mod, ctx, prefill);
  } else if (parts[0] === 'list' && mod?.publicList) view = renderList(mod, ctx);
  else if (parts[0] === 'page' && ctx.config.pages.includes(parts[1])) view = page(parts[1]);
  else if (parts[0] === 'admin') view = renderAdmin(ctx);
  else view = notFound();

  clear(ctx.root).append(view);
  const title = parts.length === 0 ? L(ctx.config.title) : `${document.querySelector('#app h1')?.textContent || ''} · ${L(ctx.config.title)}`;
  document.title = state.lang === 'sr-Cyrl' ? toCyrillic(title) : title;
  applyScript(document.body);
}

async function boot() {
  try {
    ctx.config = await getJson('config.json');
    for (const id of ctx.config.modules) ctx.modules[id] = await getJson(`modules/${id}.json`);
    state.lang = chooseLanguage(ctx.config.languages);
    if (ctx.config.accent) document.documentElement.style.setProperty('--accent', ctx.config.accent);
    await initDb(ctx.config);
    window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
    render();
  } catch (e) {
    console.error(e);
    ctx.root.textContent = 'Greška pri učitavanju stranice. Osvežite stranicu. / Error loading the page. Please reload.';
  }
}

boot();
