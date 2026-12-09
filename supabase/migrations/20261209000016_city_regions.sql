-- City tab by region, and the three numbers the pitch says we measure.
--
-- Goa (Ponda, Panaji, Mapusa, Margao) is real OpenStreetMap data; Mumbai is
-- sample data. The City tab used to add them together. Each authority now has a
-- region, and the City functions take one (null = everything, as before).
--
-- city_overview() also returns `measures`:
--   days_to_repair      median days from report to its first "resolved", last 365 days
--   monsoon             fixes made in the 12 months before the last monsoon (1 Jun) that
--                       had no new pothole report within 25 m from 1 Jun to 30 Sep
--   fake_closures       reports someone flagged "marked fixed, but still broken"
--                       (confirm_report reopens these and escalates the ward)

alter table public.authorities add column if not exists region text;
update public.authorities set region = case
  when code in ('PMC-PONDA', 'CCP-PANAJI', 'MMC-MAPUSA') or code like 'PWD-GA-%' then 'goa'
  when code like 'MCGM-%' or code in ('PWD-MUM', 'NHAI-ROM') then 'mumbai'
end
where region is null;
create index if not exists authorities_region_idx on public.authorities (region);

-- Regions the app can show, with whether their figures are sample data.
create or replace function public.city_regions()
returns table (region text, authorities integer, sample boolean)
language sql stable set search_path = public, extensions as $$
  select a.region, count(*)::int,
         bool_and(not exists (select 1 from roads r where r.authority_id = a.id and r.source <> 'sample'))
  from authorities a where a.region is not null
  group by a.region order by a.region;
$$;

drop function if exists public.city_overview();
create or replace function public.city_overview(p_region text default null)
returns jsonb
language sql stable set search_path = public, extensions as $$
  with au as (select id from authorities where p_region is null or region = p_region),
  rd as (select * from roads where authority_id in (select id from au)),
  rp as (select * from reports where authority_id in (select id from au)),
  pj as (select p.* from projects p where p.road_id in (select id from rd) and p.status <> 'cancelled'),
  fixed as (  -- first time each report was marked fixed
    select r.id, r.geom, r.created_at, min(e.at) as fixed_at
    from rp r join report_events e on e.report_id = r.id and e.status = 'resolved'
    group by r.id, r.geom, r.created_at
  ),
  season as (  -- the most recent monsoon that has started: 1 Jun to 30 Sep
    select make_date(y, 6, 1)::timestamptz as s, make_date(y, 9, 30)::timestamptz + interval '1 day' as e
    from (select (extract(year from current_date) - (case when extract(month from current_date) < 6 then 1 else 0 end))::int as y) t
  ),
  before_monsoon as (
    select f.* from fixed f, season
    where f.fixed_at < season.s and f.fixed_at >= season.s - interval '12 months'
  ),
  held as (
    select b.id from before_monsoon b, season
    where not exists (
      select 1 from reports n
      where n.id <> b.id and n.created_at >= season.s and n.created_at < season.e
        and n.category in ('pothole', 'paving_defect') and n.status not in ('withdrawn', 'rejected')
        and st_dwithin(n.geom::geography, b.geom::geography, 25))
      and not exists (select 1 from confirmations c where c.report_id = b.id and c.kind = 'flag_fake_closure')
  )
  select jsonb_build_object(
    'region', p_region,
    'kpi', jsonb_build_object(
      'roads',           (select count(*) from rd),
      'authorities',     (select count(*) from au),
      'allocated',       (select coalesce(sum(budget_allocated), 0) from pj),
      'spent',           (select coalesce(sum(budget_spent), 0) from pj),
      'reports',         (select count(*) from rp where status <> 'withdrawn'),
      'open_reports',    (select count(*) from rp where status in ('pending', 'routed', 'in_progress')),
      'fixed_reports',   (select count(*) from rp where status = 'resolved'),
      'sla_compliance',  (select round(100.0 * count(*) filter (where sla_breached_at is null) / nullif(count(*), 0), 1)
                            from rp where status <> 'withdrawn')
    ),
    'measures', jsonb_build_object(
      'days_to_repair',  (select round((percentile_cont(0.5) within group (order by extract(epoch from fixed_at - created_at) / 86400))::numeric, 1)
                            from fixed where fixed_at >= now() - interval '365 days'),
      'repairs_counted', (select count(*) from fixed where fixed_at >= now() - interval '365 days'),
      'monsoon_year',    (select extract(year from s)::int from season),
      'monsoon_fixes',   (select count(*) from before_monsoon),
      'monsoon_held',    (select count(*) from held),
      'fake_closures',   (select count(distinct c.report_id) from confirmations c
                            where c.kind = 'flag_fake_closure' and c.report_id in (select id from rp))
    ),
    'corridors', coalesce((
      select jsonb_agg(c order by c.open_reports desc, c.name)
      from (
        select r.id, r.name, r.code, r.condition, a.name as authority, ct.name as contractor,
               ct.blacklisted as contractor_blacklisted,
               count(x.id) filter (where x.status in ('pending', 'routed', 'in_progress'))::int as open_reports
        from rd r
        left join authorities a on a.id = r.authority_id
        left join contractors ct on ct.id = r.contractor_id
        left join reports x on x.road_id = r.id
        where r.code not like 'WARD-%'
        group by r.id, r.name, r.code, r.condition, a.name, ct.name, ct.blacklisted
        order by open_reports desc, r.name
        limit 8
      ) c
    ), '[]'::jsonb)
  )
$$;

