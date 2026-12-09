-- Every photo of a spot carries its own credit (CC BY-SA needs the right
-- photographer under each photo, not only under the first one).

drop function if exists public.street_candidates();
create function public.street_candidates()
returns table (image_id text, lon double precision, lat double precision, road_id integer, road_name text,
               captured_at timestamptz, creator text, defect_type text, severity text, confidence double precision,
               summary text, where_in_photo text, gone_votes integer, photos integer, other_images text[],
               other_photos jsonb)
language sql stable set search_path = public, extensions as $$
  with open as (
    select s.*, st_clusterdbscan(st_transform(s.geom, 32643), 15, 1) over () as cid
    from street_scans s
    where s.is_candidate and s.report_id is null and s.gone_votes < 2
  ),
  ranked as (
    select o.*, row_number() over (partition by cid order by (o.result ->> 'confidence')::double precision desc,
                                   o.captured_at desc nulls last) as rn,
           count(*) over (partition by cid) as n
    from open o
  )
  select k.image_id, st_x(k.geom), st_y(k.geom), k.road_id, r.name, k.captured_at, k.creator,
         k.result ->> 'defectType', k.result ->> 'severity', (k.result ->> 'confidence')::double precision,
         k.result ->> 'summary', k.result ->> 'whereInPhoto', k.gone_votes, k.n::int,
         coalesce((select array_agg(x.image_id order by x.rn) from ranked x where x.cid = k.cid and x.rn > 1), '{}'),
         coalesce((select jsonb_agg(jsonb_build_object('image_id', x.image_id, 'creator', x.creator, 'captured_at', x.captured_at)
                                    order by x.rn)
                   from ranked x where x.cid = k.cid and x.rn > 1), '[]'::jsonb)
  from ranked k left join roads r on r.id = k.road_id
  where k.rn = 1
  order by k.captured_at desc nulls last
$$;
grant execute on function public.street_candidates() to anon, authenticated;
