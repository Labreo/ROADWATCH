-- Potholes spotted in public street-level photos (Mapillary, CC BY-SA 4.0).
--
-- The street-scan Edge Function picks photos taken on our roads, has Gemini
-- look at each one, and records every answer here so no photo is checked twice.
-- A photo the AI flags is only a *candidate*: it becomes a report when a
-- citizen standing at the spot says "it's there". Two "it's gone" votes hide it.
-- Images are never copied: the app shows them through Mapillary's own URLs.

alter table public.reports drop constraint reports_detected_by_check;
alter table public.reports add constraint reports_detected_by_check
  check (detected_by in ('citizen', 'bump_radar', 'street_photo'));

create table public.street_scans (
  image_id      text primary key check (image_id ~ '^[0-9]{1,30}$'),   -- Mapillary image id
  road_id       integer references public.roads (id),
  camera        extensions.geometry(Point, 4326) not null,              -- where the photo was taken
  geom          extensions.geometry(Point, 4326) not null,              -- best guess of the defect's spot
  captured_at   timestamptz,
  compass_angle real,
  creator       text,                                                    -- Mapillary username, for attribution
  result        jsonb,                                                   -- the AI answer
  is_candidate  boolean not null default false,
  model         text,
  report_id     bigint references public.reports (id) on delete set null, -- set once a citizen confirms it
  gone_votes    integer not null default 0,
  checked_at    timestamptz not null default now()
);
create index street_scans_geom_gix on public.street_scans using gist (geom);
create index street_scans_road_idx on public.street_scans (road_id);
create index street_scans_candidate_idx on public.street_scans (is_candidate) where is_candidate;

