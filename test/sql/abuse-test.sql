-- Abuse protection: per-visitor limit (fb_ip_limit) and flood cleanup (fb_flood_cleanup).
-- Run by test/sql/run.sh after rls-test.sql, on emptied form tables. Assumes rateLimit 5 / 10 min, 20 / day and the
-- default ipHeader "cf-connecting-ip" (the Barič config). Every block raises 'FAIL: …' on a broken rule.
\set ON_ERROR_STOP 1

-- ───────── per-visitor limit ─────────
set role anon;
set request.jwt.claims = '{"role":"anon"}';
set request.headers = '{"cf-connecting-ip":"203.0.113.7"}';
do $$ begin
  for i in 1..3 loop
    insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
    values (true, 'Ip Test', '0641234567', 1, '2026-12-14', 'days');
  end loop;
  for i in 1..2 loop
    insert into public.housing_offers (consent, area, kind, capacity, available_from, contact_name, phone, address)
    values (true, 'Obrenovac', 'room', 1, '2026-12-14', 'Ip Test', '0641234567', 'Ulica 1');
  end loop;
end $$;
\echo PASS 5 submissions from one address in 10 minutes are accepted (across both forms)

do $$ begin
  insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
  values (true, 'Ip Test', '0641234567', 1, '2026-12-14', 'days');
  raise exception 'FAIL: 6th submission from one address in 10 minutes was accepted';
exception when raise_exception then
  if sqlerrm <> 'rate_limited_ip' then raise; end if;
end $$;
\echo PASS the 6th submission from the same address is refused with rate_limited_ip

-- a forged x-forwarded-for must not reset the count (the key is the proxy-set header)
set request.headers = '{"cf-connecting-ip":"203.0.113.7","x-forwarded-for":"1.2.3.4"}';
do $$ begin
  insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
  values (true, 'Ip Test', '0641234567', 1, '2026-12-14', 'days');
  raise exception 'FAIL: a forged x-forwarded-for bypassed the limit';
exception when raise_exception then
  if sqlerrm <> 'rate_limited_ip' then raise; end if;
end $$;
\echo PASS a forged x-forwarded-for does not bypass the limit

set request.headers = '{"cf-connecting-ip":"198.51.100.9"}';
insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
values (true, 'Other', '0641234567', 1, '2026-12-14', 'days');
\echo PASS a different address can still submit

-- IPv6: five different addresses in one /64 count as one visitor; the 6th is refused
do $$ begin
  for i in 1..5 loop
    perform set_config('request.headers', format('{"cf-connecting-ip":"2001:db8:aa:bb::%s"}', i), true);
    insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
    values (true, 'V6', '0641234567', 1, '2026-12-14', 'days');
  end loop;
  perform set_config('request.headers', '{"cf-connecting-ip":"2001:db8:aa:bb:ffff:1:2:3"}', true);
  begin
    insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
    values (true, 'V6', '0641234567', 1, '2026-12-14', 'days');
    raise exception 'FAIL: a 6th IPv6 address in the same /64 was accepted';
  exception when raise_exception then
    if sqlerrm <> 'rate_limited_ip' then raise; end if;
  end;
end $$;
\echo PASS IPv6 addresses in one /64 share one limit
set request.headers = '{"cf-connecting-ip":"not an address"}';
insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
values (true, 'Garbage header', '0641234567', 1, '2026-12-14', 'days');
\echo PASS an unparsable header does not block the submission

set request.headers = '';
insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
values (true, 'No header', '0641234567', 1, '2026-12-14', 'days');
\echo PASS without the header the per-visitor limit is skipped

do $$ begin
  begin perform * from public.fb_ip_hits; raise exception 'FAIL: anon can read fb_ip_hits';
  exception when insufficient_privilege then null; end;
  begin perform * from public.fb_settings; raise exception 'FAIL: anon can read fb_settings (the salt)';
  exception when insufficient_privilege then null; end;
  begin perform public.fb_flood_cleanup(now() - interval '1 hour', now(), true); raise exception 'FAIL: anon can run fb_flood_cleanup';
  exception when insufficient_privilege then null; end;
  begin perform public.fb_ip_limit(); raise exception 'FAIL: anon can call fb_ip_limit';
  exception when insufficient_privilege or feature_not_supported then null; end;