drop function if exists public.contractor_scorecards();
create or replace function public.contractor_scorecards(p_region text default null)
returns table (id integer, name text, code text, blacklisted boolean, blacklisted_reason text,
               roads integer, projects integer, delayed_projects integer, allocated numeric, spent numeric,
               open_reports integer, open_under_warranty integer, fixed_reports integer, source text)
language sql stable set search_path = public, extensions as $$
  with built as (
    -- roads a contractor is answerable for: the latest works on the road, else the road's own contractor
    select r.id as road_id, coalesce(p.contractor_id, r.contractor_id) as contractor_id,
           coalesce(p.warranty_end >= current_date, false) as under_warranty
    from roads r
    join authorities a on a.id = r.authority_id
    left join lateral (select * from projects x where x.road_id = r.id order by x.start_date desc nulls last limit 1) p on true
    where p_region is null or a.region = p_region
  ),
  pj as (select p.* from projects p where p.road_id in (select road_id from built))
  select ct.id, ct.name, ct.code, ct.blacklisted, ct.blacklisted_reason,
         (select count(*) from built b where b.contractor_id = ct.id)::int,
         (select count(*) from pj p where p.contractor_id = ct.id)::int,
         (select count(*) from pj p where p.contractor_id = ct.id and (p.delay_days > 0 or p.status = 'halted'))::int,
         (select coalesce(sum(p.budget_allocated), 0) from pj p where p.contractor_id = ct.id and p.status <> 'cancelled'),
         (select coalesce(sum(p.budget_spent), 0) from pj p where p.contractor_id = ct.id and p.status <> 'cancelled'),
         (select count(*) from reports x join built b on b.road_id = x.road_id
           where b.contractor_id = ct.id and x.status in ('pending', 'routed', 'in_progress'))::int,
         (select count(*) from reports x join built b on b.road_id = x.road_id
           where b.contractor_id = ct.id and b.under_warranty and x.status in ('pending', 'routed', 'in_progress'))::int,
         (select count(*) from reports x join built b on b.road_id = x.road_id
           where b.contractor_id = ct.id and x.status = 'resolved')::int,
         ct.source
  from contractors ct
  where p_region is null or exists (select 1 from built b where b.contractor_id = ct.id)
  order by 12 desc, 11 desc, ct.name
$$;

drop function if exists public.resurface_stretches();
-- A road needs a full resurface, not patching, where any 100 m holds 4 or
-- more separate open potholes. Reports under 6 m apart are one pothole.
create or replace function public.resurface_stretches(p_region text default null)
returns table (road_id integer, road text, road_code text, authority text,
               start_m double precision, end_m double precision, potholes integer, reports integer)
language plpgsql stable set search_path = public, extensions as $$
declare
  rd record;
  alongs double precision[];
  centres double precision[];
  hole_sum double precision; hole_n integer; hole_last double precision;
  a double precision; c double precision;
  inside_n integer; inside_last double precision;
  s_start double precision; s_end double precision;
  x double precision;
  starts double precision[]; ends double precision[];
  i integer;
begin
  for rd in
    select r.id, r.name, r.code, au.name as authority,
           array_agg(st_linelocatepoint(r.geom, rp.geom) * st_length(r.geom::geography)) as al
    from roads r
    join reports rp on rp.road_id = r.id
    left join authorities au on au.id = r.authority_id
    where rp.status in ('pending', 'routed', 'in_progress')
      and rp.category in ('pothole', 'paving_defect')
      and st_dwithin(rp.geom::geography, r.geom::geography, 150)
      and (p_region is null or au.region = p_region)
    group by r.id, au.name
    having count(*) >= 4
  loop
    select array_agg(v order by v) into alongs from unnest(rd.al) v;
    -- merge reports closer than 6 m into one pothole (centre = mean)
    centres := '{}'; hole_n := 0;
    foreach a in array alongs loop
      if hole_n > 0 and a - hole_last < 6 then
        hole_sum := hole_sum + a; hole_n := hole_n + 1;
      else
        if hole_n > 0 then centres := centres || (hole_sum / hole_n); end if;
        hole_sum := a; hole_n := 1;
      end if;
      hole_last := a;
    end loop;
    if hole_n > 0 then centres := centres || (hole_sum / hole_n); end if;
    -- slide a 100 m window from each pothole; join overlapping windows
    starts := '{}'; ends := '{}';
    foreach a in array centres loop
      inside_n := 0; inside_last := null;
      foreach c in array centres loop
        if c >= a and c <= a + 100 then inside_n := inside_n + 1; inside_last := c; end if;
      end loop;
      continue when inside_n < 4;
      if cardinality(starts) > 0 and a <= ends[cardinality(ends)] then
        ends[cardinality(ends)] := greatest(ends[cardinality(ends)], inside_last);
      else
        starts := starts || a; ends := ends || inside_last;
      end if;
    end loop;
    for i in 1 .. coalesce(cardinality(starts), 0) loop
      s_start := starts[i]; s_end := ends[i];
      road_id := rd.id; road := rd.name; road_code := rd.code; authority := rd.authority;
      start_m := round(s_start::numeric, 1); end_m := round(s_end::numeric, 1);
      potholes := 0; reports := 0;
      foreach x in array centres loop
        if x >= s_start and x <= s_end then potholes := potholes + 1; end if;
      end loop;
      foreach x in array alongs loop
        if x > s_start - 6 and x < s_end + 6 then reports := reports + 1; end if;
      end loop;
      return next;
    end loop;
  end loop;
end $$;

grant execute on function public.city_regions(), public.city_overview(text), public.contractor_scorecards(text),
  public.resurface_stretches(text) to anon, authenticated;
