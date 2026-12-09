"""Whole-road digital twin: a 100 m to 1 km stretch of a real road, in metres.

For each road the real centre line and the buildings and named places within
70 m come from OpenStreetMap (Overpass API, ODbL licence) and are cached in
PostGIS (road_osm_lines, road_osm_tiles), so a stretch loads offline after the
first visit. Reports and Bump Radar spots are snapped onto that centre line;
reports less than DUPLICATE_M apart are shown as one pothole with a report
count, and each pothole is described by its nearest landmark.

Everything is projected to the local UTM zone, so x/y are metres east/north of
the stretch's midpoint.
"""
import json
import math
import re
import sys
import time
from typing import Optional

import httpx
from fastapi import APIRouter, HTTPException, Query

from app.services.live_db import one, rows, tx

router = APIRouter(prefix="/screens/road-twin", tags=["road twin"])

OVERPASS = [
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
]
MAX_OFF_ROAD_M = 150    # a report further than this from the road is not placed on it
USER_AGENT = "ROADWATCH road twin (civic hackathon prototype)"
TILE_M = 500            # landmarks are fetched and cached per 500 m of road
CORRIDOR_M = 70         # buildings and places this close to the centre line
DUPLICATE_M = 6         # reports closer than this are treated as one pothole
DEFECTS = ("pothole", "paving_defect", "waterlogging")
OPEN = ("pending", "routed", "in_progress")
STRETCH_M = 100             # a stretch of road this long ...
STRETCH_MIN_POTHOLES = 4    # ... holding this many separate open potholes is flagged for full resurfacing
NEARBY_M = 25               # when filing, open reports this close are offered as "the same pothole?"

# How each sample road is named in OpenStreetMap.
OSM_NAMES = {
    "WEH-NH8": r"Western Express Highway",
    "EEH-NH8": r"Eastern Express Highway",
    "SV-RD-01": r"Swami Vivekanand|S\.? ?V\.? Road",
    "LINK-RD-01": r"Link Road",
    "LBS-MARG-01": r"Lal Bahadur Shastri|L\.? ?B\.? ?S\.? Marg",
    "SBM-MARG-01": r"Senapati Bapat",
    "GHODBUNDER-RD-01": r"Ghod ?bunder",
    "MARINE-DR-01": r"Marine Drive|Netaji Subhash",
}
DRIVABLE = "motorway|trunk|primary|secondary|tertiary|unclassified|residential|motorway_link|trunk_link|primary_link|secondary_link"


def _overpass(query: str, rounds: int = 1, timeout: float = 20) -> dict:
    """Ask each public Overpass server in turn; they are often busy, so retry with backoff."""
    last = None
    for attempt in range(rounds):
        for url in OVERPASS:
            try:
                res = httpx.post(url, data={"data": query}, headers={"User-Agent": USER_AGENT}, timeout=timeout)
                if res.status_code == 200:
                    return res.json()
                last = f"{url} answered {res.status_code}"
            except (httpx.HTTPError, ValueError) as exc:
                last = f"{url}: {type(exc).__name__}"
        if attempt < rounds - 1:
            time.sleep(2 * (attempt + 1))
    raise HTTPException(status_code=503, detail=f"OpenStreetMap is not reachable right now ({last}). Try again in a minute.")


