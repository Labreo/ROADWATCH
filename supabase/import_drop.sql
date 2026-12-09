drop function if exists public._import(text, text, jsonb);
drop table if exists private.import_token;
-- Identity counters continue after the imported ids.
select setval(pg_get_serial_sequence('public.' || t, 'id'), greatest(1, coalesce(m, 0)))
from (values ('authorities', (select max(id) from public.authorities)), ('contractors', (select max(id) from public.contractors)),
             ('roads', (select max(id) from public.roads)), ('projects', (select max(id) from public.projects)),
             ('reports', (select max(id) from public.reports)), ('report_events', (select max(id) from public.report_events)),
             ('confirmations', (select max(id) from public.confirmations)), ('ride_bumps', (select max(id) from public.ride_bumps))) v(t, m);
