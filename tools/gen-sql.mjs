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

function moduleSql(m, { maxPerMinute, rateLimit }) {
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
create trigger fb_rate_limit before insert on ${q} for each row execute function public.fb_rate_limit(${Number(maxPerMinute)});
drop trigger if exists fb_ip_limit on ${q};
create trigger fb_ip_limit before insert on ${q} for each row execute function public.fb_ip_limit(${Number(rateLimit.perIp10min)}, ${Number(rateLimit.perIpDay)});`);

  // checked for every module, so switching publicList on later can never expose a phone or e-mail
  for (const f of m.fields) {
    if (f.public && ['phone', 'email'].includes(f.type)) throw new Error(`${m.id}.${f.name}: phone/email fields can never be public`);
  }
  if (m.publicList) {
    const pubCols = ['id', 'created_at', ...m.fields.filter((f) => f.public).map((f) => ident(f.name))];
    out.push(`drop view if exists ${q}_public;
create view ${q}_public with (security_barrier = true) as
  select ${pubCols.join(', ')}
  from ${q}
  where status = 'approved';
revoke all on ${q}_public from anon, authenticated;
grant select on ${q}_public to anon, authenticated;`);
  } else {
    // Turning a list off must also remove the view on a live database: hiding the page alone leaves the rows
    // readable to anyone who calls the API directly.
    out.push(`drop view if exists ${q}_public;`);
  }
  // publicCount: anyone may learn HOW MANY rows are open (status pending), nothing else — no rows, no columns.
  if (m.publicCount) {
    out.push(`create or replace function public.fb_count_${t}() returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::integer from ${q} where status = 'pending';
$$;
revoke all on function public.fb_count_${t}() from public;
grant execute on function public.fb_count_${t}() to anon, authenticated;`);
  } else {
    out.push(`drop function if exists public.fb_count_${t}();`);
  }
  return out.join('\n');
}

// Per-visitor limit defaults. Generous on purpose: a Red Cross desk or a volunteer entering requests for several
// families shares one address, and mobile carriers put many phones behind one address (CGNAT).
export const RATE_LIMIT_DEFAULTS = { perIp10min: 5, perIpDay: 20, ipHeader: 'cf-connecting-ip' };

export function generateSql(modules, { maxPerMinute = 20, siteSlug = '', rateLimit = {} } = {}) {
  const rl = { ...RATE_LIMIT_DEFAULTS, ...rateLimit };
  if (!/^[a-z0-9-]+$/.test(rl.ipHeader)) throw new Error(`rateLimit.ipHeader "${rl.ipHeader}" is not a plain header name`);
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

-- Per-visitor limit. The visitor's IP is never stored: only sha256(secret salt || IP), and only for 24 hours.
-- The IP comes from the "${rl.ipHeader}" header, which the hosting proxy sets itself (a visitor cannot fake it).
-- No header (e.g. a call from the SQL Editor) → this limit is skipped and only the per-table limit applies.
create table if not exists public.fb_settings (key text primary key, value text not null);
alter table public.fb_settings enable row level security;
revoke all on public.fb_settings from anon, authenticated;
insert into public.fb_settings (key, value) values ('ip_salt', gen_random_uuid()::text || gen_random_uuid()::text)
  on conflict (key) do nothing;

create table if not exists public.fb_ip_hits (
  ip_hash text not null,
  tbl text not null,
  created_at timestamptz not null default now()
);
create index if not exists fb_ip_hits_hash_time on public.fb_ip_hits (ip_hash, created_at);
alter table public.fb_ip_hits enable row level security;
revoke all on public.fb_ip_hits from anon, authenticated;

-- tg_argv: 0 = max per 10 minutes, 1 = max per 24 hours (counted across all forms)
create or replace function public.fb_ip_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  ip text := nullif(trim(coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json ->> ${lit(rl.ipHeader)}), '');
  h text;
  n10 integer;
  nday integer;
begin
  if ip is null or public.is_admin() then return new; end if;
  -- One IPv6 connection gets a whole /64 block (2^64 addresses), so a bot could use a fresh address per submission:
  -- count the /64 as one visitor. IPv4 stays as is. Anything unparsable is hashed as plain text.
  begin
    if family(ip::inet) = 6 then ip := host(network(set_masklen(ip::inet, 64))) || '/64'; end if;
  exception when others then null;
  end;
  select encode(sha256(convert_to(s.value || ip, 'UTF8')), 'hex') into h from public.fb_settings s where s.key = 'ip_salt';
  delete from public.fb_ip_hits where created_at < now() - interval '24 hours';
  select count(*) filter (where created_at > now() - interval '10 minutes'), count(*) into n10, nday
    from public.fb_ip_hits where ip_hash = h;
  if n10 >= tg_argv[0]::integer or nday >= tg_argv[1]::integer then
    raise exception 'rate_limited_ip' using errcode = 'P0001', hint = 'Too many submissions from this address, try again later.';
  end if;
  insert into public.fb_ip_hits (ip_hash, tbl) values (h, tg_table_name);
  return new;
end $$;
revoke all on function public.fb_ip_limit() from public, anon, authenticated;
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

-- ───────────── flood cleanup ─────────────
-- Counts (and with really => true deletes) PENDING rows created in a time window, in every form table.
-- Approved, matched and closed rows are never touched. Callable only from the Supabase SQL Editor:
--   select * from public.fb_flood_cleanup('2026-12-14 10:00 Europe/Belgrade', '2026-12-14 11:00 Europe/Belgrade');
--   select * from public.fb_flood_cleanup('2026-12-14 10:00 Europe/Belgrade', '2026-12-14 11:00 Europe/Belgrade', really => true);
create or replace function public.fb_flood_cleanup(since timestamptz, until timestamptz, really boolean default false)
returns table (form_table text, pending_rows bigint)
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  foreach t in array array[${modules.map((m) => lit(ident(m.table))).join(', ')}] loop
    form_table := t;
    if really then
      execute format('with d as (delete from public.%I where status = ''pending'' and created_at >= $1 and created_at < $2 returning 1) select count(*) from d', t)
        into pending_rows using since, until;
    else
      execute format('select count(*) from public.%I where status = ''pending'' and created_at >= $1 and created_at < $2', t)
        into pending_rows using since, until;
    end if;
    return next;
  end loop;
end $$;
revoke all on function public.fb_flood_cleanup(timestamptz, timestamptz, boolean) from public, anon, authenticated;
drop function if exists public.fb_debug_headers();

-- ───────────── LAST STEP: make yourself an admin (replace the e-mail, remove the two dashes, run) ─────────────
-- insert into public.admins (email) values ('your-email@example.com') on conflict do nothing;
`;
  return [head, ...modules.map((m) => moduleSql(m, { maxPerMinute, rateLimit: rl })), matches, purge].join('\n\n');
}