create table public.street_votes (
  image_id   text not null references public.street_scans (image_id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  verdict    text not null check (verdict in ('there', 'gone')),
  distance_m double precision,
  created_at timestamptz not null default now(),
  primary key (image_id, user_id)
);

alter table public.street_scans enable row level security;
alter table public.street_votes enable row level security;
create policy "public read candidates" on public.street_scans for select using (is_candidate);
create policy "own rows" on public.street_votes for select using (user_id = auth.uid());
revoke insert, update, delete, truncate on public.street_scans, public.street_votes from anon, authenticated;
grant select on public.street_scans, public.street_votes to anon, authenticated;

-- ------------------------------------------------------------ for the scanner
-- Squares of at most 0.01 degree (about 1 km) that a road passes through:
-- the Mapillary image search takes one small box at a time.
create or replace function public.road_scan_tiles(p_road_id integer)
returns table (min_lon double precision, min_lat double precision, max_lon double precision, max_lat double precision)
language sql stable set search_path = public, extensions as $$
  with r as (select geom from roads where id = p_road_id),
  cells as (
    select distinct floor(st_x(d.geom) / 0.01) as cx, floor(st_y(d.geom) / 0.01) as cy
    from r, st_dumppoints(st_segmentize(r.geom::geography, 50)::geometry) d
  )
  select cx * 0.01, cy * 0.01, (cx + 1) * 0.01, (cy + 1) * 0.01 from cells
$$;

-- From the photos Mapillary returned for a road, keep the ones taken on the road
-- (within 12 m of its line), not checked before, newest first, at most one per
-- 30 m of road so one pothole is not analysed from twenty frames of the same drive.
create or replace function public.pick_street_images(p_road_id integer, p_images jsonb, p_max integer default 15)
returns table (image_id text, lon double precision, lat double precision, captured_at timestamptz,
               compass_angle real, creator text, thumb_url text)
language sql stable set search_path = public, extensions as $$
  with r as (select geom from roads where id = p_road_id),
  img as (
    select i ->> 'id' as image_id,
           (i -> 'geometry' -> 'coordinates' ->> 0)::double precision as lon,
           (i -> 'geometry' -> 'coordinates' ->> 1)::double precision as lat,
           to_timestamp(((i ->> 'captured_at')::bigint) / 1000.0) as captured_at,
           (i ->> 'compass_angle')::real as compass_angle,
           i -> 'creator' ->> 'username' as creator,
           i ->> 'thumb_1024_url' as thumb_url
    from jsonb_array_elements(p_images) i
    where coalesce((i ->> 'is_pano')::boolean, false) = false and i ->> 'id' ~ '^[0-9]{1,30}$'
  ),
  on_road as (
    -- 30 m cells in UTM zone 43N (metres), which covers Goa and Mumbai
    select img.*, st_snaptogrid(st_transform(st_setsrid(st_makepoint(lon, lat), 4326), 32643), 30) as cell
    from img, r
    where st_dwithin(r.geom::geography, st_setsrid(st_makepoint(lon, lat), 4326)::geography, 12)
      and not exists (select 1 from street_scans s where s.image_id = img.image_id)
  ),
  one_per_cell as (
    select distinct on (st_astext(cell)) * from on_road order by st_astext(cell), captured_at desc nulls last
  )
  select image_id, lon, lat, captured_at, compass_angle, creator, thumb_url
  from one_per_cell order by captured_at desc nulls last limit greatest(1, least(p_max, 40))
$$;

-- Record one AI answer. The defect is placed the estimated distance ahead of
-- the camera along its heading (clamped to 0-25 m), else at the camera.
create or replace function public.save_street_scan(p_image_id text, p_road_id integer, p_lon double precision,
                                                   p_lat double precision, p_captured_at timestamptz,
                                                   p_compass real, p_creator text, p_result jsonb, p_model text)
returns boolean
language plpgsql set search_path = public, extensions as $$
declare
  cam extensions.geometry := st_setsrid(st_makepoint(p_lon, p_lat), 4326);
  ahead double precision := least(25, greatest(0, coalesce((p_result ->> 'distanceAheadM')::double precision, 0)));
  spot extensions.geometry := cam;
  cand boolean := coalesce((p_result ->> 'hasDefect')::boolean, false)
                  and coalesce((p_result ->> 'roadVisible')::boolean, false)
                  and coalesce((p_result ->> 'confidence')::double precision, 0) >= 0.7
                  and p_result ->> 'defectType' in ('pothole', 'paving_defect', 'waterlogging', 'debris');
begin
  if p_compass is not null and ahead > 0 then
    spot := st_project(cam::geography, ahead, radians(p_compass))::geometry;
  end if;
  insert into street_scans (image_id, road_id, camera, geom, captured_at, compass_angle, creator, result, is_candidate, model)
  values (p_image_id, p_road_id, cam, spot, p_captured_at, p_compass, left(p_creator, 100), p_result, cand, p_model)
  on conflict (image_id) do nothing;
  return cand;
end $$;

revoke execute on function public.road_scan_tiles(integer), public.pick_street_images(integer, jsonb, integer),
  public.save_street_scan(text, integer, double precision, double precision, timestamptz, real, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.road_scan_tiles(integer), public.pick_street_images(integer, jsonb, integer),
  public.save_street_scan(text, integer, double precision, double precision, timestamptz, real, text, jsonb, text)
  to service_role;

-- ------------------------------------------------------------ for the app
-- Open candidates: not yet turned into a report and not voted gone.
create or replace function public.street_candidates()
returns table (image_id text, lon double precision, lat double precision, road_id integer, road_name text,
               captured_at timestamptz, creator text, defect_type text, severity text, confidence double precision,
               summary text, where_in_photo text, gone_votes integer)
language sql stable set search_path = public, extensions as $$
  select s.image_id, st_x(s.geom), st_y(s.geom), s.road_id, r.name, s.captured_at, s.creator,
         s.result ->> 'defectType', s.result ->> 'severity', (s.result ->> 'confidence')::double precision,
         s.result ->> 'summary', s.result ->> 'whereInPhoto', s.gone_votes
  from street_scans s left join roads r on r.id = s.road_id
  where s.is_candidate and s.report_id is null and s.gone_votes < 2
  order by s.captured_at desc nulls last
$$;

-- A citizen at the spot says the defect in the photo is still there (it becomes
-- a report, or a +1 on the report already there) or that it is gone.
create or replace function public.vote_street_candidate(p_image_id text, p_verdict text,
                                                        p_lat double precision, p_lon double precision)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s street_scans%rowtype;
  me extensions.geometry := st_setsrid(st_makepoint(p_lon, p_lat), 4326);
  dist double precision;
  existing bigint;
  filed jsonb;
  cat text;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_verdict not in ('there', 'gone') then raise exception 'Unknown answer %', p_verdict using errcode = '22023'; end if;
  if p_lat is null or p_lon is null then raise exception 'Your location is needed' using errcode = '22023'; end if;

  select * into s from street_scans where image_id = p_image_id and is_candidate for update;
  if not found then raise exception 'Photo not found' using errcode = 'P0002'; end if;

  dist := st_distance(s.geom::geography, me::geography);
  if dist > 60 then
    raise exception 'Go to the spot first: you are % m away.', round(dist) using errcode = 'P0001';
  end if;

  insert into street_votes (image_id, user_id, verdict, distance_m) values (p_image_id, auth.uid(), p_verdict, dist)
  on conflict do nothing;
  if not found then
    return jsonb_build_object('added', false, 'report_id', s.report_id, 'message', 'You already answered for this photo.');
  end if;

  if p_verdict = 'gone' then
    update street_scans set gone_votes = gone_votes + 1 where image_id = p_image_id;
    return jsonb_build_object('added', true, 'report_id', null,
      'message', case when s.gone_votes + 1 >= 2 then 'Thanks. Two people say it is gone, so it is off the map.'
                      else 'Thanks. One more "gone" takes it off the map.' end);
  end if;

  -- "It's there": +1 an open report on the same spot, or file a new one.
  select id into existing from reports
  where status in ('pending', 'routed', 'in_progress') and st_dwithin(geom::geography, s.geom::geography, 6)
  order by st_distance(geom::geography, s.geom::geography) limit 1;
  if existing is not null then
    perform confirm_report(existing, 'confirm_hazard', dist, 'Seen on site; also in a Mapillary street photo.');
    update street_scans set report_id = existing where image_id = p_image_id;
    return jsonb_build_object('added', true, 'report_id', existing, 'message', 'Thanks. Added to the report already open here.');
  end if;

  cat := coalesce(s.result ->> 'defectType', 'pothole');
  filed := file_report(
    cat, st_y(s.geom), st_x(s.geom),
    'Spotted in a Mapillary street photo by @' || coalesce(s.creator, 'unknown') ||
      coalesce(' taken ' || to_char(s.captured_at, 'DD Mon YYYY'), '') ||
      ' (CC BY-SA 4.0), then confirmed on site by a citizen.',
    null, null,
    coalesce(s.result, '{}'::jsonb) || jsonb_build_object('mapillary_image_id', s.image_id, 'mapillary_creator', s.creator,
                                                          'photo_taken', s.captured_at));
  update reports set detected_by = 'street_photo' where id = (filed ->> 'id')::bigint;
  update street_scans set report_id = (filed ->> 'id')::bigint where image_id = p_image_id;
  return jsonb_build_object('added', true, 'report_id', (filed ->> 'id')::bigint,
                            'message', 'Thanks. It is now a report, sent to ' || coalesce(filed ->> 'authority_name', 'the road owner') || '.');
end $$;

grant execute on function public.street_candidates() to anon, authenticated;
revoke execute on function public.vote_street_candidate(text, text, double precision, double precision) from public, anon;
grant execute on function public.vote_street_candidate(text, text, double precision, double precision) to authenticated;
