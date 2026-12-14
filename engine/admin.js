// Coordinator view: login, review queue, approve (publish or mark checked)/reject, match requests to offers, CSV export.
// Everything here is protected by the database (RLS + public.admins), not by this page — a visitor who opens
// #/admin without an admin account simply gets no data back.
import { h, clear, fmtDate, toCsv } from './util.js';
import { t, L, state, applyScript } from './i18n.js';
import { db } from './db.js';
import { formatValue } from './list.js';
import { suggest } from './match.js';
import { fold, placeKey, groupPlaces, placeField } from './places.js';

const STATUSES = ['pending', 'approved', 'rejected', 'matched', 'closed'];
const ui = { tab: null, status: 'pending', place: null, q: '' };

export function renderAdmin(ctx) {
  const root = h('section', { class: 'page admin' }, h('p', {}, t('loading')));
  (async () => {
    const session = await db().session();
    if (!session) return show(root, loginForm(ctx));
    if (!(await db().isAdmin())) {
      return show(root, h('div', {}, h('p', { class: 'error' }, t('not_admin')), logoutBtn(ctx)));
    }
    show(root, await dashboard(ctx, session));
  })().catch((e) => { console.error(e); show(root, h('p', { class: 'error' }, t('err_network'))); });
  return root;
}

function show(root, el) { clear(root).append(el); applyScript(root); }

function logoutBtn(ctx) {
  return h('button', { class: 'btn', onclick: async () => { await db().signOut(); ctx.rerender(); } }, t('logout'));
}

function loginForm(ctx) {
  const email = h('input', { type: 'email', autocomplete: 'username', required: true, 'data-latin': true });
  const pass = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const err = h('p', { class: 'error' });
  return h('form', {
    class: 'form narrow',
    onsubmit: async (ev) => {
      ev.preventDefault();
      try { await db().signIn(email.value.trim(), pass.value); ctx.rerender(); } catch { err.textContent = t('login_failed'); }
    },
  },
  h('h1', {}, t('admin_title')),
  db().mode === 'local' ? h('p', { class: 'note' }, t('demo')) : '',
  h('div', { class: 'field' }, h('label', {}, t('email')), email),
  h('div', { class: 'field' }, h('label', {}, t('password')), pass),
  err, h('button', { class: 'btn primary', type: 'submit' }, t('login')));
}

async function dashboard(ctx, session) {
  const modules = ctx.config.modules.map((id) => ctx.modules[id]);
  ui.tab ??= modules[0].id;
  const body = h('div', {});
  const tabs = h('div', { class: 'tabs' },
    [...modules.map((m) => [m.id, L(m.listTitle ?? m.title)]), ['matches', t('matches')]].map(([id, label]) =>
      h('button', { class: `tab ${ui.tab === id ? 'active' : ''}`, onclick: () => { ui.tab = id; ctx.rerender(); } }, label)));

  const head = h('div', { class: 'admin-head' },
    h('h1', {}, t('admin_title')),
    h('span', { class: 'small', 'data-latin': true }, session.email), ' ',
    h('button', { class: 'btn', onclick: () => ctx.rerender() }, t('refresh')), ' ', logoutBtn(ctx));

  if (ui.tab === 'matches') {
    const rows = await db().listMatches();
    body.append(h('button', { class: 'btn', onclick: () => download('matches', rows, Object.keys(rows[0] ?? { id: 1 })) }, t('export')),
      h('table', { class: 'matches' },
        h('tr', {}, ['#', 'created_at', 'from', 'to', 'note', 'by'].map((c) => h('th', {}, c))),
        rows.map((r) => h('tr', {},
          h('td', {}, r.id), h('td', {}, fmtDate(r.created_at, state.lang)),
          h('td', {}, `${r.from_table} #${r.from_id}`), h('td', {}, `${r.to_table} #${r.to_id}`),
          h('td', {}, r.note ?? ''), h('td', { 'data-latin': true }, r.created_by ?? '')))));
    return h('div', {}, head, tabs, body);
  }

  const module = ctx.modules[ui.tab];
  const all = await db().listAll(module);
  // on the request tab, the suggestions need the offers too (same admin-only read as the offers tab)
  const m = ctx.config.matching;
  const offers = m?.suggest && m.from === module.id ? await db().listAll(ctx.modules[m.to]) : null;
  const counts = Object.fromEntries(STATUSES.map((s) => [s, all.filter((r) => r.status === s).length]));
  const statusBar = h('div', { class: 'tabs small-tabs' },
    [...STATUSES, 'all'].map((s) => h('button', {
      class: `tab ${ui.status === s ? 'active' : ''}`,
      onclick: () => { ui.status = s; ctx.rerender(); },
    }, `${lbl(module, `st_${s}`)} (${s === 'all' ? all.length : counts[s]})`)));
  const rows = ui.status === 'all' ? all : all.filter((r) => r.status === ui.status);
  const columns = ['id', 'created_at', 'status', ...module.fields.map((f) => f.name), 'admin_note'];
  const cards = rows.map((r) => adminCard(ctx, module, r, { offers, requests: all }));
  const pf = placeField(ctx.config, module);
  body.append(
    h('button', { class: 'btn', onclick: () => download(module.table, all, columns) }, t('export')),
    pf && rows.length ? placeFilter(rows, cards, pf) : null,
    h('div', { class: 'cards' }, cards));
  return h('div', {}, head, tabs, statusBar, body);
}

