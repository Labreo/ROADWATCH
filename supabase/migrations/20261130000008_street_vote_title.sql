-- Clearer title for reports that start from a street photo.

-- The answer applies to every open candidate within 15 m of the one answered.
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
  new_id bigint;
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
    update street_scans x set gone_votes = gone_votes + 1
    where x.is_candidate and x.report_id is null and st_dwithin(x.geom::geography, s.geom::geography, 15);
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
    new_id := existing;
  else
    filed := file_report(
      coalesce(s.result ->> 'defectType', 'pothole'), st_y(s.geom), st_x(s.geom),
      'Spotted in a Mapillary street photo by @' || coalesce(s.creator, 'unknown') ||
        coalesce(' taken ' || to_char(s.captured_at, 'DD Mon YYYY'), '') ||
        ' (CC BY-SA 4.0), then confirmed on site by a citizen.',
      case s.result ->> 'defectType' when 'paving_defect' then 'Broken paving' when 'waterlogging' then 'Waterlogging'
        when 'debris' then 'Debris on road' else 'Pothole' end || ' seen in a street photo, confirmed on site',
      null,
      coalesce(s.result, '{}'::jsonb) || jsonb_build_object('mapillary_image_id', s.image_id, 'mapillary_creator', s.creator,
                                                            'photo_taken', s.captured_at));
    new_id := (filed ->> 'id')::bigint;
    update reports set detected_by = 'street_photo' where id = new_id;
  end if;
  update street_scans x set report_id = new_id
  where x.is_candidate and x.report_id is null and st_dwithin(x.geom::geography, s.geom::geography, 15);
  return jsonb_build_object('added', true, 'report_id', new_id,
    'message', case when existing is not null then 'Thanks. Added to the report already open here.'
                    else 'Thanks. It is now a report, sent to ' || coalesce(filed ->> 'authority_name', 'the road owner') || '.' end);
end $$;
revoke execute on function public.vote_street_candidate(text, text, double precision, double precision) from public, anon;
grant execute on function public.vote_street_candidate(text, text, double precision, double precision) to authenticated;