def _utm_srid(lon: float, lat: float) -> int:
    return (32600 if lat >= 0 else 32700) + int((lon + 180) // 6) + 1


def _road(road_id: int) -> dict:
    road = one(
        """SELECT r.id, r.name, r.road_code, r.width_m, r.lane_count, r.surface_type, r.status, a.department_code AS authority,
                  ST_XMin(r.geom) AS x0, ST_YMin(r.geom) AS y0, ST_XMax(r.geom) AS x1, ST_YMax(r.geom) AS y1
           FROM roads r LEFT JOIN authorities a ON a.id = r.authority_id WHERE r.id = %s""", (road_id,))
    if not road:
        raise HTTPException(status_code=404, detail="Road not found")
    return road


def _centre_line(road: dict, patient: bool = False) -> dict:
    """The road's real centre line: cached, else fetched from OpenStreetMap, else the stored line."""
    cached = one("SELECT ST_AsText(geom) AS wkt, osm_ways FROM road_osm_lines WHERE road_id = %s", (road["id"],))
    if cached:
        return {"wkt": cached["wkt"], "source": "openstreetmap", "osm_ways": cached["osm_ways"]}
    pattern = OSM_NAMES.get(road["road_code"], re.escape(road["name"]))
    pad = 0.01
    bbox = f'{road["y0"] - pad},{road["x0"] - pad},{road["y1"] + pad},{road["x1"] + pad}'
    try:
        data = _overpass(f'[out:json][timeout:50];way["highway"~"^({DRIVABLE})$"]["name"~"{pattern}",i]({bbox});out geom;',
                         rounds=3 if patient else 1, timeout=60 if patient else 8)
    except HTTPException:
        data = {}  # Overpass busy: show the stored line now, try OpenStreetMap again next time
    ways = [w for w in data.get("elements", []) if len(w.get("geometry", [])) >= 2]
    if ways:
        lines = ",".join(
            "ST_GeomFromText('LINESTRING(" + ",".join(f'{p["lon"]} {p["lat"]}' for p in w["geometry"]) + ")',4326)"
            for w in ways)
        merged = one(
            f"""SELECT ST_AsText(g) AS wkt, ST_Length(g::geography) AS m FROM (
                  SELECT (ST_Dump(ST_LineMerge(ST_Collect(ARRAY[{lines}])))).geom AS g) x
                ORDER BY ST_Length(g::geography) DESC LIMIT 1""")
        if merged and merged["m"] >= 300:
            with tx("road-twin") as cur:
                cur.execute(
                    """INSERT INTO road_osm_lines (road_id, geom, osm_ways) VALUES (%s, ST_GeomFromText(%s, 4326), %s)
                       ON CONFLICT (road_id) DO UPDATE SET geom = EXCLUDED.geom, osm_ways = EXCLUDED.osm_ways, fetched_at = NOW()""",
                    (road["id"], merged["wkt"], len(ways)))
            return {"wkt": merged["wkt"], "source": "openstreetmap", "osm_ways": len(ways)}
    stored = one("SELECT ST_AsText(geom) AS wkt FROM roads WHERE id = %s", (road["id"],))
    return {"wkt": stored["wkt"], "source": "stored (rough)", "osm_ways": 0}


def _metric_line(wkt: str) -> dict:
    line = one(
        """WITH g AS (SELECT ST_GeomFromText(%s, 4326) AS g)
           SELECT ST_X(ST_Centroid(g)) AS lon, ST_Y(ST_Centroid(g)) AS lat FROM g""", (wkt,))
    srid = _utm_srid(line["lon"], line["lat"])
    pts = rows(
        """SELECT ST_X(p.geom) AS x, ST_Y(p.geom) AS y
           FROM ST_DumpPoints(ST_Transform(ST_GeomFromText(%s, 4326), %s)) p ORDER BY p.path""", (wkt, srid))
    coords = [(p["x"], p["y"]) for p in pts]
    cumulative = [0.0]
    for (ax, ay), (bx, by) in zip(coords, coords[1:]):
        cumulative.append(cumulative[-1] + math.hypot(bx - ax, by - ay))
    return {"srid": srid, "coords": coords, "cum": cumulative, "length": cumulative[-1]}


def _to_metric(lonlats: list, srid: int) -> list:
    if not lonlats:
        return []
    found = rows(
        """SELECT ST_X(ST_Transform(ST_SetSRID(ST_MakePoint(lon, lat), 4326), %s)) AS x,
                  ST_Y(ST_Transform(ST_SetSRID(ST_MakePoint(lon, lat), 4326), %s)) AS y
           FROM unnest(%s::float8[], %s::float8[]) WITH ORDINALITY AS t(lon, lat, n) ORDER BY n""",
        (srid, srid, [p[0] for p in lonlats], [p[1] for p in lonlats]))
    return [(r["x"], r["y"]) for r in found]


def _locate(line: dict, x: float, y: float):
    """Distance along the line, signed sideways offset (+ = left) and the nearest point."""
    best = None
    for i, ((ax, ay), (bx, by)) in enumerate(zip(line["coords"], line["coords"][1:])):
        dx, dy = bx - ax, by - ay
        seg2 = dx * dx + dy * dy or 1e-9
        t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / seg2))
        px, py = ax + t * dx, ay + t * dy
        dist = math.hypot(x - px, y - py)
        if best is None or dist < best[0]:
            side = 1 if (dx * (y - ay) - dy * (x - ax)) > 0 else -1
            best = (dist, line["cum"][i] + t * math.sqrt(seg2), side * dist)
    return best[1], best[2], best[0]


