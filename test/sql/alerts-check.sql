\set ON_ERROR_STOP 1
set role anon;
insert into public.housing_offers (consent, area, kind, capacity, available_from, contact_name, phone, address, description)
values (true, 'Obrenovac, Zvečka', 'room', 3, '2026-12-14', 'Pera Perić', '064 123 4567', 'Ulica 1', 'Topla soba');
insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
values (true, 'Mika Mikić', '0652223333', 4, '2026-12-14', 'month');
reset role;
do $$ declare b text; n int; begin
  select count(*) into n from net.calls; if n <> 2 then raise exception 'FAIL: expected 2 e-mail calls, got %', n; end if;
  select string_agg(body::text, ' ') into b from net.calls;
  if b ~ '(Pera|Mika|064 123|0652223333|Ulica 1|Topla soba)' then raise exception 'FAIL: personal data in e-mail: %', b; end if;
  if b !~ 'Nova ponuda smeštaja br\. 1' or b !~ 'Novi zahtev za smeštaj br\. 1' then raise exception 'FAIL: subjects missing: %', b; end if;
  if b !~ 'Obrenovac, Zvečka' then raise exception 'FAIL: public area missing from offer alert'; end if;
  if (select headers->>'Authorization' from net.calls limit 1) <> 'Bearer re_test_key' then raise exception 'FAIL: key not used'; end if;
end $$;
\echo PASS one alert per submission, subjects right, no names/phones/addresses/free text
select body->>'subject' as subject, body->>'text' as text from net.calls;
-- a broken e-mail call must not block submissions
create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000)
returns bigint language plpgsql as $$ begin raise exception 'network down'; end $$;
set role anon;
insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
values (true, 'X', '0641234567', 1, '2026-12-14', 'days');
reset role;
\echo PASS submission still saved when the e-mail call fails
