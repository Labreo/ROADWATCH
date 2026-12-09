-- Accountability reads for the app: who is responsible for a road, and how
-- each contractor's roads are holding up. Public data only (security invoker).

-- One road: owner, contractor, latest works and whether the defect-liability
-- warranty still covers it (then the contractor repairs at no public cost).
create or replace function public.road_card(p_road_id integer)
returns jsonb
language sql stable set search_path = public, extensions as $$
  select jsonb_build_object(
    'id', r.id, 'name', r.name, 'code', r.code, 'condition', r.condition, 'source', r.source,
    'length_km', r.length_km, 'last_relaid_on', r.last_relaid_on,
    'authority', a.name, 'authority_kind', a.kind,
    'contractor', case when ct.id is null then null else jsonb_build_object(
      'id', ct.id, 'name', ct.name, 'blacklisted', ct.blacklisted, 'blacklisted_reason', ct.blacklisted_reason,
      'rating', ct.rating, 'source', ct.source) end,
    'project', case when p.id is null then null else jsonb_build_object(
      'title', p.title, 'status', p.status, 'allocated', p.budget_allocated, 'spent', p.budget_spent,
      'delay_days', p.delay_days, 'warranty_end', p.warranty_end,
      'under_warranty', coalesce(p.warranty_end >= current_date, false), 'source', p.source) end,
    'open_reports', (select count(*) from reports x where x.road_id = r.id and x.status in ('pending', 'routed', 'in_progress')),
    'fixed_reports', (select count(*) from reports x where x.road_id = r.id and x.status = 'resolved')
  )
  from roads r
  left join authorities a on a.id = r.authority_id
  left join lateral (select * from projects x where x.road_id = r.id order by x.start_date desc nulls last limit 1) p on true
  left join contractors ct on ct.id = coalesce(p.contractor_id, r.contractor_id)
  where r.id = p_road_id
$$;

-- Every contractor with roads or works: money, delays, and open defects on
-- their roads, including ones still under warranty.
create or replace function public.contractor_scorecards()
returns table (id integer, name text, code text, blacklisted boolean, blacklisted_reason text,
               roads integer, projects integer, delayed_projects integer, allocated numeric, spent numeric,
               open_reports integer, open_under_warranty integer, fixed_reports integer, source text)
language sql stable set search_path = public, extensions as $$
  with built as (
    -- roads a contractor is answerable for: the latest works on the road, else the road's own contractor
    select r.id as road_id, coalesce(p.contractor_id, r.contractor_id) as contractor_id,
           coalesce(p.warranty_end >= current_date, false) as under_warranty
    from roads r
    left join lateral (select * from projects x where x.road_id = r.id order by x.start_date desc nulls last limit 1) p on true
  )
  select ct.id, ct.name, ct.code, ct.blacklisted, ct.blacklisted_reason,
         (select count(*) from built b where b.contractor_id = ct.id)::int,
         (select count(*) from projects p where p.contractor_id = ct.id)::int,
         (select count(*) from projects p where p.contractor_id = ct.id and (p.delay_days > 0 or p.status = 'halted'))::int,
         (select coalesce(sum(p.budget_allocated), 0) from projects p where p.contractor_id = ct.id and p.status <> 'cancelled'),
         (select coalesce(sum(p.budget_spent), 0) from projects p where p.contractor_id = ct.id and p.status <> 'cancelled'),
         (select count(*) from reports x join built b on b.road_id = x.road_id
           where b.contractor_id = ct.id and x.status in ('pending', 'routed', 'in_progress'))::int,
         (select count(*) from reports x join built b on b.road_id = x.road_id
           where b.contractor_id = ct.id and b.under_warranty and x.status in ('pending', 'routed', 'in_progress'))::int,
         (select count(*) from reports x join built b on b.road_id = x.road_id
           where b.contractor_id = ct.id and x.status = 'resolved')::int,
         ct.source
  from contractors ct
  order by 12 desc, 11 desc, ct.name
$$;

grant execute on function public.road_card(integer), public.contractor_scorecards() to anon, authenticated;