def _point_at(line: dict, along: float):
    along = max(0.0, min(line["length"], along))
    for i in range(len(line["coords"]) - 1):
        if line["cum"][i + 1] >= along:
            (ax, ay), (bx, by) = line["coords"][i], line["coords"][i + 1]
            seg = line["cum"][i + 1] - line["cum"][i] or 1e-9
            t = (along - line["cum"][i]) / seg
            return ax + t * (bx - ax), ay + t * (by - ay), (bx - ax) / seg, (by - ay) / seg
    (ax, ay), (bx, by) = line["coords"][-2], line["coords"][-1]
    seg = math.hypot(bx - ax, by - ay) or 1e-9
    return bx, by, (bx - ax) / seg, (by - ay) / seg


def _slice(line: dict, start: float, end: float) -> list:
    pts = [_point_at(line, start)[:2]]
    pts += [c for c, d in zip(line["coords"], line["cum"]) if start < d < end]
    pts.append(_point_at(line, end)[:2])
    return pts


OSM_API = "https://api.openstreetmap.org/api/0.6/map"
LANDMARK_KEYS = ("amenity", "shop", "tourism", "leisure")


def _kind(tags: dict) -> str:
    kind = (tags.get("amenity") or tags.get("shop") or tags.get("tourism") or tags.get("leisure")
            or ("station" if tags.get("railway") == "station" else None)
            or ("bus stop" if tags.get("highway") == "bus_stop" else None)
            or ("building" if "building" in tags else "place"))
    return kind.replace("_", " ")


def _height(tags: dict):
    try:
        if tags.get("height"):
            return float(str(tags["height"]).split()[0])
        if tags.get("building:levels"):
            return float(tags["building:levels"]) * 3.2
    except ValueError:
        pass
    return None


def _is_landmark(tags: dict) -> bool:
    return bool(tags.get("name")) and (any(k in tags for k in LANDMARK_KEYS)
                                       or tags.get("railway") == "station" or tags.get("highway") == "bus_stop")


def _osm_api_features(south: float, west: float, north: float, east: float) -> list:
    """Fallback when every Overpass server is busy: raw map data for one small box from the main OSM API."""
    import xml.etree.ElementTree as ET
    try:
        res = httpx.get(OSM_API, params={"bbox": f"{west:.6f},{south:.6f},{east:.6f},{north:.6f}"},
                        headers={"User-Agent": USER_AGENT}, timeout=30)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=503, detail=f"OpenStreetMap is not reachable right now ({type(exc).__name__}).")
    if res.status_code != 200:
        raise HTTPException(status_code=503, detail=f"OpenStreetMap answered {res.status_code}.")
    if b"<!DOCTYPE" in res.content or b"<!ENTITY" in res.content:
        raise HTTPException(status_code=502, detail="Unexpected map data from OpenStreetMap.")
    root = ET.fromstring(res.content)
    tags_of = lambda el: {t.get("k"): t.get("v") for t in el.findall("tag")}
    nodes = {n.get("id"): (float(n.get("lon")), float(n.get("lat"))) for n in root.findall("node")}
    features = []
    for n in root.findall("node"):
        tags = tags_of(n)
        if _is_landmark(tags):
            features.append({"id": f"n{n.get('id')}", "name": tags.get("name"), "kind": _kind(tags),
                             "point": list(nodes[n.get("id")])})
    for w in root.findall("way"):
        tags = tags_of(w)
        pts = [nodes[r.get("ref")] for r in w.findall("nd") if r.get("ref") in nodes]
        if len(pts) < 3 or not ("building" in tags or _is_landmark(tags)):
            continue
        feature = {"id": f"w{w.get('id')}", "name": tags.get("name") if _is_landmark(tags) or "building" in tags else None,
                   "kind": _kind(tags)}
        if "building" in tags:
            feature["height"] = _height(tags)
            feature["footprint"] = [list(p) for p in pts]
        else:
            feature["point"] = [sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)]
        features.append(feature)
    return features


