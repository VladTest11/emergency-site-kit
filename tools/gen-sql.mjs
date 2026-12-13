#!/usr/bin/env node
// Module JSON -> Postgres/Supabase SQL (tables, constraints, row-level security, public views).
//
// Usage:  node tools/gen-sql.mjs <site-slug>      writes sites/<slug>/schema.sql
//
// Security model (enforced by the database, not by the website's JavaScript):
//   anon (any visitor)   : may INSERT the declared form fields only. Cannot read, change or delete anything.
//   public view          : <table>_public exposes approved rows and fields marked "public": true — nothing else.
//   admins               : logged-in users whose e-mail is in public.admins can read/update/delete everything.
// The script is idempotent: re-running it after adding a field adds the column and refreshes constraints.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PATTERNS, DEFAULT_MAX } from '../engine/validate.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const STATUSES = ['pending', 'approved', 'rejected', 'matched', 'closed'];

const ident = (s) => {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(s)) throw new Error(`Unsafe SQL identifier: ${s}`);
  return s;
};
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

function columnType(f) {
  switch (f.type) {
    case 'integer': return 'integer';
    case 'date': return 'date';
    case 'boolean': return 'boolean not null default false';
    case 'text': case 'textarea': case 'phone': case 'email': case 'select': return 'text';
    default: throw new Error(`Unknown field type ${f.type}`);
  }
}

function fieldChecks(f) {
  const c = ident(f.name);
  const checks = [];
  if (f.required && f.type !== 'boolean') checks.push(`${c} is not null`);
  if (['text', 'textarea', 'phone', 'email'].includes(f.type)) checks.push(`char_length(${c}) <= ${f.max ?? DEFAULT_MAX[f.type]}`);
  if (f.type === 'phone') checks.push(`${c} ~ ${lit(PATTERNS.phone)}`);
  if (f.type === 'email') checks.push(`${c} ~ ${lit(PATTERNS.email)}`);
  if (f.noContact) {
    checks.push(`regexp_replace(${c}, ${lit(PATTERNS.contactStrip)}, '', 'g') !~ ${lit(PATTERNS.contactDigits)}`
      + ` and position('@' in ${c}) = 0 and ${c} !~* ${lit(PATTERNS.contactUrl)}`);
  }
  if (f.type === 'integer') {
    if (f.min !== undefined) checks.push(`${c} >= ${Number(f.min)}`);
    if (f.max !== undefined) checks.push(`${c} <= ${Number(f.max)}`);
  }
  if (f.type === 'select') checks.push(`${c} in (${f.options.map((o) => lit(o.value)).join(', ')})`);
  if (f.notBefore) checks.push(`${c} >= ${ident(f.notBefore)}`);
  return checks;
}

