-- A flagged photo needs two models to agree. The first look (any model, often
-- a "lite" one) screens; a stronger model then looks again with a sceptical
-- prompt, and its answer (marked verifiedBy) is what counts. Minor damage and
-- anything beside the carriageway no longer makes a candidate.

create or replace function public.street_is_candidate(r jsonb)
returns boolean
language sql immutable as $$
  select coalesce((r ->> 'hasDefect')::boolean, false)
     and coalesce((r ->> 'roadVisible')::boolean, false)
     and coalesce((r ->> 'confidence')::double precision, 0) >= 0.7
     and coalesce((r ->> 'onCarriageway')::boolean, true)
     and r ->> 'defectType' in ('pothole', 'paving_defect', 'waterlogging', 'debris')
     and r ->> 'severity' in ('emergency', 'high', 'medium')
     and (coalesce((r ->> 'isPaved')::boolean, true) or r ->> 'defectType' in ('waterlogging', 'debris'))
     and r ? 'verifiedBy'
$$;

create or replace function public.save_street_scan(p_image_id text, p_road_id integer, p_lon double precision,
                                                   p_lat double precision, p_captured_at timestamptz,
                                                   p_compass real, p_creator text, p_result jsonb, p_model text)
returns boolean
language plpgsql set search_path = public, extensions as $$
declare
  cam extensions.geometry := st_setsrid(st_makepoint(p_lon, p_lat), 4326);
  ahead double precision := least(25, greatest(0, coalesce((p_result ->> 'distanceAheadM')::double precision, 0)));
  spot extensions.geometry := cam;
  cand boolean := street_is_candidate(p_result);
begin
  if p_compass is not null and ahead > 0 then
    spot := st_project(cam::geography, ahead, radians(p_compass))::geometry;
  end if;
  insert into street_scans (image_id, road_id, camera, geom, captured_at, compass_angle, creator, result, is_candidate, model)
  values (p_image_id, p_road_id, cam, spot, p_captured_at, p_compass, left(p_creator, 100), p_result, cand, p_model)
  on conflict (image_id) do nothing;
  return cand;
end $$;

-- The second look for a photo saved earlier. Leaves photos already confirmed
-- by a citizen alone. Re-places the spot from the new distance estimate.
create or replace function public.update_street_verdict(p_image_id text, p_result jsonb, p_model text)
returns boolean
language plpgsql set search_path = public, extensions as $$
declare
  s street_scans%rowtype;
  ahead double precision := least(25, greatest(0, coalesce((p_result ->> 'distanceAheadM')::double precision, 0)));
  cand boolean := street_is_candidate(p_result);
begin
  select * into s from street_scans where image_id = p_image_id and report_id is null for update;
  if not found then return false; end if;
  update street_scans
  set result = p_result, model = p_model, is_candidate = cand, checked_at = now(),
      geom = case when s.compass_angle is not null and ahead > 0
                  then st_project(s.camera::geography, ahead, radians(s.compass_angle))::geometry else s.camera end
  where image_id = p_image_id;
  return cand;
end $$;

revoke execute on function public.save_street_scan(text, integer, double precision, double precision, timestamptz, real, text, jsonb, text),
  public.update_street_verdict(text, jsonb, text) from public, anon, authenticated;
grant execute on function public.save_street_scan(text, integer, double precision, double precision, timestamptz, real, text, jsonb, text),
  public.update_street_verdict(text, jsonb, text), public.street_is_candidate(jsonb) to service_role;

-- Flags from before the second look existed wait for it (street-scan reverify).
update public.street_scans set is_candidate = street_is_candidate(result) where report_id is null;
