-- Fixes to 0016: Mumbai has one OSM road among 411 sample ones, so a region is
-- sample data when most of its roads are; and in a real region (Goa) the two
-- seeded sample reports no longer count towards its numbers.

create or replace function public.city_regions()
returns table (region text, authorities integer, sample boolean)
language sql stable set search_path = public, extensions as $$
  select a.region, count(distinct a.id)::int,
         count(r.id) filter (where r.source = 'sample') * 2 > count(r.id)
  from authorities a left join roads r on r.authority_id = a.id
  where a.region is not null
  group by a.region order by a.region;
$$;

create or replace function public.city_overview(p_region text default null)
returns jsonb
language sql stable set search_path = public, extensions as $$
  with au as (select id from authorities where p_region is null or region = p_region),
  rd as (select * from roads where authority_id in (select id from au)),
  -- In a real region, sample reports left over from the seed data do not count.
  rp as (select * from reports where authority_id in (select id from au)
           and (p_region is null or source <> 'sample'
                or coalesce((select sample from city_regions() g where g.region = p_region), false))),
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
        left join rp x on x.road_id = r.id
        where r.code not like 'WARD-%'
        group by r.id, r.name, r.code, r.condition, a.name, ct.name, ct.blacklisted
        order by open_reports desc, r.name
        limit 8
      ) c
    ), '[]'::jsonb)
  )
$$;