// E-mail alerts on every new submission (Supabase only: uses the pg_net and Vault extensions).
// Sent through Resend; the API key lives in Supabase Vault under the name 'resend_api_key', never in files.
// The e-mail carries only the entry number and fields marked "public" (short ones) — never names, phones,
// addresses or free text — so personal data is not copied into mailboxes.
export function generateAlertsSql(config, modules) {
  const a = config.alerts;
  if (!a?.email) return null;
  const maxPerHour = Number(a.maxPerHour ?? 10);
  if (!Number.isInteger(maxPerHour) || maxPerHour < 1) throw new Error('alerts.maxPerHour must be a positive integer');
  const adminUrl = config.domain ? `https://${config.domain}/#/admin` : '#/admin';
  const out = [`-- Generated by tools/gen-sql.mjs for site "${config.slug}": e-mail alerts. Run AFTER schema.sql and after
-- storing the Resend key:  select vault.create_secret('re_…', 'resend_api_key');
-- Running it again is safe.
set client_min_messages = warning;
create extension if not exists pg_net with schema extensions;

-- Alert throttle: at most ${maxPerHour} alerts an hour. The next one is a single "unusual activity" warning, then
-- silence until the hour passes. A bot flood therefore cannot use up the daily e-mail quota (Resend free tier:
-- 100/day) and leave the coordinator blind to real submissions for the rest of the day.
create table if not exists public.fb_alert_log (
  sent_at timestamptz not null default now(),
  kind text not null
);
alter table public.fb_alert_log enable row level security;
revoke all on public.fb_alert_log from anon, authenticated;

create or replace function public.fb_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  k text;
  row_json jsonb := to_jsonb(new);
  lines text := '';
  i integer := 3;
  sent integer;
begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
  if k is null then return new; end if;
  perform pg_advisory_xact_lock(hashtext('fb_notify'));  -- two simultaneous inserts must not both send the warning
  delete from public.fb_alert_log where sent_at < now() - interval '1 hour';
  select count(*) into sent from public.fb_alert_log;
  if sent > ${maxPerHour} then return new; end if;
  if sent = ${maxPerHour} then
    perform net.http_post(
      url := 'https://api.resend.com/emails',
      headers := jsonb_build_object('Authorization', 'Bearer ' || k, 'Content-Type', 'application/json'),
      body := jsonb_build_object(
        'from', ${lit(`${a.fromName || 'Obavestenja'} <onboarding@resend.dev>`)},
        'to', jsonb_build_array(tg_argv[1]),
        'subject', ${lit(`Neuobičajena aktivnost: više od ${maxPerHour} prijava za sat vremena`)},
        'text', ${lit(`Stiglo je više od ${maxPerHour} novih prijava u poslednjih sat vremena. To može biti napad botova.\n\nDalja obaveštenja su pauzirana dok ne prođe sat vremena. Prijave se i dalje primaju i čekaju u adminu.\n\nProverite: `)} || tg_argv[2]
      )
    );
    insert into public.fb_alert_log (kind) values ('warning');
    return new;
  end if;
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
  insert into public.fb_alert_log (kind) values ('alert');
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

// Daily summary e-mail (Supabase only: pg_cron + pg_net + Vault). One e-mail every morning, even when nothing happened,
// so a MISSING e-mail means something is broken (paused project, e-mail key revoked, quota used up).
// Like the alerts it carries only counts and entry numbers — never names, phones, addresses or free text.
// Contents: what waits and for how long; placements made 3 days ago (call to check on the family — exploitation tends
// to happen after placement, not before); a backup reminder; the data-deletion date once it is within 30 days.
export function generateDigestSql(config, modules) {
  const a = config.alerts;
  if (!a?.email || a.digestUtcHour === undefined) return null;
  const hour = Number(a.digestUtcHour);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new Error('alerts.digestUtcHour must be an integer 0–23');
  const retention = config.retentionUntil;
  if (retention && !/^\d{4}-\d{2}-\d{2}$/.test(retention)) throw new Error('retentionUntil must be YYYY-MM-DD');
  const adminUrl = config.domain ? `https://${config.domain}/#/admin` : '#/admin';
  const forms = modules.map((m) => ({ table: ident(m.table), label: (m.listTitle ?? m.title)?.sr ?? m.table }));
  const labelOf = (expr) => `case ${expr} ${forms.map((f) => `when ${lit(f.table)} then ${lit(f.label)}`).join(' ')} else ${expr} end`;

  const perForm = forms.map((f) => `  select count(*), min(created_at) into n_pending, oldest from public.${f.table} where status = 'pending' and created_at <= as_of;
  select count(*) into n_new from public.${f.table} where created_at > as_of - interval '24 hours' and created_at <= as_of;
  txt := txt || ${lit(`- ${f.label}: `)} || n_pending
    || case when oldest is not null then ' (najduže čeka ' || floor(extract(epoch from as_of - oldest) / 3600)::integer || ' h)' else '' end
    || ', novih za 24 h: ' || n_new || E'\\n';`).join('\n');

  return `-- Generated by tools/gen-sql.mjs for site "${config.slug}": daily summary e-mail at ${hour}:00 UTC.
-- Run AFTER alerts.sql. Needs the pg_cron extension (Supabase: Integrations → Cron). Running it again is safe.
set client_min_messages = warning;
create extension if not exists pg_cron with schema pg_catalog;

create or replace function public.fb_daily_digest(as_of timestamptz default now()) returns void
language plpgsql security definer set search_path = public as $$
declare
  k text;
  txt text := E'Čeka na obradu:\\n';
  n_pending bigint;
  oldest timestamptz;
  n_new bigint;
  r record;
  checks text := '';
  days_left integer;
begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
  if k is null then return; end if;
${perForm}
  for r in select from_table, from_id, to_table, to_id from public.matches
           where created_at > as_of - interval '4 days' and created_at <= as_of - interval '3 days' order by id loop
    checks := checks || '- ' || ${labelOf('r.from_table')} || ' br. ' || r.from_id || ' ↔ ' || ${labelOf('r.to_table')} || ' br. ' || r.to_id || E'\\n';
  end loop;
  if checks <> '' then
    txt := txt || E'\\nProvera posle smeštaja (povezani pre 3 dana): pozovite gosta i domaćina i pitajte kako je.\\n' || checks;
  end if;
${retention ? `  days_left := date ${lit(retention)} - (as_of at time zone 'Europe/Belgrade')::date;
  if days_left <= 30 then
    txt := txt || E'\\nROK ZA BRISANJE PODATAKA (obećan u obaveštenju o privatnosti): ${retention.split('-').reverse().join('.')}. — još ' || days_left || E' dana. Uputstvo: PLAYBOOK.md, odeljak 6.\\n';
  end if;` : ''}
  txt := txt || E'\\nRezervna kopija: u adminu, na svakom tabu (i "Povezivanja") kliknite "Preuzmi CSV" i sačuvajte na šifrovani disk. Starije kopije obrišite.\\n'
    || E'\\nOvaj mejl stiže svakog jutra. Ako jednog jutra ne stigne, nešto ne radi — proverite sajt i admin.\\n'
    || 'Admin: ' || ${lit(adminUrl)};
  perform net.http_post(
    url := 'https://api.resend.com/emails',
    headers := jsonb_build_object('Authorization', 'Bearer ' || k, 'Content-Type', 'application/json'),
    body := jsonb_build_object(
      'from', ${lit(`${a.fromName || 'Obavestenja'} <onboarding@resend.dev>`)},
      'to', jsonb_build_array(${lit(a.email)}),
      'subject', 'Dnevni pregled ' || to_char(as_of at time zone 'Europe/Belgrade', 'DD.MM.YYYY'),
      'text', txt
    )
  );
end $$;
revoke all on function public.fb_daily_digest(timestamptz) from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'fb_daily_digest';
select cron.schedule('fb_daily_digest', '0 ${hour} * * *', 'select public.fb_daily_digest()');
`;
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
