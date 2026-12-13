-- Daily summary e-mail (fb_daily_digest). Assumes the Barič config: digestUtcHour 8, retentionUntil 2027-06-30.
-- Run by test/sql/run.sh after the alert tests (net.calls / vault stand-ins come from alerts-test.sql).
\set ON_ERROR_STOP 1
truncate public.housing_offers, public.housing_requests, public.matches restart identity;
insert into public.housing_offers (created_at, consent, area, kind, capacity, available_from, contact_name, phone, address, description)
values (now() - interval '26 hours', true, 'Obrenovac', 'room', 2, '2026-12-14', 'Pera Perić', '0641112222', 'Ulica 1', 'Topla soba'),
       (now() - interval '2 hours', true, 'Barič', 'room', 1, '2026-12-14', 'Laza Lazić', '0643334444', 'Ulica 2', null);
insert into public.housing_offers (created_at, status, consent, area, kind, capacity, available_from, contact_name, phone, address)
values (now() - interval '1 hour', 'approved', true, 'Zvečka', 'room', 1, '2026-12-14', 'Objavljen', '0645556666', 'Ulica 3');
insert into public.housing_requests (created_at, consent, contact_name, phone, household_size, needed_from, duration)
values (now() - interval '5 hours', true, 'Mika Mikić', '0652223333', 4, '2026-12-14', 'month');
insert into public.matches (created_at, from_table, from_id, to_table, to_id) values
  (now() - interval '3 days 12 hours', 'housing_requests', 7, 'housing_offers', 4),
  (now() - interval '1 day', 'housing_requests', 8, 'housing_offers', 5),
  (now() - interval '5 days', 'housing_requests', 9, 'housing_offers', 6);
truncate net.calls;  -- the inserts above sent ordinary alerts; only the digest is checked below

select public.fb_daily_digest();
do $$ declare n int; b text; s text; begin
  select count(*) into n from net.calls;
  if n <> 1 then raise exception 'FAIL: expected 1 digest e-mail, got %', n; end if;
  select body->>'text', body->>'subject' into b, s from net.calls;
  if s !~ '^Dnevni pregled \d\d\.\d\d\.\d{4}$' then raise exception 'FAIL: subject %', s; end if;
  if position('- Ponude smeštaja: 2 (najduže čeka 26 h), novih za 24 h: 2' in b) = 0 then raise exception 'FAIL: offer line wrong: %', b; end if;
  if position('- Tražim smeštaj: 1 (najduže čeka 5 h), novih za 24 h: 1' in b) = 0 then raise exception 'FAIL: request line wrong: %', b; end if;
  if position('Tražim smeštaj br. 7 ↔ Ponude smeštaja br. 4' in b) = 0 then raise exception 'FAIL: 3-day placement check missing: %', b; end if;
  if b ~ 'br\. (8|9) ' or b ~ 'br\. (5|6)$' or b ~ 'br\. (5|6)\n' then raise exception 'FAIL: a placement outside the 3-day window was listed: %', b; end if;
  if b ~ '(Pera|Laza|Mika|Objavljen|0641112222|0643334444|0652223333|Ulica|Topla)' then raise exception 'FAIL: personal data in digest: %', b; end if;
  if position('Preuzmi CSV' in b) = 0 then raise exception 'FAIL: backup reminder missing'; end if;
  if (select body->'to'->>0 from net.calls) <> 'smestaj.baric@gmail.com' then raise exception 'FAIL: wrong recipient'; end if;
end $$;
\echo PASS digest: pending counts and waiting time, 3-day placement check, backup reminder, no personal data

truncate net.calls;
select public.fb_daily_digest('2027-05-01 08:00+00');
select public.fb_daily_digest('2027-06-10 08:00+00');
do $$ begin
  if (select body->>'text' from net.calls order by ctid limit 1) ~ 'ROK ZA BRISANJE' then
    raise exception 'FAIL: deletion reminder shown 60 days before the date';
  end if;
  if (select body->>'text' from net.calls order by ctid offset 1 limit 1) !~ 'ROK ZA BRISANJE PODATAKA .*30\.06\.2027\. — još 20 dana' then
    raise exception 'FAIL: deletion reminder missing 20 days before: %', (select body->>'text' from net.calls order by ctid offset 1 limit 1);
  end if;
end $$;
\echo PASS digest: data-deletion reminder appears only in the last 30 days

truncate public.housing_offers, public.housing_requests, public.matches restart identity;
truncate net.calls;
select public.fb_daily_digest();
do $$ begin
  if (select count(*) from net.calls) <> 1 then raise exception 'FAIL: no digest on a quiet day (it is the heartbeat)'; end if;
  if (select body->>'text' from net.calls) !~ 'Ponude smeštaja: 0, novih za 24 h: 0' then raise exception 'FAIL: quiet-day counts'; end if;
end $$;
\echo PASS digest is sent on a quiet day too, so a missing e-mail means something is broken

do $$ begin
  if (select count(*) from cron.job where jobname = 'fb_daily_digest') <> 1 then raise exception 'FAIL: expected exactly one scheduled digest job'; end if;
  if (select schedule from cron.job where jobname = 'fb_daily_digest') <> '0 8 * * *' then raise exception 'FAIL: wrong schedule'; end if;
end $$;
\echo PASS exactly one job, every day at 08:00 UTC (applying the file twice does not duplicate it)

set role anon;
do $$ begin
  begin perform public.fb_daily_digest(); raise exception 'FAIL: anon can trigger the digest';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
\echo PASS anon cannot trigger the digest
