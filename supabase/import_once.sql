-- One-time data import. Apply, run scripts/import-to-supabase.sh, then drop
-- (supabase/import_drop.sql). The token is stored hashed and checked on every call.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table if not exists private.import_token (hash text primary key, expires_at timestamptz not null);

create or replace function public._import(p_token text, p_table text, p_rows jsonb)
returns integer
language plpgsql security definer set search_path = public, extensions as $$
declare cols text; n integer;
begin
  if not exists (select 1 from private.import_token
                 where hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and expires_at > now()) then
    raise exception 'not allowed';
  end if;
  if p_table not in ('authorities', 'contractors', 'roads', 'projects', 'reports', 'report_events',
                     'confirmations', 'ride_bumps') then
    raise exception 'bad table';
  end if;
  if jsonb_array_length(p_rows) = 0 then return 0; end if;
  select string_agg(quote_ident(k), ', ') into cols from jsonb_object_keys(p_rows -> 0) k;
  if p_table = 'reports' then
    alter table public.reports disable trigger reports_route;
    alter table public.reports disable trigger reports_log;
  end if;
  execute format('insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1)',
                 p_table, cols, cols, p_table) using p_rows;
  get diagnostics n = row_count;
  if p_table = 'reports' then
    alter table public.reports enable trigger reports_route;
    alter table public.reports enable trigger reports_log;
  end if;
  return n;
end $$;
revoke all on function public._import(text, text, jsonb) from public;
grant execute on function public._import(text, text, jsonb) to anon;
