-- Tests alerts.sql against stand-ins for Supabase's pg_net (net.http_post) and Vault, which plain Postgres lacks.
-- Checks: an anonymous submission triggers exactly one e-mail request, with no personal data in it,
-- and a failing e-mail call never blocks the submission.
\set ON_ERROR_STOP 1
create schema if not exists extensions;
create schema if not exists net;
create table net.calls (url text, headers jsonb, body jsonb);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000)
returns bigint language sql as $$ insert into net.calls values (url, headers, body); select 1::bigint $$;
create schema if not exists vault;
create table vault.secrets_store (name text, secret text);
create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets_store;
insert into vault.secrets_store values ('resend_api_key', 're_test_key');
