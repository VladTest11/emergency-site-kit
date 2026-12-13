// Data layer with two interchangeable backends:
//   supabase : the real thing (config.supabase.url + key set)
//   local    : demo mode in localStorage, so a site can be clicked through before any account exists.
// Both expose the same methods; the rest of the engine never knows which one it talks to.

let backend = null;
export const db = () => backend;

export async function initDb(config) {
  backend = config.supabase?.url && config.supabase?.key ? await supabaseBackend(config) : localBackend(config);
  return backend;
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error(`failed to load ${src}`));
    document.head.append(s);
  });
}

class DbError extends Error {
  constructor(code, detail) { super(code); this.code = code; this.detail = detail; }
}

function mapError(error) {
  const msg = `${error?.message ?? ''} ${error?.hint ?? ''}`;
  if (msg.includes('rate_limited_ip')) return new DbError('rate_limited_ip', msg);
  if (msg.includes('rate_limited')) return new DbError('rate_limited', msg);
  if (error?.code === '23514' || error?.code === '23502' || error?.code === '42501') return new DbError('server', msg);
  return new DbError('network', msg);
}

async function supabaseBackend(config) {
  await loadScript('vendor/supabase.js');
  const client = window.supabase.createClient(config.supabase.url, config.supabase.key, {
    auth: { persistSession: true, autoRefreshToken: true },
  });
  const check = ({ data, error }) => { if (error) throw mapError(error); return data; };
  return {
    mode: 'supabase',
    // insert without .select(): visitors have no read permission, so we must not ask for the row back
    async submit(module, row) { check(await client.from(module.table).insert(row)); },
    async listPublic(module) {
      return check(await client.from(`${module.table}_public`).select('*').order('created_at', { ascending: false }).limit(1000));
    },
    async session() {
      const { data } = await client.auth.getSession();
      return data.session ? { email: data.session.user.email } : null;
    },
    async signIn(email, password) {
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw new DbError('login_failed', error.message);
    },
    async signOut() { await client.auth.signOut(); },
    async isAdmin() { const { data, error } = await client.rpc('is_admin'); return !error && data === true; },
    async count(module) { return check(await client.rpc(`fb_count_${module.table}`)); },
    async listAll(module) {
      return check(await client.from(module.table).select('*').order('created_at', { ascending: false }).limit(5000));
    },
    // An update the database rules filter out returns no error, just zero rows: treat that as a failure, never as saved.
    async update(module, id, patch) {
      const rows = check(await client.from(module.table).update(patch).eq('id', id).select('id'));
      if (!rows?.length) throw Object.assign(new Error('not saved'), { code: 'not_saved' });
    },
    async remove(module, id) { check(await client.from(module.table).delete().eq('id', id)); },
    async addMatch(match) { check(await client.from('matches').insert(match)); },
    async listMatches() { return check(await client.from('matches').select('*').order('created_at', { ascending: false }).limit(5000)); },
  };
}

function localBackend(config) {
  const ns = `fb:${config.slug}:`;
  const read = (t) => JSON.parse(localStorage.getItem(ns + t) || '[]');
  const write = (t, rows) => localStorage.setItem(ns + t, JSON.stringify(rows));
  const nextId = (rows) => rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;
  return {
    mode: 'local',
    async submit(module, row) {
      const rows = read(module.table);
      rows.unshift({ id: nextId(rows), created_at: new Date().toISOString(), status: 'pending', admin_note: null, ...row });
      write(module.table, rows);
    },
    async listPublic(module) {
      const pub = ['id', 'created_at', ...module.fields.filter((f) => f.public).map((f) => f.name)];
      return read(module.table).filter((r) => r.status === 'approved')
        .map((r) => Object.fromEntries(pub.map((k) => [k, r[k]])));
    },
    async session() { const e = localStorage.getItem(`${ns}admin`); return e ? { email: e } : null; },
    async count(module) { return read(module.table).filter((r) => r.status === 'pending').length; },
    async signIn(email) { localStorage.setItem(`${ns}admin`, email); },
    async signOut() { localStorage.removeItem(`${ns}admin`); },
    async isAdmin() { return true; },
    async listAll(module) { return read(module.table); },
    async update(module, id, patch) { write(module.table, read(module.table).map((r) => (r.id === id ? { ...r, ...patch } : r))); },
    async remove(module, id) { write(module.table, read(module.table).filter((r) => r.id !== id)); },
    async addMatch(match) {
      const rows = read('matches');
      rows.unshift({ id: nextId(rows), created_at: new Date().toISOString(), created_by: localStorage.getItem(`${ns}admin`), ...match });
      write('matches', rows);
    },
    async listMatches() { return read('matches'); },
  };
}
