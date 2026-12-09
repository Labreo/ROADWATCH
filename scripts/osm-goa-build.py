"""Build Supabase import rows (authorities, roads) for Goa towns from OpenStreetMap.

Input: Overpass JSON saved by hand (see supabase/README-data.md):
  bounds.json        relations 10090774 (Salcete taluka), 21720763 (Mapusa), 21793032 (Panaji), `out geom`
  roads_<town>.json  named trunk/primary/secondary/tertiary ways, `out geom tags`
Output: authorities.json and roads.json in the export format of export-for-supabase.sh.

Geometry is assembled in a local PostGIS session (temporary tables only).
Map data (c) OpenStreetMap contributors, ODbL.

  python scripts/osm-goa-build.py <osm-dir> <first-authority-id> <first-road-id>
"""
import json
import os
import sys

import psycopg2

OSM, FIRST_AUTH, FIRST_ROAD = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])

# relation id -> (authority name, code, kind, roads file, town code)
TOWNS = {
    21793032: ("Corporation of the City of Panaji", "CCP-PANAJI", "municipal", "roads_panaji.json", "PNJ"),
    21720763: ("Mapusa Municipal Council", "MMC-MAPUSA", "municipal", "roads_mapusa.json", "MAP"),
    # OpenStreetMap has no Margao town boundary; Salcete taluka holds Margao.
    10090774: ("Goa PWD - Salcete Division (Margao)", "PWD-GA-SALCETE", "state_pwd", "roads_margao.json", "MRG"),
}
HIGHWAY = {"trunk": "NH", "primary": "Major", "secondary": "City", "tertiary": "City"}

db = psycopg2.connect(host="localhost", user="postgres", password=os.environ.get("POSTGRES_PASSWORD", "postgres"),
                      dbname="roadwatch")
cur = db.cursor()


def line_wkt(geom):
    return "LINESTRING(" + ",".join(f"{p['lon']} {p['lat']}" for p in geom) + ")"


bounds = {e["id"]: e for e in json.load(open(os.path.join(OSM, "bounds.json")))["elements"]}
authorities, roads = [], []
auth_id, road_id = FIRST_AUTH, FIRST_ROAD

for rel_id, (name, code, kind, roads_file, town) in TOWNS.items():
    path = os.path.join(OSM, roads_file)
    if rel_id not in bounds or not os.path.exists(path):
        print(f"skip {name}: missing data", file=sys.stderr)
        continue
    try:
        ways = json.load(open(path))["elements"]
    except ValueError:
        print(f"skip {name}: bad roads file", file=sys.stderr)
        continue
    outer = [line_wkt(m["geometry"]) for m in bounds[rel_id]["members"]
             if m["type"] == "way" and m.get("role") in ("outer", "") and m.get("geometry")]
    cur.execute("""SELECT ST_AsEWKT(g) FROM (SELECT (ST_Dump(ST_BuildArea(ST_Collect(
                     ARRAY(SELECT ST_GeomFromText(w, 4326) FROM unnest(%s::text[]) w))))).geom AS g) d
                   ORDER BY ST_Area(g) DESC LIMIT 1""", (outer,))
    boundary = cur.fetchone()[0]
    authorities.append({"id": auth_id, "name": name, "code": code, "kind": kind, "contact_email": None,
                        "contact_phone": None, "boundary": boundary, "source": "osm"})

    # Merge each road name's ways; keep every connected piece over 150 m as its own road.
    by_name: dict = {}
    for w in ways:
        if w.get("type") == "way" and w.get("geometry") and len(w["geometry"]) > 1:
            by_name.setdefault(w["tags"]["name"].strip(), []).append(w)
    for road_name, ws in sorted(by_name.items()):
        cur.execute("""SELECT ST_AsEWKT(g), ST_Length(g::geography) FROM (
                         SELECT (ST_Dump(ST_LineMerge(ST_Collect(ARRAY(
                           SELECT ST_GeomFromText(w, 4326) FROM unnest(%s::text[]) w))))).geom AS g) d
                       WHERE GeometryType(g) = 'LINESTRING' AND ST_Length(g::geography) > 150
                       ORDER BY 2 DESC""", ([line_wkt(w["geometry"]) for w in ws],))
        pieces = cur.fetchall()
        hw = ws[0]["tags"].get("highway", "tertiary")
        for i, (geom, length_m) in enumerate(pieces):
            roads.append({
                "id": road_id, "name": road_name if len(pieces) == 1 else f"{road_name} (part {i + 1})",
                "code": f"GA-{town}-{ws[0]['id']}" + (f"-{i + 1}" if len(pieces) > 1 else ""),
                "condition": "good", "road_type": HIGHWAY.get(hw, "City"),
                "surface_type": ws[0]["tags"].get("surface"), "lane_count": int(ws[0]["tags"]["lanes"])
                if ws[0]["tags"].get("lanes", "").isdigit() else None,
                "width_m": None, "length_km": round(length_m / 1000, 2), "last_relaid_on": None,
                "authority_id": auth_id, "contractor_id": None, "geom": geom, "osm_ways": len(ws), "source": "osm",
            })
            road_id += 1
    print(f"{name}: {sum(1 for r in roads if r['authority_id'] == auth_id)} roads", file=sys.stderr)
    auth_id += 1

json.dump(authorities, open(os.path.join(OSM, "authorities.json"), "w"))
json.dump(roads, open(os.path.join(OSM, "roads.json"), "w"))
db.rollback()
