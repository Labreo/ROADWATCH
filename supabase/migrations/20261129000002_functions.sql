-- ROADWATCH on Supabase: what the app reads and the only ways it writes.
-- Reads are plain views/functions over public rows. Every write is a
-- SECURITY DEFINER function with its own checks, so the tables themselves
-- stay read-only to the public API.

-- ---------------------------------------------------------------- feed
create or replace view public.report_feed with (security_invoker = true) as
select r.id, r.title, r.description, r.category, r.status, r.priority, r.escalation_level,
       r.created_at, r.updated_at, r.detected_by, r.parent_id, r.photo_path, r.ai,
       r.confirmations, r.flags, r.target_hours,
       extensions.st_x(r.geom) as lon, extensions.st_y(r.geom) as lat,
       r.road_id, rd.name as road_name, rd.code as road_code,
       r.authority_id, a.name as authority_name, a.code as authority_code
from public.reports r
left join public.roads rd on rd.id = r.road_id
left join public.authorities a on a.id = r.authority_id
where r.status <> 'withdrawn';

-- The signed-in person's own reports (owners are readable only by themselves).
create or replace function public.my_reports()
returns setof public.report_feed
language sql stable set search_path = public, extensions as $$
  select f.* from report_feed f join report_owners o on o.report_id = f.id
  where o.user_id = auth.uid()
  order by f.created_at desc
$$;

-- ---------------------------------------------------------------- city
create or replace function public.city_overview()
returns jsonb
language sql stable set search_path = public, extensions as $$
  select jsonb_build_object(
    'kpi', jsonb_build_object(
      'roads',           (select count(*) from roads),
      'authorities',     (select count(*) from authorities),
      'allocated',       (select coalesce(sum(budget_allocated), 0) from projects where status <> 'cancelled'),
      'spent',           (select coalesce(sum(budget_spent), 0) from projects where status <> 'cancelled'),
      'reports',         (select count(*) from reports where status <> 'withdrawn'),
      'open_reports',    (select count(*) from reports where status in ('pending', 'routed', 'in_progress')),
      'fixed_reports',   (select count(*) from reports where status = 'resolved'),
      'sla_compliance',  (select round(100.0 * count(*) filter (where sla_breached_at is null) / nullif(count(*), 0), 1)
                            from reports where status <> 'withdrawn')
    ),
    'corridors', coalesce((
      select jsonb_agg(c order by c.open_reports desc, c.name)
      from (
        select rd.id, rd.name, rd.code, rd.condition, a.name as authority, ct.name as contractor,
               ct.blacklisted as contractor_blacklisted,
               count(r.id) filter (where r.status in ('pending', 'routed', 'in_progress'))::int as open_reports
        from roads rd
        left join authorities a on a.id = rd.authority_id
        left join contractors ct on ct.id = rd.contractor_id
        left join reports r on r.road_id = rd.id
        where rd.code not like 'WARD-%'
        group by rd.id, a.name, ct.name, ct.blacklisted
        order by open_reports desc, rd.name
        limit 8
      ) c
    ), '[]'::jsonb)
  )
$$;

-- ---------------------------------------------------------------- duplicates
-- Open defect reports close to a point, so a citizen can confirm one instead
-- of filing a duplicate.
create or replace function public.nearby_reports(p_lat double precision, p_lon double precision,
                                                 p_radius_m double precision default 25)
returns table (id bigint, title text, category text, status text, priority smallint, created_at timestamptz,
               road_id integer, road_name text, photo_path text, distance_m double precision,
               confirmations integer, along_m double precision)
language sql stable set search_path = public, extensions as $$
  with p as (select st_setsrid(st_makepoint(p_lon, p_lat), 4326) as g)
  select r.id, r.title, r.category, r.status, r.priority, r.created_at, r.road_id, rd.name, r.photo_path,
         round(st_distance(r.geom::geography, p.g::geography)::numeric, 1)::double precision,
         r.confirmations,
         case when rd.geom is not null then
           round((st_linelocatepoint(rd.geom, r.geom) * st_length(rd.geom::geography))::numeric)::double precision end
  from reports r cross join p
  left join roads rd on rd.id = r.road_id
  where r.status in ('pending', 'routed', 'in_progress')
    and r.category in ('pothole', 'paving_defect', 'waterlogging')
    and st_dwithin(r.geom::geography, p.g::geography, least(greatest(p_radius_m, 5), 100))
  order by 10
  limit 5