function moduleSql(m, { maxPerMinute }) {
  const t = ident(m.table);
  const q = `public.${t}`;
  const out = [];
  out.push(`-- ───────────── module: ${m.id} ─────────────`);
  out.push(`create table if not exists ${q} (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  status text not null default 'pending',
  admin_note text,
  consent boolean not null,
  hp text
);`);
  for (const f of m.fields) out.push(`alter table ${q} add column if not exists ${ident(f.name)} ${columnType(f)};`);

  // constraints are dropped and re-added NOT VALID: new rows are checked, rows already stored are left alone,
  // so a field can be tightened mid-emergency without failing on old data.
  const cons = [
    [`${t}_status`, `status in (${STATUSES.map(lit).join(', ')})`],
    [`${t}_consent`, 'consent'],
    [`${t}_hp`, "hp is null or hp = ''"],
    [`${t}_admin_note`, 'char_length(admin_note) <= 2000'],
  ];
  for (const f of m.fields) fieldChecks(f).forEach((chk, i) => cons.push([`${t}_${f.name}_${i}`, chk]));
  for (const [name, chk] of cons) {
    out.push(`alter table ${q} drop constraint if exists ${ident(name.slice(0, 63))};`);
    out.push(`alter table ${q} add constraint ${ident(name.slice(0, 63))} check (${chk}) not valid;`);
  }
  // A field removed from the module keeps its column (old data is not destroyed), but its checks must go —
  // otherwise e.g. a removed *required* field would make every new submission fail.
  const keep = cons.map(([name]) => lit(name.slice(0, 63))).join(', ');
  out.push(`do $$ declare r record; begin
  for r in select conname from pg_constraint
           where conrelid = '${q}'::regclass and contype = 'c' and conname like '${t}\\_%' and conname not in (${keep}) loop
    execute format('alter table ${q} drop constraint %I', r.conname);
  end loop;
end $$;`);

  const insertCols = ['consent', 'hp', ...m.fields.map((f) => ident(f.name))];
  out.push(`alter table ${q} enable row level security;
revoke all on ${q} from anon, authenticated;
grant insert (${insertCols.join(', ')}) on ${q} to anon, authenticated;
grant select, update, delete on ${q} to authenticated;
drop policy if exists fb_submit on ${q};
create policy fb_submit on ${q} for insert to anon, authenticated with check (status = 'pending' and admin_note is null);
drop policy if exists fb_admin on ${q};
create policy fb_admin on ${q} for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop trigger if exists fb_rate_limit on ${q};
create trigger fb_rate_limit before insert on ${q} for each row execute function public.fb_rate_limit(${Number(maxPerMinute)});`);

  if (m.publicList) {
    const pubCols = ['id', 'created_at', ...m.fields.filter((f) => f.public).map((f) => ident(f.name))];
    for (const f of m.fields) {
      if (f.public && ['phone', 'email'].includes(f.type)) throw new Error(`${m.id}.${f.name}: phone/email fields can never be public`);
    }
    out.push(`drop view if exists ${q}_public;
create view ${q}_public with (security_barrier = true) as
  select ${pubCols.join(', ')}
  from ${q}
  where status = 'approved';
revoke all on ${q}_public from anon, authenticated;
grant select on ${q}_public to anon, authenticated;`);
  }
  return out.join('\n');
}

export function generateSql(modules, { maxPerMinute = 20, siteSlug = '' } = {}) {
  const head = `-- Generated by tools/gen-sql.mjs for site "${siteSlug}". Do not edit by hand: change the module JSON and re-run.
-- Paste the whole file into Supabase → SQL Editor → Run. Running it again is safe.
set client_min_messages = warning;

create table if not exists public.admins (
  email text primary key,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins a where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- Flood protection: refuses an insert when a table already received too many rows in the last minute.
create or replace function public.fb_rate_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  execute format('select count(*) from %I.%I where created_at > now() - interval ''1 minute''', tg_table_schema, tg_table_name) into n;
  if n >= tg_argv[0]::integer then
    raise exception 'rate_limited' using errcode = 'P0001', hint = 'Too many submissions in the last minute, try again shortly.';
  end if;
  return new;
end $$;
revoke all on function public.fb_rate_limit() from public, anon, authenticated;
`;

  const matches = `-- ───────────── matches (admin-only log of who was placed where) ─────────────
create table if not exists public.matches (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  from_table text not null,
  from_id bigint not null,
  to_table text not null,
  to_id bigint not null,
  note text check (char_length(note) <= 1000),
  created_by text default (auth.jwt() ->> 'email')
);
alter table public.matches enable row level security;
revoke all on public.matches from anon, authenticated;
grant select, insert, update, delete on public.matches to authenticated;
drop policy if exists fb_admin on public.matches;
create policy fb_admin on public.matches for all to authenticated using (public.is_admin()) with check (public.is_admin());
`;

  const tables = modules.map((m) => `public.${ident(m.table)}`);
  const purge = `-- ───────────── data retention ─────────────
-- Deletes everything older than N days. Callable only from the Supabase SQL Editor, e.g.:
--   select public.fb_purge(90);
create or replace function public.fb_purge(older_than_days integer) returns void
language plpgsql security definer set search_path = public as $$
begin
${tables.map((tb) => `  delete from ${tb} where created_at < now() - make_interval(days => older_than_days);`).join('\n')}
  delete from public.matches where created_at < now() - make_interval(days => older_than_days);
end $$;
revoke all on function public.fb_purge(integer) from public, anon, authenticated;

-- ───────────── LAST STEP: make yourself an admin (replace the e-mail, remove the two dashes, run) ─────────────
-- insert into public.admins (email) values ('your-email@example.com') on conflict do nothing;
`;
  return [head, ...modules.map((m) => moduleSql(m, { maxPerMinute })), matches, purge].join('\n\n');
}

