#!/usr/bin/env bash
# Export the India rows of the local ROADWATCH database as JSON files shaped
# for the Supabase schema in supabase/migrations. Usage:
#   ./scripts/export-for-supabase.sh <out-dir>
set -euo pipefail
OUT=${1:?out dir}
mkdir -p "$OUT"
PSQL="${PSQL:-$HOME/miniforge3/envs/roadwatch-db/bin/psql}"
export PGPASSWORD=${POSTGRES_PASSWORD:-postgres}
q() { "$PSQL" -h localhost -U postgres -d roadwatch -At -c "$2" > "$OUT/$1.json"; echo "$1: $(wc -c < "$OUT/$1.json") bytes"; }

IN="(select id from authorities where region_code = 'IN')"
ROADS="(select id from roads where authority_id in $IN)"
PROJECTS="(select id from projects where authority_id in $IN)"
REPORTS="(select id from complaints where assigned_authority_id in $IN)"

q authorities "select coalesce(json_agg(json_build_object(
  'id', id, 'name', name, 'code', department_code,
  'kind', case when department_code like 'MCGM-%' then 'ward' when department_code like 'NHAI%' then 'national_highway'
               when department_code like '%PWD%' then 'state_pwd' else 'municipal' end,
  'contact_email', contact_email, 'contact_phone', contact_phone,
  'boundary', ST_AsEWKT(geom_boundary),
  'source', case when id in (select id from authorities where department_code in ('PMC-PONDA','PWD-GA-PONDA')) then 'osm' else 'sample' end,
  'created_at', created_at) order by id), '[]') from authorities where id in $IN"

q contractors "select coalesce(json_agg(json_build_object(
  'id', id, 'name', name, 'code', contractor_code, 'license_number', license_number, 'rating', rating,
  'projects_completed', projects_completed, 'projects_delayed', projects_delayed,
  'blacklisted', blacklisted, 'blacklisted_reason', blacklisted_reason, 'source', 'sample', 'created_at', created_at) order by id), '[]')
  from contractors where id in (select contractor_id from roads where id in $ROADS union select contractor_id from projects where id in $PROJECTS)"

q roads "select coalesce(json_agg(json_build_object(
  'id', r.id, 'name', r.name, 'code', r.road_code, 'condition', r.status, 'road_type', r.road_type,
  'surface_type', r.surface_type, 'lane_count', r.lane_count, 'width_m', r.width_m, 'length_km', r.length_km,
  'last_relaid_on', r.last_relaying_date, 'authority_id', r.authority_id, 'contractor_id', r.contractor_id,
  'geom', ST_AsEWKT(coalesce(o.geom, r.geom)), 'osm_ways', o.osm_ways,
  'source', case when o.geom is not null or a.department_code in ('PMC-PONDA','PWD-GA-PONDA') then 'osm' else 'sample' end,
  'created_at', r.created_at) order by r.id), '[]')
  from roads r join authorities a on a.id = r.authority_id left join road_osm_lines o on o.road_id = r.id where r.id in $ROADS"

q projects "select coalesce(json_agg(json_build_object(
  'id', p.id, 'title', p.title, 'road_id', p.road_id, 'contractor_id', p.contractor_id, 'authority_id', p.authority_id,
  'budget_allocated', p.budget_allocated, 'budget_spent', p.budget_spent, 'status', p.status,
  'start_date', p.start_date, 'target_end_date', p.target_end_date, 'actual_end_date', p.actual_end_date,
  'delay_days', p.delay_days, 'warranty_type', w.warranty_type, 'warranty_start', w.warranty_start_date,
  'warranty_end', w.warranty_end_date, 'source', 'sample', 'created_at', p.created_at) order by p.id), '[]')
  from projects p left join lateral (select * from project_warranties x where x.project_id = p.id
                                     order by x.warranty_end_date desc limit 1) w on true
  where p.id in $PROJECTS and (p.road_id is null or p.road_id in $ROADS)"

q reports "select coalesce(json_agg(json_build_object(
  'id', c.id, 'title', left(c.title, 200), 'description', left(coalesce(c.description, ''), 4000), 'category', c.category,
  'status', c.status, 'priority', c.priority, 'escalation_level', c.escalation_level, 'geom', ST_AsEWKT(c.geom),
  'road_id', case when c.road_id in $ROADS then c.road_id end, 'authority_id', c.assigned_authority_id,
  'parent_id', c.parent_complaint_id,
  'detected_by', case when c.title like 'Sensor-detected%' then 'bump_radar' else 'citizen' end,
  'confirmations', (select count(*) from complaint_verifications v where v.complaint_id = c.id and v.vote_type = 'confirm_hazard'),
  'flags', (select count(*) from complaint_verifications v where v.complaint_id = c.id and v.vote_type = 'flag_fake_closure'),
  'target_hours', c.target_resolution_hours, 'sla_breached_at', c.sla_breached_at, 'source', 'sample',
  'created_at', c.created_at, 'updated_at', c.updated_at) order by c.id), '[]')
  from complaints c where c.id in $REPORTS"

q report_events "select coalesce(json_agg(json_build_object(
  'report_id', complaint_id, 'status', new_status, 'note', remarks, 'at', changed_at) order by complaint_id, history_seq), '[]')
  from status_history where complaint_id in $REPORTS"

q confirmations "select coalesce(json_agg(json_build_object(
  'report_id', complaint_id, 'kind', vote_type, 'distance_m', distance_m, 'comment', comment, 'created_at', created_at) order by id), '[]')
  from complaint_verifications where complaint_id in $REPORTS and vote_type in ('confirm_hazard', 'flag_fake_closure')"

q ride_bumps "select coalesce(json_agg(json_build_object(
  'ride_id', ride_id, 'geom', ST_AsEWKT(geom), 'intensity', intensity, 'speed_kmh', speed_kmh,
  'report_id', case when complaint_id in $REPORTS then complaint_id end, 'recorded_at', recorded_at) order by id), '[]')
  from ride_bumps where ST_Intersects(geom, ST_MakeEnvelope(68, 6, 98, 36, 4326))"