end $$;
\echo PASS anon cannot read the hits or the salt, nor run the cleanup

-- admin is exempt even from a blocked address
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","email":"admin@example.org"}';
set request.headers = '{"cf-connecting-ip":"203.0.113.7"}';
insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
values (true, 'Admin entry', '0641234567', 1, '2026-12-14', 'days');
\echo PASS an admin can submit from a blocked address

reset role;
reset request.jwt.claims;
reset request.headers;

do $$ begin
  if exists (select 1 from public.fb_ip_hits where ip_hash ~ '203|198\.51' or char_length(ip_hash) <> 64) then
    raise exception 'FAIL: fb_ip_hits holds something other than a sha256 hex hash';
  end if;
  if (select count(distinct ip_hash) from public.fb_ip_hits) <> 4 then
    raise exception 'FAIL: expected hits from exactly 4 visitors (2 IPv4, 1 IPv6 /64, 1 unparsable), got %', (select count(distinct ip_hash) from public.fb_ip_hits);
  end if;
end $$;
\echo PASS only salted hashes are stored, never the address

-- daily cap: 20 hits 2 hours ago block the address even though the last 10 minutes are empty;
-- a hit older than 24 hours is purged by the next submission
insert into public.fb_ip_hits (ip_hash, tbl, created_at)
select encode(sha256(convert_to(s.value || '192.0.2.50', 'UTF8')), 'hex'), 'housing_requests', now() - interval '2 hours'
from public.fb_settings s, generate_series(1, 20) where s.key = 'ip_salt';
insert into public.fb_ip_hits (ip_hash, tbl, created_at) values ('old', 'housing_requests', now() - interval '25 hours');
set role anon;
set request.jwt.claims = '{"role":"anon"}';
set request.headers = '{"cf-connecting-ip":"192.0.2.50"}';
do $$ begin
  insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
  values (true, 'Daily', '0641234567', 1, '2026-12-14', 'days');
  raise exception 'FAIL: daily cap not enforced';
exception when raise_exception then
  if sqlerrm <> 'rate_limited_ip' then raise; end if;
end $$;
\echo PASS the daily cap blocks an address with 20 submissions in 24 hours
set request.headers = '{"cf-connecting-ip":"192.0.2.51"}';
insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
values (true, 'Purge trigger', '0641234567', 1, '2026-12-14', 'days');
reset role;
reset request.jwt.claims;
reset request.headers;
do $$ begin
  if exists (select 1 from public.fb_ip_hits where ip_hash = 'old') then raise exception 'FAIL: hit older than 24 h not purged'; end if;
end $$;
\echo PASS hits older than 24 hours are purged

-- ───────── flood cleanup ─────────
update public.housing_requests set status = 'approved' where contact_name = 'Other';
do $$ declare total bigint; before_n bigint; begin
  select count(*) into before_n from public.housing_requests;
  select sum(pending_rows) into total from public.fb_flood_cleanup(now() - interval '1 hour', now() + interval '1 minute');
  if total <> (select count(*) from public.housing_requests where status = 'pending')
              + (select count(*) from public.housing_offers where status = 'pending') then
    raise exception 'FAIL: dry run counted % pending rows', total;
  end if;
  if (select count(*) from public.housing_requests) <> before_n then raise exception 'FAIL: dry run deleted rows'; end if;
end $$;
\echo PASS fb_flood_cleanup without really => true only counts
select * from public.fb_flood_cleanup(now() - interval '1 hour', now() + interval '1 minute', really => true);
do $$ begin
  if exists (select 1 from public.housing_requests where status = 'pending') or exists (select 1 from public.housing_offers where status = 'pending') then
    raise exception 'FAIL: pending rows left after cleanup';
  end if;
  if not exists (select 1 from public.housing_requests where contact_name = 'Other' and status = 'approved') then
    raise exception 'FAIL: cleanup deleted an approved row';
  end if;
end $$;
\echo PASS fb_flood_cleanup deletes pending rows in the window and leaves approved ones
\echo ALL ABUSE TESTS PASSED