// E-mail alerts on every new submission (Supabase only: uses the pg_net and Vault extensions).
// Sent through Resend; the API key lives in Supabase Vault under the name 'resend_api_key', never in files.
// The e-mail carries only the entry number and fields marked "public" (short ones) — never names, phones,
// addresses or free text — so personal data is not copied into mailboxes.
export function generateAlertsSql(config, modules) {
  const a = config.alerts;
  if (!a?.email) return null;
  const adminUrl = config.domain ? `https://${config.domain}/#/admin` : '#/admin';
  const out = [`-- Generated by tools/gen-sql.mjs for site "${config.slug}": e-mail alerts. Run AFTER schema.sql and after
-- storing the Resend key:  select vault.create_secret('re_…', 'resend_api_key');
-- Running it again is safe.
set client_min_messages = warning;
create extension if not exists pg_net with schema extensions;

create or replace function public.fb_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  k text;
  row_json jsonb := to_jsonb(new);
  lines text := '';
  i integer := 3;
begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
  if k is null then return new; end if;
  -- tg_argv: 0 subject, 1 recipient, 2 admin url, then pairs (label, column)
  while i + 1 < tg_nargs loop
    if coalesce(row_json ->> tg_argv[i + 1], '') <> '' then
      lines := lines || tg_argv[i] || ': ' || (row_json ->> tg_argv[i + 1]) || E'\\n';
    end if;
    i := i + 2;
  end loop;
  perform net.http_post(
    url := 'https://api.resend.com/emails',
    headers := jsonb_build_object('Authorization', 'Bearer ' || k, 'Content-Type', 'application/json'),
    body := jsonb_build_object(
      'from', ${lit(`${a.fromName || 'Obavestenja'} <onboarding@resend.dev>`)},
      'to', jsonb_build_array(tg_argv[1]),
      'subject', tg_argv[0] || ' br. ' || new.id,
      'text', tg_argv[0] || ' br. ' || new.id || E'\\n\\n' || lines || E'\\nPregled: ' || tg_argv[2]
    )
  );
  return new;
exception when others then
  return new; -- an e-mail problem must never block a submission
end $$;
revoke all on function public.fb_notify() from public, anon, authenticated;`];

  for (const m of modules) {
    const subject = a.subjects?.[m.id];
    if (!subject) continue;
    const pairs = m.fields
      .filter((f) => f.public && ['text', 'integer', 'date'].includes(f.type))
      .flatMap((f) => [f.label.sr, f.name]);
    const args = [subject, a.email, adminUrl, ...pairs].map(lit).join(', ');
    out.push(`drop trigger if exists fb_notify on public.${ident(m.table)};
create trigger fb_notify after insert on public.${ident(m.table)} for each row execute function public.fb_notify(${args});`);
  }
  return out.join('\n\n') + '\n';
}

export function loadSite(slug) {
  const config = JSON.parse(readFileSync(join(ROOT, 'sites', slug, 'site.config.json'), 'utf8'));
  const modules = config.modules.map((id) => JSON.parse(readFileSync(join(ROOT, 'modules', `${id}.json`), 'utf8')));
  modules.forEach((m, i) => { if (m.id !== config.modules[i]) throw new Error(`modules/${config.modules[i]}.json has id "${m.id}"`); });
  return { config, modules };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const slug = process.argv[2];
  if (!slug) { console.error('usage: node tools/gen-sql.mjs <site-slug>'); process.exit(1); }
  const { config, modules } = loadSite(slug);
  const sql = generateSql(modules, { maxPerMinute: config.maxPerMinute ?? 20, siteSlug: slug });
  const target = join(ROOT, 'sites', slug, 'schema.sql');
  writeFileSync(target, sql);
  console.log(`wrote ${target}`);
}
