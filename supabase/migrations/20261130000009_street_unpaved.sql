-- An unpaved (dirt or gravel) road is not "broken paving": on such roads only
-- debris or standing water makes a photo a candidate. Answers saved before the
-- AI reported isPaved are judged from their summary.

create or replace function public.save_street_scan(p_image_id text, p_road_id integer, p_lon double precision,
                                                   p_lat double precision, p_captured_at timestamptz,
                                                   p_compass real, p_creator text, p_result jsonb, p_model text)
returns boolean
language plpgsql set search_path = public, extensions as $$
declare
  cam extensions.geometry := st_setsrid(st_makepoint(p_lon, p_lat), 4326);
  ahead double precision := least(25, greatest(0, coalesce((p_result ->> 'distanceAheadM')::double precision, 0)));
  spot extensions.geometry := cam;
  kind text := p_result ->> 'defectType';
  cand boolean := coalesce((p_result ->> 'hasDefect')::boolean, false)
                  and coalesce((p_result ->> 'roadVisible')::boolean, false)
                  and coalesce((p_result ->> 'confidence')::double precision, 0) >= 0.7
                  and kind in ('pothole', 'paving_defect', 'waterlogging', 'debris')
                  and (coalesce((p_result ->> 'isPaved')::boolean, true) or kind in ('waterlogging', 'debris'));
begin
  if p_compass is not null and ahead > 0 then
    spot := st_project(cam::geography, ahead, radians(p_compass))::geometry;
  end if;
  insert into street_scans (image_id, road_id, camera, geom, captured_at, compass_angle, creator, result, is_candidate, model)
  values (p_image_id, p_road_id, cam, spot, p_captured_at, p_compass, left(p_creator, 100), p_result, cand, p_model)
  on conflict (image_id) do nothing;
  return cand;
end $$;
revoke execute on function public.save_street_scan(text, integer, double precision, double precision, timestamptz, real, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.save_street_scan(text, integer, double precision, double precision, timestamptz, real, text, jsonb, text)
  to service_role;

update public.street_scans
set is_candidate = false, result = result || '{"isPaved": false}'::jsonb
where is_candidate and report_id is null and result ->> 'defectType' in ('pothole', 'paving_defect')
  and result ->> 'summary' ~* '\munpaved\M|\mdirt (road|track)\M';
