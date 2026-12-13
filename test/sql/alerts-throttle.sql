-- Alert throttle: with alerts.maxPerHour = 10 (Barič config), 12 submissions in an hour give 10 normal e-mails,
-- then exactly one "Neuobičajena aktivnost" warning, then silence. Every submission is still saved.
-- Run by test/sql/run.sh after alerts-check.sql (which left net.http_post failing on purpose).
\set ON_ERROR_STOP 1
create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000)
returns bigint language sql as $$ insert into net.calls values (url, headers, body); select 1::bigint $$;
truncate net.calls;
truncate public.fb_alert_log;
truncate public.housing_requests restart identity;

set role anon;
do $$ begin
  for i in 1..12 loop
    insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
    values (true, 'Flood', '0641234567', 1, '2026-12-14', 'days');
  end loop;
end $$;
reset role;

do $$ declare n int; w int; begin
  if (select count(*) from public.housing_requests) <> 12 then raise exception 'FAIL: not every submission was saved'; end if;
  select count(*), count(*) filter (where body->>'subject' like 'Neuobičajena aktivnost%') into n, w from net.calls;
  if n <> 11 or w <> 1 then raise exception 'FAIL: expected 11 e-mails (10 alerts + 1 warning), got % with % warnings', n, w; end if;
  if (select body->>'subject' from net.calls offset 10 limit 1) not like 'Neuobičajena aktivnost%' then
    raise exception 'FAIL: the warning is not the 11th e-mail';
  end if;
end $$;
\echo PASS 12 submissions in an hour → 10 alerts, 1 warning, then silence; all 12 saved

update public.fb_alert_log set sent_at = now() - interval '61 minutes';
set role anon;
insert into public.housing_requests (consent, contact_name, phone, household_size, needed_from, duration)
values (true, 'Later', '0641234567', 1, '2026-12-14', 'days');
reset role;
do $$ begin
  if (select count(*) from net.calls) <> 12 then raise exception 'FAIL: alerts did not resume after the hour'; end if;
  if (select count(*) from public.fb_alert_log) <> 1 then raise exception 'FAIL: old alert log rows not purged'; end if;
end $$;
\echo PASS alerts resume once the hour has passed

set role anon;
do $$ begin
  begin perform * from public.fb_alert_log; raise exception 'FAIL: anon can read fb_alert_log';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
\echo PASS anon cannot read the alert log