$$;

-- ---------------------------------------------------------------- resurfacing
-- A road needs a full resurface, not patching, where any 100 m holds 4 or
-- more separate open potholes. Reports under 6 m apart are one pothole.
create or replace function public.resurface_stretches()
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

-- ---------------------------------------------------------------- filing
create or replace function public.file_report(p_category text, p_lat double precision, p_lon double precision,
                                              p_description text default '', p_title text default null,
                                              p_photo_path text default null, p_ai jsonb default null)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  pt extensions.geometry := st_setsrid(st_makepoint(p_lon, p_lat), 4326);
  label text := case p_category when 'pothole' then 'Pothole' when 'paving_defect' then 'Broken paving'
                  when 'waterlogging' then 'Waterlogging' when 'missing_signage' then 'Missing sign'
                  when 'debris' then 'Debris on road' end;
  sev text := lower(coalesce(p_ai ->> 'severity', ''));
  new_id bigint;
  out jsonb;
begin
  if label is null then raise exception 'Unknown category %', p_category using errcode = '22023'; end if;
  if p_lat is null or p_lon is null or abs(p_lat) > 90 or abs(p_lon) > 180 then
    raise exception 'A valid location is needed' using errcode = '22023';
  end if;
  if p_photo_path is not null and p_photo_path !~ '^[A-Za-z0-9/_.-]{1,200}$' then
    raise exception 'Bad photo path' using errcode = '22023';
  end if;
  -- Stop double taps and floods: one report per spot per two minutes,
  -- and at most 20 reports an hour from one signed-in person.
  if exists (select 1 from reports where created_at > now() - interval '2 minutes'
             and st_dwithin(geom::geography, pt::geography, 3)) then
    raise exception 'This spot was just reported. Confirm that report instead.' using errcode = 'P0001';
  end if;
  if auth.uid() is not null and (select count(*) from report_owners where user_id = auth.uid()
                                 and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Too many reports in the last hour. Try again later.' using errcode = 'P0001';
  end if;

  insert into reports (title, description, category, geom, photo_path, ai, priority, target_hours)
  values (coalesce(nullif(trim(p_title), ''), label || ' reported from the app'),
          left(coalesce(p_description, ''), 4000), p_category, pt, p_photo_path, p_ai,
          case sev when 'emergency' then 5 when 'high' then 4 when 'low' then 2 else 3 end,
          case sev when 'emergency' then 24 when 'high' then 48 else 72 end)
  returning id into new_id;
  if auth.uid() is not null then
    insert into report_owners (report_id, user_id) values (new_id, auth.uid());
  end if;

  select jsonb_build_object('id', f.id, 'status', f.status, 'road_name', f.road_name,
                            'authority_name', f.authority_name, 'target_hours', f.target_hours)
    into out from report_feed f where f.id = new_id;
  return out;
end $$;

-- ---------------------------------------------------------------- votes
create or replace function public.confirm_report(p_report_id bigint, p_kind text default 'confirm_hazard',
                                                 p_distance_m double precision default null,
                                                 p_comment text default null)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r reports%rowtype;
  was_fixed boolean;
  added integer;
  action text;
begin
  if p_kind not in ('confirm_hazard', 'flag_fake_closure') then
    raise exception 'Unknown vote %', p_kind using errcode = '22023';
  end if;
  select * into r from reports where id = p_report_id and status <> 'withdrawn' for update;
  if not found then raise exception 'Report not found' using errcode = 'P0002'; end if;
  was_fixed := r.status = 'resolved';

  insert into confirmations (report_id, user_id, kind, distance_m, comment)
  values (p_report_id, auth.uid(), p_kind, p_distance_m, left(nullif(trim(p_comment), ''), 1000))
  on conflict do nothing;
  get diagnostics added = row_count;
  if added = 0 then
    return jsonb_build_object('report_id', p_report_id, 'added', false,
                              'message', 'You already did this for this report.');
  end if;

  if p_kind = 'confirm_hazard' then
    update reports set confirmations = confirmations + 1,
                       priority = case when confirmations + 1 >= 2 then 5 else priority end
    where id = p_report_id returning * into r;
    action := case when r.confirmations >= 2 and r.priority = 5
      then format('%s people have now confirmed it, so it moved to top priority.', r.confirmations)
      else 'Thanks. Your confirmation was added.' end;
  else
    update reports set flags = flags + 1, priority = 5,
                       escalation_level = least(2, escalation_level + 1),
                       status = case when status = 'resolved' then 'in_progress' else status end
    where id = p_report_id returning * into r;
    action := case when was_fixed
      then 'Reopened: it was marked fixed, but you say it is not. The ward has been escalated.'
      else 'Logged. The ward has been escalated.' end;
  end if;
  return jsonb_build_object('report_id', p_report_id, 'added', true, 'message', action,
                            'confirmations', r.confirmations, 'priority', r.priority, 'status', r.status);
end $$;

-- ---------------------------------------------------------------- Bump Radar
-- A spot is a defect once 3 shocks from 2 separate rides fall within 15 m
-- (last 30 days). Confirmed spots without a report become one.
create or replace function public.bump_spots()
returns table (lat double precision, lon double precision, hits integer, rides integer,
               mean_intensity numeric, peak_intensity numeric, confirmed boolean, report_id bigint,
               road_id integer, road_name text)
language sql stable security definer set search_path = public, extensions as $$
  with grouped as (
    select b.*, st_clusterdbscan(st_transform(b.geom, 32643), eps := 15, minpoints := 2) over () as cluster
    from ride_bumps b where b.recorded_at > now() - interval '30 days'
  ), clusters as (
    select cluster, count(*)::int as hits, count(distinct ride_id)::int as rides,
           round(avg(intensity), 1) as mean_i, round(max(intensity), 1) as peak_i,
           st_centroid(st_collect(geom)) as centre, max(report_id) as report_id
    from grouped where cluster is not null group by cluster
  )
  select st_y(c.centre), st_x(c.centre), c.hits, c.rides, c.mean_i, c.peak_i,
         (c.hits >= 3 and c.rides >= 2), c.report_id, rd.id, rd.name
  from clusters c
  left join lateral (
    select x.id, x.name from roads x where st_dwithin(x.geom::geography, c.centre::geography, 25)
    order by x.geom::geography <-> c.centre::geography limit 1
  ) rd on true
  order by 7 desc, c.hits desc
$$;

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
  if jsonb_typeof(p_bumps) <> 'array' or jsonb_array_length(p_bumps) > 500 then
    raise exception 'Send up to 500 bumps as an array' using errcode = '22023';
  end if;
  if exists (select 1 from ride_bumps where ride_id = p_ride_id) then
    raise exception 'This ride was already uploaded' using errcode = 'P0001';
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
            format('Bump Radar: %s shocks from %s separate rides within 15 m (peak %s m/s², mean %s m/s²). %s road damage likely.',
                   spot.hits, spot.rides, spot.peak_intensity, spot.mean_intensity, initcap(sev)),
            'pothole', st_setsrid(st_makepoint(spot.lon, spot.lat), 4326),
            case when sev = 'severe' then 5 else 4 end, case when sev = 'severe' then 48 else 72 end,
            spot.road_id, 'bump_radar')
    returning id into new_id;
    update ride_bumps set report_id = new_id
    where report_id is null
      and st_dwithin(geom::geography, st_setsrid(st_makepoint(spot.lon, spot.lat), 4326)::geography, 20);
    created := created || jsonb_build_object('id', new_id, 'road_name', spot.road_name,
                                             'hits', spot.hits, 'rides', spot.rides);
  end loop;
  return jsonb_build_object('saved', saved, 'new_reports', created);