def _tile_features(road: dict, line: dict, tile: int, patient: bool = False) -> list:
    cached = one("SELECT features FROM road_osm_tiles WHERE road_id = %s AND tile = %s", (road["id"], tile))
    if cached:
        return cached["features"]
    start, end = tile * TILE_M, min(line["length"], (tile + 1) * TILE_M)
    piece = _slice(line, start, end)
    step = max(1, len(piece) // 40)
    piece = piece[::step] + [piece[-1]]
    lonlat = rows(
        """SELECT ST_X(ST_Transform(ST_SetSRID(ST_MakePoint(x, y), %s), 4326)) AS lon,
                  ST_Y(ST_Transform(ST_SetSRID(ST_MakePoint(x, y), %s), 4326)) AS lat
           FROM unnest(%s::float8[], %s::float8[]) WITH ORDINALITY AS t(x, y, n) ORDER BY n""",
        (line["srid"], line["srid"], [p[0] for p in piece], [p[1] for p in piece]))
    around = ",".join(f'{p["lat"]:.6f},{p["lon"]:.6f}' for p in lonlat)
    try:
        if not patient:
            raise HTTPException(status_code=503, detail="live request: use the main OSM API")
        data = _overpass(
        f'[out:json][timeout:50];('
        f'way["building"](around:{CORRIDOR_M},{around});'
        f'nwr["name"]["amenity"](around:{CORRIDOR_M},{around});'
        f'nwr["name"]["shop"](around:{CORRIDOR_M},{around});'
        f'nwr["name"]["tourism"](around:{CORRIDOR_M},{around});'
        f'nwr["name"]["leisure"](around:{CORRIDOR_M},{around});'
        f'nwr["name"]["railway"="station"](around:{CORRIDOR_M},{around});'
        f'node["name"]["highway"="bus_stop"](around:{CORRIDOR_M},{around});'
        f');out geom;', rounds=3 if patient else 1, timeout=60 if patient else 12)
    except HTTPException:
        pad = 0.0008  # about 85 m around the tile
        features = _osm_api_features(min(p["lat"] for p in lonlat) - pad, min(p["lon"] for p in lonlat) - pad,
                                     max(p["lat"] for p in lonlat) + pad, max(p["lon"] for p in lonlat) + pad)
        data = None
    if data is not None:
        features = []
    for el in (data or {}).get("elements", []):
        tags = el.get("tags", {})
        kind = (tags.get("amenity") or tags.get("shop") or tags.get("tourism") or tags.get("leisure")
                or ("station" if tags.get("railway") == "station" else None)
                or ("bus stop" if tags.get("highway") == "bus_stop" else None)
                or ("building" if "building" in tags else "place"))
        feature = {"id": f'{el["type"][0]}{el["id"]}', "name": tags.get("name"), "kind": kind.replace("_", " ")}
        if el["type"] == "way" and len(el.get("geometry", [])) >= 3 and "building" in tags:
            levels = tags.get("building:levels")
            height = tags.get("height")
            try:
                feature["height"] = float(str(height).split()[0]) if height else float(levels) * 3.2 if levels else None
            except ValueError:
                feature["height"] = None
            feature["footprint"] = [[p["lon"], p["lat"]] for p in el["geometry"]]
        elif el["type"] == "node":
            feature["point"] = [el["lon"], el["lat"]]
        elif el.get("bounds"):
            b = el["bounds"]
            feature["point"] = [(b["minlon"] + b["maxlon"]) / 2, (b["minlat"] + b["maxlat"]) / 2]
        else:
            continue
        features.append(feature)
    with tx("road-twin") as cur:
        cur.execute(
            """INSERT INTO road_osm_tiles (road_id, tile, features) VALUES (%s, %s, %s::jsonb)
               ON CONFLICT (road_id, tile) DO UPDATE SET features = EXCLUDED.features, fetched_at = NOW()""",
            (road["id"], tile, json.dumps(features)))
    return features


@router.get("/roads")
def twin_roads(region: str = "IN"):
    return rows(
        """SELECT r.id, r.name, r.road_code, ROUND(ST_Length(COALESCE(o.geom, r.geom)::geography)) AS length_m,
                  (o.road_id IS NOT NULL) AS real_geometry,
                  (SELECT COUNT(*) FROM complaints c WHERE c.road_id = r.id AND c.category = ANY(%s)
                     AND c.status NOT IN ('rejected')) AS defects
           FROM roads r JOIN authorities a ON a.id = r.authority_id LEFT JOIN road_osm_lines o ON o.road_id = r.id
           WHERE a.region_code = %s AND r.road_code NOT LIKE 'WARD-%%' ORDER BY defects DESC, r.name""",
        (list(DEFECTS), region))


def _resurface_stretches(alongs: list) -> list:
    """Stretches to resurface whole instead of patching pothole by pothole.

    ``alongs`` are open pothole reports in metres along the road. Reports under
    DUPLICATE_M apart count as one pothole; any STRETCH_M window holding at least
    STRETCH_MIN_POTHOLES potholes is flagged, and overlapping windows are joined.
    """
    holes: list = []
    for a in sorted(alongs):
        if holes and a - holes[-1][-1] < DUPLICATE_M:
            holes[-1].append(a)
        else:
            holes.append([a])
    centres = [sum(h) / len(h) for h in holes]
    stretches: list = []
    for a in centres:
        inside = [c for c in centres if a <= c <= a + STRETCH_M]
        if len(inside) < STRETCH_MIN_POTHOLES:
            continue
        if stretches and a <= stretches[-1]["end_m"]:
            stretches[-1]["end_m"] = max(stretches[-1]["end_m"], inside[-1])
        else:
            stretches.append({"start_m": a, "end_m": inside[-1]})
    for st in stretches:
        st["potholes"] = sum(1 for c in centres if st["start_m"] <= c <= st["end_m"])
        st["reports"] = sum(1 for x in alongs if st["start_m"] - DUPLICATE_M < x < st["end_m"] + DUPLICATE_M)
        st["start_m"], st["end_m"] = round(st["start_m"], 1), round(st["end_m"], 1)
    return stretches


@router.get("/nearby")
def nearby_reports(lat: float = Query(..., ge=-90, le=90), lon: float = Query(..., ge=-180, le=180),
                   radius_m: float = Query(default=NEARBY_M, ge=5, le=100)):
    """Open reports close to a point, so a citizen can confirm one instead of filing a duplicate."""
    found = rows(
        """WITH p AS (SELECT ST_SetSRID(ST_MakePoint(%(lon)s, %(lat)s), 4326) AS g)
           SELECT c.id, c.title, c.category, c.status, c.priority, c.created_at, c.road_id, r.name AS road_name,
                  CASE WHEN length(c.image_url) < 2048 THEN c.image_url END AS image_url,
                  ROUND(ST_Distance(c.geom::geography, p.g::geography)::numeric, 1) AS distance_m,
                  (SELECT COUNT(*) FROM complaint_verifications v
                    WHERE v.complaint_id = c.id AND v.vote_type = 'confirm_hazard') AS confirmations,
                  CASE WHEN COALESCE(o.geom, r.geom) IS NOT NULL THEN
                    ROUND((ST_LineLocatePoint(COALESCE(o.geom, r.geom), c.geom)
                           * ST_Length(COALESCE(o.geom, r.geom)::geography))::numeric) END AS along_m
           FROM complaints c CROSS JOIN p
           LEFT JOIN roads r ON r.id = c.road_id
           LEFT JOIN road_osm_lines o ON o.road_id = c.road_id
           WHERE c.status = ANY(%(open)s) AND c.category = ANY(%(defects)s)
             AND ST_DWithin(c.geom::geography, p.g::geography, %(radius)s)
           ORDER BY distance_m LIMIT 5""",
        {"lat": lat, "lon": lon, "radius": radius_m, "open": list(OPEN), "defects": list(DEFECTS)})
    for f in found:
        f["distance_m"] = float(f["distance_m"])
        f["along_m"] = float(f["along_m"]) if f["along_m"] is not None else None
    return {"radius_m": radius_m, "reports": found}


@router.get("/stretches")
def resurfacing_stretches(region: str = "IN"):
    """Every stretch in the region that needs full resurfacing (see _resurface_stretches)."""
    found = rows(
        """SELECT r.id AS road_id, r.name, r.road_code, a.name AS authority,
                  ST_LineLocatePoint(COALESCE(o.geom, r.geom), c.geom)
                    * ST_Length(COALESCE(o.geom, r.geom)::geography) AS along
           FROM complaints c
           JOIN roads r ON r.id = c.road_id
           JOIN authorities a ON a.id = r.authority_id
           LEFT JOIN road_osm_lines o ON o.road_id = r.id
           WHERE a.region_code = %s AND c.status = ANY(%s) AND c.category IN ('pothole', 'paving_defect')
             AND ST_DWithin(c.geom::geography, COALESCE(o.geom, r.geom)::geography, %s)""",
        (region, list(OPEN), MAX_OFF_ROAD_M))
    by_road: dict = {}
    for f in found:
        by_road.setdefault(f["road_id"], {"meta": f, "alongs": []})["alongs"].append(float(f["along"]))
    out = []
    for road_id, item in by_road.items():
        for st in _resurface_stretches(item["alongs"]):
            m = item["meta"]
            out.append({"road_id": road_id, "road": m["name"], "road_code": m["road_code"], "authority": m["authority"], **st})
    out.sort(key=lambda s: -s["potholes"])
    return {"rule": {"window_m": STRETCH_M, "min_potholes": STRETCH_MIN_POTHOLES}, "stretches": out}


@router.get("/{road_id}")
def road_twin(road_id: int, start_m: Optional[float] = Query(default=None, ge=0),
              length_m: float = Query(default=250, ge=50, le=1000)):
    road = _road(road_id)
    centre = _centre_line(road)
    line = _metric_line(centre["wkt"])
    srid, total = line["srid"], line["length"]

    # Reports and Bump Radar spots near this road, in metres along the centre line.
    reports = rows(
        """SELECT c.id, c.title, c.category, c.status, c.priority, c.created_at,
                  ST_X(c.geom) AS lon, ST_Y(c.geom) AS lat,
                  (SELECT s.depth_cm FROM pothole_3d_scans s WHERE s.complaint_id = c.id ORDER BY s.id DESC LIMIT 1) AS scan_depth_cm,
                  (SELECT s.width_m FROM pothole_3d_scans s WHERE s.complaint_id = c.id ORDER BY s.id DESC LIMIT 1) AS scan_width_m
           FROM complaints c
           WHERE c.category = ANY(%s) AND c.status <> 'rejected'
             AND (c.road_id = %s OR ST_DWithin(c.geom::geography, ST_GeomFromText(%s, 4326)::geography, 40))""",
        (list(DEFECTS), road_id, centre["wkt"]))
    metric = _to_metric([(r["lon"], r["lat"]) for r in reports], srid)
    for report, (x, y) in zip(reports, metric):
        along, offset, distance = _locate(line, x, y)
        report.update(along=along, offset=offset, off_road_m=distance)
    unplaced = [r["id"] for r in reports if r["off_road_m"] > MAX_OFF_ROAD_M]
    reports = [r for r in reports if r["off_road_m"] <= MAX_OFF_ROAD_M]

    if start_m is None:  # open on the busiest stretch
        if reports:
            alongs = sorted(r["along"] for r in reports)
            best = max(alongs, key=lambda a: sum(1 for b in alongs if a <= b <= a + length_m))
            start_m = max(0.0, min(total - length_m, best - 0.15 * length_m))
        else:
            start_m = 0.0
    start_m = max(0.0, min(start_m, max(0.0, total - length_m)))
    end_m = min(total, start_m + length_m)
    mid_x, mid_y, _, _ = _point_at(line, (start_m + end_m) / 2)
    local = lambda x, y: (round(x - mid_x, 2), round(y - mid_y, 2))
    half_width = float(road["width_m"] or 14) / 2

    # Stretches with so many potholes that the whole stretch should be resurfaced.
    stretches = [
        {**st, "start_m": round(max(st["start_m"], start_m) - start_m, 1), "end_m": round(min(st["end_m"], end_m) - start_m, 1),
         "road_start_m": st["start_m"], "road_end_m": st["end_m"]}
        for st in _resurface_stretches([r["along"] for r in reports
                                        if r["status"] in OPEN and r["category"] in ("pothole", "paving_defect")])
        if st["end_m"] >= start_m and st["start_m"] <= end_m
    ]

    # Group reports that are really one pothole.
    window = sorted((r for r in reports if start_m <= r["along"] <= end_m), key=lambda r: r["along"])
    groups: list = []
    for r in window:
        lateral = max(-half_width * 0.85, min(half_width * 0.85, r["offset"]))
        px, py, tx_, ty_ = _point_at(line, r["along"])
        r["x"], r["y"] = px - ty_ * lateral, py + tx_ * lateral
        home = next((g for g in groups if math.hypot(g["x"] - r["x"], g["y"] - r["y"]) < DUPLICATE_M), None)
        if home:
            home["reports"].append(r)
        else:
            groups.append({"x": r["x"], "y": r["y"], "reports": [r]})

    # Buildings and named places along the stretch (cached per 500 m tile).
    # Only cached tiles here, so the road always opens instantly; missing ones are
    # fetched by POST .../landmarks and the client reloads.
    wanted = list(range(int(start_m // TILE_M), int(end_m // TILE_M) + 1))
    cached = rows("SELECT tile, features FROM road_osm_tiles WHERE road_id = %s AND tile = ANY(%s)", (road_id, wanted))
    features = [f for c in cached for f in c["features"]]
    missing_tiles = sorted(set(wanted) - {c["tile"] for c in cached})
    if centre["source"] != "openstreetmap":
        features, missing_tiles = [], []  # buildings would be misplaced against the rough stored line
    tiles_ok = not missing_tiles and centre["source"] == "openstreetmap"
    seen = set()
    lonlats, owners = [], []
    for f in features:
        if f["id"] in seen:
            continue
        seen.add(f["id"])
        for p in f.get("footprint") or [f.get("point")]:
            lonlats.append(p)
            owners.append(f)
    xy = _to_metric(lonlats, srid)
    placed: dict = {}
    for f, (x, y) in zip(owners, xy):
        placed.setdefault(f["id"], {"f": f, "pts": []})["pts"].append((x, y))
    buildings, landmarks = [], []
    for item in placed.values():
        f, pts = item["f"], item["pts"]
        cx, cy = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
        along, offset, dist = _locate(line, cx, cy)
        if not (start_m - 30 <= along <= end_m + 30) or dist > CORRIDOR_M + 20:
            continue
        if f.get("footprint"):
            buildings.append({"id": f["id"], "name": f["name"], "kind": f["kind"],
                              "height": f.get("height") or 9.6, "height_known": f.get("height") is not None,
                              "footprint": [local(x, y) for x, y in pts]})
        if f.get("name"):
            lx, ly = local(cx, cy)
            landmarks.append({"id": f["id"], "name": f["name"], "kind": f["kind"], "x": lx, "y": ly,
                              "along": round(along - start_m, 1), "_abs": (cx, cy)})

    ids = [r["id"] for g in groups for r in g["reports"]]
    confirmations = {r["complaint_id"]: r["n"] for r in rows(
        """SELECT complaint_id, COUNT(*) AS n FROM complaint_verifications
           WHERE vote_type = 'confirm_hazard' AND complaint_id = ANY(%s) GROUP BY complaint_id""", (ids,))} if ids else {}
    potholes = []
    for g in groups:
        rs = g["reports"]
        lead = max(rs, key=lambda r: (r["priority"] or 0))
        scanned = next((r for r in rs if r["scan_depth_cm"]), None)
        near = min(landmarks, key=lambda m: math.hypot(m["_abs"][0] - g["x"], m["_abs"][1] - g["y"]), default=None)
        gx, gy = local(g["x"], g["y"])
        potholes.append({
            "x": gx, "y": gy, "along": round(sum(r["along"] for r in rs) / len(rs) - start_m, 1),
            "reports": len(rs), "report_ids": [r["id"] for r in rs],
            "confirmations": sum(confirmations.get(r["id"], 0) for r in rs), "title": lead["title"], "category": lead["category"],
            "status": "open" if any(r["status"] in ("pending", "routed", "in_progress") for r in rs) else lead["status"],
            "priority": max(r["priority"] or 0 for r in rs),
            "depth_cm": float(scanned["scan_depth_cm"]) if scanned else round(3.8 + (lead["priority"] or 3) * 2.4, 1),
            "width_m": float(scanned["scan_width_m"]) if scanned else round(0.75 + (lead["priority"] or 3) * 0.22, 2),
            "measured": scanned is not None,
            "snapped_m": round(max(r["off_road_m"] for r in rs), 1),
            "nearest_landmark": {"name": near["name"], "kind": near["kind"],
                                 "distance_m": round(math.hypot(near["_abs"][0] - g["x"], near["_abs"][1] - g["y"]))} if near else None,
        })
    for m in landmarks:
        m.pop("_abs")

    spots = rows(
        """SELECT b.lon, b.lat, b.hits, b.rides, b.confirmed FROM (
             SELECT ST_X(ST_Centroid(ST_Collect(geom))) AS lon, ST_Y(ST_Centroid(ST_Collect(geom))) AS lat,
                    COUNT(*) AS hits, COUNT(DISTINCT ride_id) AS rides,
                    (COUNT(*) >= 3 AND COUNT(DISTINCT ride_id) >= 2) AS confirmed
             FROM (SELECT *, ST_ClusterDBSCAN(ST_Transform(geom, 3857), eps := 15, minpoints := 1) OVER () AS k FROM ride_bumps) z
             GROUP BY k) b
           WHERE ST_DWithin(ST_SetSRID(ST_MakePoint(b.lon, b.lat), 4326)::geography, ST_GeomFromText(%s, 4326)::geography, 40)""",
        (centre["wkt"],))
    bumps = []
    for s, (x, y) in zip(spots, _to_metric([(s["lon"], s["lat"]) for s in spots], srid)):
        along, _, _ = _locate(line, x, y)
        if start_m <= along <= end_m:
            bx, by = local(x, y)
            bumps.append({"x": bx, "y": by, "hits": s["hits"], "rides": s["rides"], "confirmed": s["confirmed"]})

    return {
        "road": {k: road[k] for k in ("id", "name", "road_code", "lane_count", "surface_type", "status", "authority")}
                | {"width_m": half_width * 2, "length_m": round(total)},
        "geometry_source": centre["source"],
        "window": {"start_m": round(start_m), "end_m": round(end_m), "length_m": round(end_m - start_m)},
        "centre_line": [local(x, y) for x, y in _slice(line, start_m, end_m)],
        "potholes": potholes,
        "bumps": bumps,
        "buildings": buildings,
        "landmarks": sorted(landmarks, key=lambda m: m["along"]),
        "duplicate_radius_m": DUPLICATE_M,
        "resurface_stretches": stretches,
        "resurface_rule": {"window_m": STRETCH_M, "min_potholes": STRETCH_MIN_POTHOLES},
        "reports_in_window": len(window),
        "unplaced_report_ids": unplaced,
        "landmarks_available": tiles_ok,
        "missing_tiles": missing_tiles,
        "attribution": "Map data © OpenStreetMap contributors (ODbL)",
    }


@router.post("/{road_id}/landmarks")
def fetch_landmarks(road_id: int, tiles: str = Query(..., pattern=r"^\d+(,\d+){0,3}$")):
    """Fetch and cache buildings and places for up to 4 missing 500 m tiles of a road."""
    road = _road(road_id)
    centre = _centre_line(road)
    if centre["source"] != "openstreetmap":
        raise HTTPException(status_code=409, detail="This road's real shape is not loaded yet, so buildings cannot be placed.")
    line = _metric_line(centre["wkt"])
    done, failed = [], []
    for tile in sorted({int(t) for t in tiles.split(",")}):
        if tile * TILE_M > line["length"]:
            continue
        try:
            done.append({"tile": tile, "features": len(_tile_features(road, line, tile))})
        except HTTPException:
            failed.append(tile)
    return {"fetched": done, "failed": failed}


def warm(road_id: int) -> None:
    """Fetch and cache a road's centre line and every 500 m tile, so the demo never waits on Overpass."""
    road = _road(road_id)
    line = _metric_line(_centre_line(road, patient=True)["wkt"])
    tiles = int(line["length"] // TILE_M) + 1
    for tile in range(tiles):
        try:
            count = len(_tile_features(road, line, tile, patient=True))
            print(f"{road['name']}: tile {tile + 1}/{tiles}, {count} features", flush=True)
        except HTTPException as exc:
            print(f"{road['name']}: tile {tile + 1}/{tiles} failed: {exc.detail}", flush=True)


if __name__ == "__main__":  # python -m app.api.road_twin 8 3 ...
    for arg in sys.argv[1:]:
        warm(int(arg))
