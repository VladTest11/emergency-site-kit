-- Security tests for the generated schema (housing modules). Every block raises 'FAIL: …' on a broken rule.
-- Run by test/sql/run.sh against a throwaway Postgres container.
\set ON_ERROR_STOP 1

insert into public.admins (email) values ('admin@example.org');

-- ───────── anonymous visitor ─────────
set role anon;
set request.jwt.claims = '{"role":"anon"}';

insert into public.housing_offers (consent, area, kind, capacity, available_from, contact_name, phone, address, description)
values (true, 'Obrenovac, Zvečka', 'room', 3, '2026-12-14', 'Pera Perić', '064 123 4567', 'Ulica 1', 'Topla soba, kupatilo.');
\echo PASS anon can submit a valid offer

insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration, offer_ref)
values (true, 'Mika Mikić', '+381 65 222 3333', 4, '2026-12-14', 'month', 1);
\echo PASS anon can submit a request

do $$ begin
  begin perform * from public.housing_offers; raise exception 'FAIL: anon can read offers table';
  exception when insufficient_privilege then null; end;
  begin perform * from public.housing_requests; raise exception 'FAIL: anon can read requests table';
  exception when insufficient_privilege then null; end;
  if (select count(*) from public.housing_offers_public) <> 0 then raise exception 'FAIL: pending offer visible publicly'; end if;
  begin perform 1 from pg_class where relname = 'housing_requests_public';
    if found then raise exception 'FAIL: requests have a public view'; end if; end;
end $$;
\echo PASS anon cannot read tables, pending offers are not public, requests have no public view

do $$ begin
  begin
    insert into public.housing_offers (consent, area, kind, capacity, available_from, contact_name, phone, address, status)
    values (true, 'X', 'room', 1, '2026-12-14', 'A', '0641234567', 'B', 'approved');
    raise exception 'FAIL: anon could set status';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.housing_offers (consent, area, kind, capacity, available_from, contact_name, phone, address, hp)
    values (true, 'X', 'room', 1, '2026-12-14', 'A', '0641234567', 'B', 'http://spam');
    raise exception 'FAIL: honeypot not enforced';
  exception when check_violation then null; end;
  begin
    insert into public.housing_offers (consent, area, kind, capacity, available_from, contact_name, phone, address, description)
    values (true, 'X', 'room', 1, '2026-12-14', 'A', '0641234567', 'B', 'zovite 064/123-4567');
    raise exception 'FAIL: phone number in public description accepted';
  exception when check_violation then null; end;
  begin
    insert into public.housing_offers (consent, area, kind, capacity, available_from, contact_name, phone, address, description)
    values (true, 'X', 'room', 1, '2026-12-14', 'A', '0641234567', 'B', 'pisite na pera@example.org');
    raise exception 'FAIL: e-mail in public description accepted';
  exception when check_violation then null; end;
  begin
    insert into public.housing_offers (consent, area, kind, capacity, available_from, contact_name, phone, address)
    values (true, 'X', 'room', 1, '2026-12-14', 'A', 'call me', 'B');
    raise exception 'FAIL: invalid phone accepted';
  exception when check_violation then null; end;
  begin
    insert into public.housing_offers (consent, area, kind, capacity, available_from, contact_name, phone, address)
    values (false, 'X', 'room', 1, '2026-12-14', 'A', '0641234567', 'B');
    raise exception 'FAIL: submission without consent accepted';
  exception when check_violation then null; end;
  begin
    insert into public.housing_offers (consent, area, kind, capacity, available_from, available_until, contact_name, phone, address)
    values (true, 'X', 'room', 1, '2026-12-14', '2026-12-01', 'A', '0641234567', 'B');
    raise exception 'FAIL: end date before start date accepted';
  exception when check_violation then null; end;
  begin
    insert into public.housing_offers (consent, area, kind, capacity, available_from, contact_name, phone, address)
    values (true, 'X', 'castle', 1, '2026-12-14', 'A', '0641234567', 'B');
    raise exception 'FAIL: unknown select option accepted';
  exception when check_violation then null; end;
  begin
    insert into public.housing_offers (consent, kind, capacity, available_from, contact_name, phone, address)
    values (true, 'room', 1, '2026-12-14', 'A', '0641234567', 'B');
    raise exception 'FAIL: missing required field accepted';
  exception when check_violation then null; end;
  begin update public.housing_offers set status = 'approved'; raise exception 'FAIL: anon can update';
  exception when insufficient_privilege then null; end;
  begin delete from public.housing_offers; raise exception 'FAIL: anon can delete';
  exception when insufficient_privilege then null; end;
  begin insert into public.matches (from_table, from_id, to_table, to_id) values ('a', 1, 'b', 1); raise exception 'FAIL: anon can write matches';
  exception when insufficient_privilege then null; end;
  begin perform public.fb_purge(0); raise exception 'FAIL: anon can purge';
  exception when insufficient_privilege then null; end;
end $$;
\echo PASS status/honeypot/contact-in-text/phone/consent/date-order/options/required/update/delete/matches/purge rules hold for anon

-- ───────── logged-in user who is NOT an admin ─────────
reset role;
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","email":"stranger@example.org"}';
do $$ declare n int; begin
  if (select count(*) from public.housing_offers) <> 0 then raise exception 'FAIL: non-admin sees offers'; end if;
  if (select count(*) from public.housing_requests) <> 0 then raise exception 'FAIL: non-admin sees requests'; end if;
  update public.housing_offers set status = 'approved';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: non-admin updated % rows', n; end if;
end $$;
\echo PASS logged-in non-admin sees and changes nothing

-- ───────── admin ─────────
reset role;
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","email":"Admin@Example.org"}';
do $$ begin
  if (select count(*) from public.housing_offers) <> 1 then raise exception 'FAIL: admin does not see the offer'; end if;
  if (select count(*) from public.housing_requests) <> 1 then raise exception 'FAIL: admin does not see the request'; end if;
  update public.housing_offers set status = 'approved', admin_note = 'called, ok';
  insert into public.matches (from_table, from_id, to_table, to_id, note) values ('housing_requests', 1, 'housing_offers', 1, 'test');
  if (select created_by from public.matches limit 1) <> 'Admin@Example.org' then raise exception 'FAIL: match author not recorded'; end if;
end $$;
\echo PASS admin (case-insensitive e-mail) reads all, approves, records a match

-- ───────── public view after approval ─────────
reset role;
set role anon;
set request.jwt.claims = '{"role":"anon"}';
do $$ begin
  if (select count(*) from public.housing_offers_public) <> 1 then raise exception 'FAIL: approved offer not public'; end if;
  if exists (select 1 from information_schema.columns where table_name = 'housing_offers_public'
             and column_name in ('contact_name', 'phone', 'email', 'address', 'host_note', 'admin_note', 'status', 'hp')) then
    raise exception 'FAIL: public view exposes a private column';
  end if;
end $$;
\echo PASS approved offer is public and the view has no private columns

-- ───────── flood protection ─────────
do $$ begin
  for i in 1..25 loop
    insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
    values (true, 'Flood', '0641234567', 1, '2026-12-14', 'days');
  end loop;
  raise exception 'FAIL: 26 inserts in a minute were accepted';
exception when raise_exception then
  if sqlerrm <> 'rate_limited' then raise; end if;
end $$;
\echo PASS rate limit stops a flood

reset role;
\echo ALL SQL TESTS PASSED
