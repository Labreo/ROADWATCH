-- Some imported sample reports pointed at a road far from where they are (the
-- old database did not check distance): three in Goa were tied to Mumbai's
-- Marine Drive and a Mumbai authority. Route every report whose road is more
-- than 50 m away again, with the same rules as new reports (route_report).

with fix as (
  select x.id, x.geom,
         (select r.id from roads r where st_dwithin(r.geom::geography, x.geom::geography, 20)
          order by r.geom::geography <-> x.geom::geography limit 1) as road_id
  from reports x join roads r0 on r0.id = x.road_id
  where not st_dwithin(x.geom::geography, r0.geom::geography, 50)
)
update reports x
set road_id = f.road_id,
    authority_id = coalesce(
      (select r.authority_id from roads r where r.id = f.road_id),
      (select a.id from authorities a where st_contains(a.boundary, f.geom) order by st_area(a.boundary) limit 1))
from fix f
where x.id = f.id;