end $$;

-- ---------------------------------------------------------------- RTI
-- A Right to Information Act request built only from database facts.
create or replace function public.rti_request(p_report_id bigint)
returns text
language plpgsql stable security definer set search_path = public, extensions as $$
declare c record;
begin
  select r.id, r.title, r.category, r.status, r.priority, r.created_at, r.target_hours, r.confirmations, r.flags,
         st_y(r.geom) as lat, st_x(r.geom) as lon,
         rd.name as road_name, rd.code as road_code, a.name as authority, a.contact_email,
         p.title as project, p.budget_allocated, p.budget_spent, p.delay_days, p.warranty_end,
         ct.name as contractor, ct.license_number
    into c
  from reports r
  left join roads rd on rd.id = r.road_id
  left join authorities a on a.id = r.authority_id
  left join lateral (select * from projects x where x.road_id = rd.id order by x.start_date desc nulls last limit 1) p on true
  left join contractors ct on ct.id = coalesce(p.contractor_id, rd.contractor_id)
  where r.id = p_report_id and r.status <> 'withdrawn';
  if not found then raise exception 'Report not found' using errcode = 'P0002'; end if;

  return concat_ws(E'\n',
    'APPLICATION UNDER SECTION 6(1) OF THE RIGHT TO INFORMATION ACT, 2005',
    '',
    'To: The Public Information Officer,',
    coalesce(c.authority, 'the authority responsible for this road') ||
      case when c.contact_email is not null then ' (' || c.contact_email || ')' else '' end,
    'Date: ' || to_char(now() at time zone 'Asia/Kolkata', 'DD Mon YYYY'),
    '',
    format('Subject: Repair of %s, ROADWATCH report #%s', coalesce(c.road_name, 'the road at the location below'), c.id),
    '',
    'Facts:',
    format('- Report #%s: %s (%s), filed %s, status now %s.', c.id, c.title, replace(c.category, '_', ' '),
           to_char(c.created_at at time zone 'Asia/Kolkata', 'DD Mon YYYY'), replace(c.status, '_', ' ')),
    format('- Location: %s N, %s E%s.', round(c.lat::numeric, 5), round(c.lon::numeric, 5),
           case when c.road_code is not null then ' on ' || c.road_name || ' (' || c.road_code || ')' else '' end),
    case when c.confirmations > 0 then
      format('- %s %s confirmed it on site.', c.confirmations, case when c.confirmations = 1 then 'other citizen' else 'other citizens' end) end,
    case when c.flags > 0 then
      format('- %s %s it was marked fixed but is not.', c.flags, case when c.flags = 1 then 'citizen says' else 'citizens say' end) end,
    case when c.project is not null then
      format('- Latest works on this road: "%s", sanctioned Rs %s, spent Rs %s, %s days late.', c.project,
             to_char(coalesce(c.budget_allocated, 0), 'FM99,99,99,99,999'), to_char(coalesce(c.budget_spent, 0), 'FM99,99,99,99,999'),
             coalesce(c.delay_days, 0)) end,
    case when c.contractor is not null then
      format('- Contractor: %s%s.', c.contractor, case when c.license_number is not null then ', licence ' || c.license_number else '' end) end,
    case when c.warranty_end is not null then
      format('- Defect liability period ends %s%s.', to_char(c.warranty_end, 'DD Mon YYYY'),
             case when c.warranty_end >= current_date then ', so repair should be at the contractor''s cost' else '' end) end,
    '',
    'Please provide:',
    '(a) Certified copies of the work order, measurement book entries and quality test reports for the latest works on this road.',
    '(b) Whether a defect liability notice was issued to the contractor for this defect, with a copy if so.',
    format('(c) The date the repair is planned, and the officer responsible for meeting the %s-hour repair target.', c.target_hours),
    '',
    'I am a citizen of India. The fee of Rs 10 is paid with this application.',
    '',
    'Name:',
    'Address:',
    'Signature:'
  );
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function public.my_reports(), public.file_report(text, double precision, double precision, text, text, text, jsonb),
  public.confirm_report(bigint, text, double precision, text), public.submit_ride(uuid, jsonb),
  public.bump_spots(), public.rti_request(bigint) from public;
grant execute on function public.city_overview(), public.nearby_reports(double precision, double precision, double precision),
  public.resurface_stretches(), public.file_report(text, double precision, double precision, text, text, text, jsonb),
  public.confirm_report(bigint, text, double precision, text), public.submit_ride(uuid, jsonb),
  public.bump_spots(), public.rti_request(bigint) to anon, authenticated;
grant execute on function public.my_reports() to authenticated;
revoke all on function public.route_report(), public.touch_report(), public.log_report_status() from public, anon, authenticated;
grant select on public.report_feed to anon, authenticated;

-- ---------------------------------------------------------------- photos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('report-photos', 'report-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/heic'])
on conflict (id) do nothing;

-- Uploads only into a dated folder, never overwriting.
create policy "upload report photos" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'report-photos' and name ~ '^[0-9]{4}-[0-9]{2}/[A-Za-z0-9_-]{8,64}\.(jpg|jpeg|png|webp|heic)$');