// Place chips (counted over the current status tab) and a search box. They only hide cards already on the page,
// so typing does not reload anything; the choice survives a refresh or a status change while the place still exists.
function placeFilter(rows, cards, field) {
  const groups = groupPlaces(rows, field);
  if (!groups.some((g) => g.key === ui.place)) ui.place = null;
  rows.forEach((r, i) => { cards[i].dataset.place = placeKey(r[field]).key; cards[i].dataset.text = fold(r[field]); });
  const chips = [];
  const apply = () => {
    const q = fold(ui.q);
    for (const c of cards) {
      const hide = (ui.place !== null && c.dataset.place !== ui.place) || (q && !c.dataset.text.includes(q));
      c.style.display = hide ? 'none' : '';
    }
    for (const c of chips) c.classList.toggle('active', c.dataset.place === (ui.place ?? '*'));
  };
  const chip = (key, label, count) => {
    const b = h('button', { class: 'tab', 'data-place': key ?? '*', onclick: () => { ui.place = key; apply(); } }, `${label} (${count})`);
    chips.push(b);
    return b;
  };
  const el = h('div', { class: 'place-filter' },
    h('input', { type: 'search', placeholder: t('place_search'), value: ui.q || null, oninput: (e) => { ui.q = e.target.value; apply(); } }),
    h('div', { class: 'tabs small-tabs' },
      chip(null, t('place_all'), rows.length),
      groups.map((g) => chip(g.key, g.key ? g.label : t('place_none'), g.count))));
  apply();
  return el;
}

// Without a public list, "approved" means "checked by phone", not "published": the labels must not suggest otherwise.
const UNLISTED_KEYS = new Set(['st_approved', 'act_approve']);
const lbl = (module, key) => t(!module.publicList && UNLISTED_KEYS.has(key) ? `${key}_unlisted` : key);

function adminCard(ctx, module, r, { offers, requests }) {
  const msg = h('span', { class: 'small ok' });
  const set = async (patch) => {
    try { await db().update(module, r.id, patch); ctx.rerender(); } catch (e) { msg.textContent = t(`err_${e.code ?? 'network'}`); }
  };
  const actions = {
    pending: [['approve', 'approved'], ['reject', 'rejected']],
    approved: [['matched', 'matched'], ['close', 'closed'], ['reopen', 'pending']],
    rejected: [['reopen', 'pending']],
    // an offer for 10 people may stay published after the first family is placed
    matched: [['approve', 'approved'], ['close', 'closed'], ['reopen', 'pending']],
    closed: [['reopen', 'pending']],
  }[r.status] ?? [];
  // a request (not moderated) is "pending" until it is matched or closed — publishing it makes no sense
  const visibleActions = module.moderated
    ? actions
    : r.status === 'pending' ? [['close', 'closed']] : actions.filter(([a]) => a !== 'approve' && a !== 'reject');

  const note = h('textarea', { rows: 2, maxlength: 2000 }, r.admin_note ?? '');
  const noteMsg = h('span', { class: 'small', 'aria-live': 'polite' });
  note.addEventListener('input', () => { noteMsg.textContent = ''; });
  // saving a note does not re-render the page (that looked like "nothing happened"): it says so next to the button
  const saveNote = async () => {
    noteMsg.className = 'small';
    noteMsg.textContent = '…';
    try {
      await db().update(module, r.id, { admin_note: note.value || null });
      noteMsg.className = 'small ok';
      noteMsg.textContent = t('saved');
    } catch (e) {
      noteMsg.className = 'error';
      noteMsg.textContent = t(`err_${e.code ?? 'network'}`);
    }
  };
  const fields = module.fields.map((f) => {
    const v = r[f.name];
    if (v === null || v === undefined || v === '' || (f.type === 'boolean' && !v)) return '';
    const val = f.type === 'phone'
      ? h('a', { href: `tel:${String(v).replace(/[^\d+]/g, '')}`, 'data-latin': true }, v)
      : f.type === 'email' ? h('a', { href: `mailto:${v}`, 'data-latin': true }, v) : formatValue(f, v);
    return h('div', { class: `kv ${f.public && module.publicList ? '' : 'private'}` }, h('span', { class: 'k' }, `${L(f.label)}: `), h('span', { class: 'v' }, val));
  });

  const m = ctx.config.matching;
  let matchBox = '';
  if (m && m.from === module.id && r.status === 'pending') {
    const mnote = h('input', { type: 'text', maxlength: 1000, placeholder: t('match_note') });
    const link = async (offerId, requestIds, done) => {
      try {
        await linkMatch(ctx, m, module, requestIds, offerId, mnote.value || null);
        msg.textContent = done;
        setTimeout(() => ctx.rerender(), 800);
      } catch (e) { msg.textContent = t(`err_${e.code ?? 'network'}`); }
    };
    const ref = h('input', { type: 'number', min: 1, value: r[m.refField] ?? '', class: 'short' });
    matchBox = h('div', { class: 'match' },
      offers ? suggestionBox(ctx, m, r, offers, requests, link) : '',
      mnote,
      h('label', {}, offers ? `${t('match_manual')} ` : '', `${t('match_with')} `, ref),
      h('button', {
        class: 'btn primary manual-match',
        onclick: () => {
          const toId = Number(ref.value);
          if (!toId) { msg.textContent = t('match_missing'); return; }
          link(toId, [r.id], t('match_done'));
        },
      }, t('match_save')));
  }

  return h('article', { class: `card status-${r.status}` },
    h('div', { class: 'card-head' },
      h('h3', {}, `${t('ref')} ${r.id}`),
      h('span', { class: `badge ${r.status}` }, lbl(module, `st_${r.status}`))),
    h('div', { class: 'small' }, `${t('received')}: ${new Date(r.created_at).toLocaleString(state.lang === 'en' ? 'en-GB' : 'sr-Latn-RS')}`),
    fields,
    h('div', { class: 'field' }, h('label', {}, t('admin_note')), note,
      h('button', { class: 'btn', onclick: saveNote }, t('save')), ' ', noteMsg),
    matchBox,
    h('div', { class: 'actions' },
      visibleActions.map(([a, s]) => h('button', { class: `btn ${a === 'approve' ? 'primary' : ''}`, onclick: () => set({ status: s }) }, lbl(module, `act_${a}`))),
      h('button', { class: 'btn danger', onclick: async () => { if (confirm(t('confirm_delete'))) { try { await db().remove(module, r.id); ctx.rerender(); } catch (e) { msg.textContent = t(`err_${e.code ?? 'network'}`); } } } }, t('act_delete')),
      msg));
}

