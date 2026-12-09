# Goa towns from OpenStreetMap (fetched 29 Nov 2026)

Imported into Supabase `roadwatch` as authorities 20–22 and roads 432–506 (`source = 'osm'`).

| Authority | OSM boundary | Roads |
|---|---|---|
| Corporation of the City of Panaji | relation 21793032 | 38 |
| Mapusa Municipal Council | relation 21720763 | 23 |
| Goa PWD - Salcete Division (Margao) | relation 10090774 (Salcete taluka) | 14 named main roads within 3.5 km of Margao |

OpenStreetMap has no boundary for the Margao Municipal Council, so Margao reports route to the Salcete taluka authority. Roads are named trunk, primary, secondary and tertiary ways, merged per name; pieces under 150 m are dropped. No contact details, contractor or budget data (none is public in OSM).

Rebuild: fetch the Overpass queries listed in `scripts/osm-goa-build.py`, then run it.
Map data (c) OpenStreetMap contributors, ODbL 1.0.
