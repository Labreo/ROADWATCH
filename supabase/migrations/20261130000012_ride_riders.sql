-- Bump Radar: a spot needed "3 jolts from 2 rides", but rides were told apart
-- only by the ride id the phone makes up, so one person could send two rides
-- and file a report alone, even signed out. Now:
--   * uploading a ride needs the install's (anonymous) account,
--   * a spot needs 2 different people, not just 2 ride ids,
--   * one account can upload at most 20 rides an hour.

drop function if exists public.bump_spots();
create function public.bump_spots()
returns table (lat double precision, lon double precision, hits integer, rides integer, riders integer,
               mean_intensity numeric, peak_intensity numeric, confirmed boolean, report_id bigint,
               road_id integer, road_name text)
language sql stable security definer set search_path = public, extensions as $$
  with grouped as (
    select b.*, st_clusterdbscan(st_transform(b.geom, 32643), eps := 15, minpoints := 2) over () as cluster
    from ride_bumps b where b.recorded_at > now() - interval '30 days'
  ), clusters as (
    select cluster, count(*)::int as hits, count(distinct ride_id)::int as rides,
           count(distinct user_id)::int as riders,
           round(avg(intensity), 1) as mean_i, round(max(intensity), 1) as peak_i,
           st_centroid(st_collect(geom)) as centre, max(report_id) as report_id
    from grouped where cluster is not null group by cluster
  )
  select st_y(c.centre), st_x(c.centre), c.hits, c.rides, c.riders, c.mean_i, c.peak_i,
         (c.hits >= 3 and c.rides >= 2 and c.riders >= 2), c.report_id, rd.id, rd.name
  from clusters c
  left join lateral (
    select x.id, x.name from roads x where st_dwithin(x.geom::geography, c.centre::geography, 25)
    order by x.geom::geography <-> c.centre::geography limit 1
  ) rd on true
  order by 8 desc, c.hits desc
$$;
grant execute on function public.bump_spots() to anon, authenticated;

create or replace function public.submit_ride(p_ride_id uuid, p_bumps jsonb)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  saved integer := 0;
  spot record;
  new_id bigint;
  created jsonb := '[]'::jsonb;
  sev text;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if jsonb_typeof(p_bumps) <> 'array' or jsonb_array_length(p_bumps) > 500 then
    raise exception 'Send up to 500 bumps as an array' using errcode = '22023';
  end if;
  if exists (select 1 from ride_bumps where ride_id = p_ride_id) then
    raise exception 'This ride was already uploaded' using errcode = 'P0001';
  end if;
  if (select count(distinct ride_id) from ride_bumps
      where user_id = auth.uid() and recorded_at > now() - interval '1 hour') >= 20 then
    raise exception 'Too many rides in the last hour. Try again later.' using errcode = 'P0001';
  end if;
  insert into ride_bumps (ride_id, geom, intensity, speed_kmh, user_id)
  select p_ride_id, st_setsrid(st_makepoint((b ->> 'lon')::float8, (b ->> 'lat')::float8), 4326),
         (b ->> 'intensity')::numeric, nullif(b ->> 'speed_kmh', '')::numeric, auth.uid()
  from jsonb_array_elements(p_bumps) b
  where abs((b ->> 'lat')::float8) <= 90 and abs((b ->> 'lon')::float8) <= 180
    and (b ->> 'intensity')::numeric > 0 and (b ->> 'intensity')::numeric <= 200;
  get diagnostics saved = row_count;

  for spot in select * from bump_spots() s where s.confirmed and s.report_id is null loop
    sev := case when spot.peak_intensity >= 12 then 'severe' else 'moderate' end;
    insert into reports (title, description, category, geom, priority, target_hours, road_id, detected_by)
    values (left('Sensor-detected pothole on ' || coalesce(spot.road_name, 'an unmapped street'), 200),
            format('Bump Radar: %s shocks from %s separate rides by %s people within 15 m (peak %s m/s², mean %s m/s²). %s road damage likely.',
                   spot.hits, spot.rides, spot.riders, spot.peak_intensity, spot.mean_intensity, initcap(sev)),
            'pothole', st_setsrid(st_makepoint(spot.lon, spot.lat), 4326),
            case when sev = 'severe' then 5 else 4 end, case when sev = 'severe' then 48 else 72 end,
            spot.road_id, 'bump_radar')
    returning id into new_id;
    update ride_bumps set report_id = new_id
    where report_id is null
      and st_dwithin(geom::geography, st_setsrid(st_makepoint(spot.lon, spot.lat), 4326)::geography, 20);
    created := created || jsonb_build_object('id', new_id, 'road_name', spot.road_name,
                                             'hits', spot.hits, 'rides', spot.rides, 'riders', spot.riders);
  end loop;
  return jsonb_build_object('saved', saved, 'new_reports', created);
end $$;
revoke execute on function public.submit_ride(uuid, jsonb) from public, anon;
grant execute on function public.submit_ride(uuid, jsonb) to authenticated;
