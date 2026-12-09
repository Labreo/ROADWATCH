-- A report on a mapped road goes to the body that owns that road (the same one
-- the app's "Who's responsible" card names). Before, the smallest boundary
-- containing the point won, so a pothole on a Goa PWD road inside Ponda town
-- went to Ponda Municipal Council while the card said PWD owns the road.
-- The boundary is now the fallback for reports off any mapped road.

create or replace function public.route_report() returns trigger
language plpgsql set search_path = public, extensions as $$
begin
  if new.road_id is null then
    select r.id into new.road_id from roads r
    where st_dwithin(r.geom::geography, new.geom::geography, 20)
    order by r.geom::geography <-> new.geom::geography limit 1;
  end if;
  if new.authority_id is null and new.road_id is not null then
    select r.authority_id into new.authority_id from roads r where r.id = new.road_id;
  end if;
  if new.authority_id is null then
    select a.id into new.authority_id from authorities a
    where st_contains(a.boundary, new.geom)
    order by st_area(a.boundary) limit 1;
  end if;
  if new.status = 'pending' and new.authority_id is not null then
    new.status := 'routed';
  end if;
  return new;
end $$;