// One match row per family, then every family and the offer are marked "matched" (an offer with room left can be
// put back to "checked" by hand, as before).
async function linkMatch(ctx, m, fromModule, requestIds, offerId, note) {
  const offerModule = ctx.modules[m.to];
  for (const id of requestIds) {
    await db().addMatch({ from_table: fromModule.table, from_id: id, to_table: offerModule.table, to_id: offerId, note });
    await db().update(fromModule, id, { status: 'matched' });
  }
  await db().update(offerModule, offerId, { status: 'matched' });
}

// "Moguće ponude": offers that pass the hard rules (engine/match.js), with the soft differences shown for a human
// to judge — the area is free text, so it is put side by side, never compared.
function suggestionBox(ctx, m, r, offers, requests, link) {
  const s = m.suggest;
  const offerModule = ctx.modules[m.to];
  const fieldOf = (name) => offerModule.fields.find((f) => f.name === name);
  const fmt = (name, v) => { const f = fieldOf(name); return f ? formatValue(f, v) : String(v ?? ''); };
  const { singles, pairs } = suggest(s, r, offers, requests);

  const line = (x) => {
    const o = x.offer;
    const bits = [
      o.kind ? fmt('kind', o.kind) : '',
      t('sug_places', { n: o[s.size[1]] ?? '?' }),
      s.area ? `${o[s.area[1]] ?? ''}${r[s.area[0]] ? ` (${t('sug_wanted', { a: r[s.area[0]] })})` : ''}` : '',
      s.from && o[s.from] ? `${t('sug_from', { d: fmt(s.from, o[s.from]) })} · ${x.gap > 0 ? t('sug_late', { n: x.gap }) : t('sug_in_time')}` : '',
      s.until && o[s.until] ? t('sug_until', { d: fmt(s.until, o[s.until]) }) : '',
      x.partner ? t('sug_pair', { id: x.partner.id, n: x.partner[s.size[0]] ?? '?' }) : '',
    ].filter(Boolean);
    const ids = x.partner ? [r.id, x.partner.id] : [r.id];
    const ask = x.partner
      ? t('sug_confirm_pair', { a: r.id, b: x.partner.id, offer: o.id })
      : t('sug_confirm', { offer: o.id });
    return h('li', { class: 'suggestion' },
      h('strong', {}, `${t('ref')} ${o.id}`), ' ',
      x.checked ? '' : h('span', { class: 'badge pending' }, t('sug_unchecked')), ' ',
      bits.join(' · '), ' ',
      h('button', {
        class: 'btn primary',
        onclick: () => { if (confirm(ask)) link(o.id, ids, t(x.partner ? 'match_done_pair' : 'match_done')); },
      }, x.partner ? t('sug_link_pair') : t('match_save')));
  };

  return h('div', { class: 'suggestions' },
    h('h4', {}, t('sug_title')),
    singles.length ? h('ul', {}, singles.map(line)) : h('p', { class: 'small' }, t('sug_none')),
    pairs.length ? [h('h4', {}, t('sug_pairs_title')), h('ul', {}, pairs.map(line))] : '');
}

function download(name, rows, columns) {
  const blob = new Blob([toCsv(rows, columns)], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `${name}-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a); a.click(); a.remove();
}
