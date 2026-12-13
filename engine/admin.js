// Coordinator view: login, review queue, approve (publish or mark checked)/reject, match requests to offers, CSV export.
// Everything here is protected by the database (RLS + public.admins), not by this page — a visitor who opens
// #/admin without an admin account simply gets no data back.
import { h, clear, fmtDate, toCsv } from './util.js';
import { t, L, state, applyScript } from './i18n.js';
import { db } from './db.js';
import { formatValue } from './list.js';

const STATUSES = ['pending', 'approved', 'rejected', 'matched', 'closed'];
const ui = { tab: null, status: 'pending' };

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
  const counts = Object.fromEntries(STATUSES.map((s) => [s, all.filter((r) => r.status === s).length]));
  const statusBar = h('div', { class: 'tabs small-tabs' },
    [...STATUSES, 'all'].map((s) => h('button', {
      class: `tab ${ui.status === s ? 'active' : ''}`,
      onclick: () => { ui.status = s; ctx.rerender(); },
    }, `${lbl(module, `st_${s}`)} (${s === 'all' ? all.length : counts[s]})`)));
  const rows = ui.status === 'all' ? all : all.filter((r) => r.status === ui.status);
  const columns = ['id', 'created_at', 'status', ...module.fields.map((f) => f.name), 'admin_note'];
  body.append(
    h('button', { class: 'btn', onclick: () => download(module.table, all, columns) }, t('export')),
    h('div', { class: 'cards' }, rows.map((r) => adminCard(ctx, module, r))));
  return h('div', {}, head, tabs, statusBar, body);
}

// Without a public list, "approved" means "checked by phone", not "published": the labels must not suggest otherwise.
const UNLISTED_KEYS = new Set(['st_approved', 'act_approve']);
const lbl = (module, key) => t(!module.publicList && UNLISTED_KEYS.has(key) ? `${key}_unlisted` : key);

function adminCard(ctx, module, r) {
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
    const ref = h('input', { type: 'number', min: 1, value: r[m.refField] ?? '', class: 'short' });
    const mnote = h('input', { type: 'text', maxlength: 1000, placeholder: t('match_note') });
    matchBox = h('div', { class: 'match' },
      h('label', {}, `${t('match_with')} `, ref), mnote,
      h('button', {
        class: 'btn primary',
        onclick: async () => {
          const toId = Number(ref.value);
          if (!toId) { msg.textContent = t('match_missing'); return; }
          try {
            await db().addMatch({ from_table: module.table, from_id: r.id, to_table: ctx.modules[m.to].table, to_id: toId, note: mnote.value || null });
            await db().update(module, r.id, { status: 'matched' });
            await db().update(ctx.modules[m.to], toId, { status: 'matched' });
            msg.textContent = t('match_done');
            setTimeout(() => ctx.rerender(), 800);
          } catch (e) { msg.textContent = t(`err_${e.code ?? 'network'}`); }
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

function download(name, rows, columns) {
  const blob = new Blob([toCsv(rows, columns)], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `${name}-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a); a.click(); a.remove();
}
