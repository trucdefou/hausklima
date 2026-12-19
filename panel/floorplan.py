"""Floor plan of the house: rooms drawn to scale from their measurements, and what is on their walls and inside them.

Every length is in centimetres, y growing downwards. A room is a rectangle at (x, y) with its width (w) and length (h).
An L-shaped room is the same rectangle without one corner ("cut": which corner, and how wide and long the missing part
is). Its walls are numbered clockwise from the top left corner, or from the first corner after the missing one at the
top left. A room of any other shape is a polygon ("points": its corners clockwise, relative to its top left corner, so
w and h are the size of the box around it); its walls are numbered from the first corner. Windows, doors and radiators
sit on a wall, at a distance from where that wall starts. A climate sensor, a plant or a plug is a point inside the
room's box. A polygon room
can lock some walls ("locked": their numbers), so the editor keeps their length when it changes another one."""
import math
import re
import statistics
from datetime import datetime, timedelta

from flask import Blueprint, abort, jsonify, request

from common import clean_text, request_json, to_number
from config import OUTDOOR, read_config, save_config
from database import fetch
from live import live

blueprint = Blueprint("floorplan", __name__)

MAX_ROOMS, MAX_ITEMS = 60, 400
MAX_CM = 10000   # 100 m: room positions and sizes stay inside this square
MAX_POINTS = 40
CORNERS = ("nw", "ne", "se", "sw")
WALL_KINDS = ("window", "door", "radiator")
POINT_KINDS = ("sensor", "plant", "plug")   # a point inside the room, linked to a climate sensor, a plant or a plug
KINDS = WALL_KINDS + POINT_KINDS
ID = re.compile(r"^[A-Za-z0-9_-]{1,40}$")
DEFAULT_PLAN = {"height": 250, "rooms": [], "items": []}


def plan_of(cfg):
    return cfg.get("floorplan") or dict(DEFAULT_PLAN)


def number(value, low, high, rounding=1):
    n = to_number(value)
    if n is None or not low <= n <= high:
        abort(400, "err.floorplan")
    return round(n / rounding) * rounding


def identifier(value):
    value = str(value or "")
    if not ID.match(value):
        abort(400, "err.floorplan")
    return value


def outline(room):
    """Corners of the room, clockwise, relative to its top left corner (the same as floorplan.js draws)."""
    if room.get("points"):
        return [tuple(p) for p in room["points"]]
    w, h, cut = room["w"], room["h"], room.get("cut")
    if not cut:
        return [(0, 0), (w, 0), (w, h), (0, h)]
    cw, ch = cut["w"], cut["h"]
    return {"ne": [(0, 0), (w - cw, 0), (w - cw, ch), (w, ch), (w, h), (0, h)],
            "se": [(0, 0), (w, 0), (w, h - ch), (w - cw, h - ch), (w - cw, h), (0, h)],
            "sw": [(0, 0), (w, 0), (w, h), (cw, h), (cw, h - ch), (0, h - ch)],
            "nw": [(cw, 0), (w, 0), (w, h), (0, h), (0, ch), (cw, ch)]}[cut["corner"]]


def wall_lengths(room):
    corners = outline(room)
    return [math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(corners, corners[1:] + corners[:1])]


def crosses(a, b, c, d):
    """Whether the segments ab and cd cross or touch."""
    def side(p, q, r):
        v = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
        return (v > 0) - (v < 0)

    def within(p, q, r):   # r on the line pq lies between p and q
        return min(p[0], q[0]) <= r[0] <= max(p[0], q[0]) and min(p[1], q[1]) <= r[1] <= max(p[1], q[1])
    s1, s2, s3, s4 = side(a, b, c), side(a, b, d), side(c, d, a), side(c, d, b)
    if s1 != s2 and s3 != s4:
        return True
    return any(s == 0 and within(p, q, r) for s, p, q, r in ((s1, a, b, c), (s2, a, b, d), (s3, c, d, a), (s4, c, d, b)))


def valid_points(points):
    """Corners of a polygon room: at least 3, clockwise, touching the top and left of its box, no wall crossing another."""
    if not isinstance(points, list) or not 3 <= len(points) <= MAX_POINTS:
        abort(400, "err.floorplan")
    corners = []
    for p in points:
        if not isinstance(p, (list, tuple)) or len(p) != 2:
            abort(400, "err.floorplan")
        corners.append((number(p[0], 0, MAX_CM), number(p[1], 0, MAX_CM)))
    n = len(corners)
    walls = [(corners[i], corners[(i + 1) % n]) for i in range(n)]
    if any(a == b for a, b in walls) or min(x for x, _ in corners) != 0 or min(y for _, y in corners) != 0:
        abort(400, "err.floorplan")
    # Clockwise on screen, where y grows downwards, makes this sum positive
    if sum(a[0] * b[1] - b[0] * a[1] for a, b in walls) <= 0:
        abort(400, "err.floorplan")
    for i in range(n):
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue   # the first and the last wall share a corner
            if crosses(*walls[i], *walls[j]):
                abort(400, "err.floorplan")
    return corners


def valid_room(r):
    if not isinstance(r, dict):
        abort(400, "err.floorplan")
    height = to_number(r.get("height"))
    room = {"id": identifier(r.get("id")), "name": clean_text(r.get("name"), 40), "sensor": clean_text(r.get("sensor"), 60),
            "x": number(r.get("x"), 0, MAX_CM), "y": number(r.get("y"), 0, MAX_CM),
            "height": number(height, 150, 600) if height is not None else None, "cut": None, "points": None}
    if r.get("points"):   # the size of a polygon room is the box around its corners
        corners = valid_points(r["points"])
        room.update(points=[list(p) for p in corners], w=max(x for x, _ in corners), h=max(y for _, y in corners))
        locked = r.get("locked") or []   # walls whose length stays when another one changes
        if not isinstance(locked, list) or any(not isinstance(i, int) or isinstance(i, bool) or not 0 <= i < len(corners) for i in locked):
            abort(400, "err.floorplan")
        room["locked"] = sorted(set(locked))
        if room["w"] < 20 or room["h"] < 20:
            abort(400, "err.floorplan")
        return room
    room.update(w=number(r.get("w"), 20, MAX_CM), h=number(r.get("h"), 20, MAX_CM))
    cut = r.get("cut")
    if cut:
        if not isinstance(cut, dict) or cut.get("corner") not in CORNERS:
            abort(400, "err.floorplan")
        room["cut"] = {"corner": cut["corner"], "w": number(cut.get("w"), 10, room["w"] - 10),
                       "h": number(cut.get("h"), 10, room["h"] - 10)}
    return room


def valid_item(i, rooms):
    if not isinstance(i, dict) or i.get("kind") not in KINDS or i.get("room") not in rooms:
        abort(400, "err.floorplan")
    room = rooms[i["room"]]
    item = {"id": identifier(i.get("id")), "kind": i["kind"], "room": i["room"]}
    if i["kind"] in POINT_KINDS:
        link = i["kind"]   # the field that names what the point stands for: sensor, plant or plug
        item.update({"x": number(i.get("x"), 0, room["w"]), "y": number(i.get("y"), 0, room["h"]),
                     link: clean_text(i.get(link), 60)})
        return item
    walls = wall_lengths(room)
    wall = to_number(i.get("wall"), int)
    if wall is None or not 0 <= wall < len(walls):
        abort(400, "err.floorplan")
    side = walls[wall]
    length = number(i.get("len"), 10, side)
    item.update(wall=wall, len=length, at=number(i.get("at"), 0, side - length),
                flip=bool(i.get("flip")), inward=i.get("inward", True) is not False)
    return item


def valid_plan(data):
    if not isinstance(data, dict) or not isinstance(data.get("rooms"), list) or not isinstance(data.get("items"), list):
        abort(400, "err.floorplan")
    if len(data["rooms"]) > MAX_ROOMS or len(data["items"]) > MAX_ITEMS:
        abort(400, "err.floorplan")
    rooms = [valid_room(r) for r in data["rooms"]]
    by_id = {r["id"]: r for r in rooms}
    if len(by_id) != len(rooms):
        abort(400, "err.floorplan")
    items = [valid_item(i, by_id) for i in data["items"]]
    if len({i["id"] for i in items}) != len(items):
        abort(400, "err.floorplan")
    # The compass bearing of "up" on the drawing, if it was measured
    north = None if data.get("north") is None else number(data["north"], 0, 360) % 360
    return {"height": number(data.get("height", 250), 150, 600), "north": north, "rooms": rooms, "items": items}


@blueprint.get("/api/floorplan")
def api_floorplan():
    return jsonify(plan_of(read_config()))


SHARED_GAP = 25     # cm: two walls this close and parallel are one wall between two rooms
SHARED_MIN = 30     # cm: the shortest stretch of wall two rooms must share to be neighbours


def area_m2(room):
    corners = outline(room)
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(corners, corners[1:] + corners[:1]))) / 2 / 10000


def absolute_walls(room):
    """Each wall of the room in plan coordinates, as (start, end)."""
    corners = [(room["x"] + x, room["y"] + y) for x, y in outline(room)]
    return list(zip(corners, corners[1:] + corners[:1]))


def shared_stretch(a, b):
    """The stretch, as (axis, position, start, end), that two straight walls running along x or y have in common."""
    for axis in (0, 1):   # 0: the walls run along x (horizontal), 1: along y (vertical)
        other = 1 - axis
        if a[0][other] == a[1][other] and b[0][other] == b[1][other] and abs(a[0][other] - b[0][other]) <= SHARED_GAP:
            lo = max(min(a[0][axis], a[1][axis]), min(b[0][axis], b[1][axis]))
            hi = min(max(a[0][axis], a[1][axis]), max(b[0][axis], b[1][axis]))
            if hi - lo >= SHARED_MIN:
                return axis, a[0][other], lo, hi
    return None


def item_span(item, room):
    """Where a window, door or radiator sits along its wall, in plan coordinates: (axis, position of the wall, start,
    end), or None on a slanted wall."""
    (x0, y0), (x1, y1) = absolute_walls(room)[item["wall"]]
    length = math.hypot(x1 - x0, y1 - y0) or 1
    dx, dy = (x1 - x0) / length, (y1 - y0) / length
    sx, sy = x0 + dx * item["at"], y0 + dy * item["at"]
    ex, ey = sx + dx * item["len"], sy + dy * item["len"]
    if y0 == y1:
        return 0, y0, min(sx, ex), max(sx, ex)
    if x0 == x1:
        return 1, x0, min(sy, ey), max(sy, ey)
    return None


DIRECTIONS = ("N", "NE", "E", "SE", "S", "SW", "W", "NW")


def wall_facing(room, wall, north):
    """Compass bearing out of a wall of the room, or None while north is not known. The corners go clockwise on the
    drawing (y downwards), so the outside of a wall from a to b is (dy, -dx)."""
    if north is None:
        return None
    (ax, ay), (bx, by) = absolute_walls(room)[wall]
    out_x, out_y = by - ay, -(bx - ax)
    return round(north + math.degrees(math.atan2(out_x, -out_y))) % 360


def summary(plan, cfg):
    """The plan in words and metres, for an agent: each room with its size, walls, neighbours (and whether a door joins
    them), windows, doors, radiators and what is placed in it. Plants and plugs count in a room when they are placed
    there, or when their location or room is the room's climate sensor."""
    rooms = plan["rooms"]
    m = lambda cm: round(cm / 100, 2)
    plants = fetch("SELECT id, location FROM plants")
    out, total_area, total_volume = [], 0, 0
    for r in rooms:
        outside = r.get("sensor") == OUTDOOR
        items = [i for i in plan["items"] if i["room"] == r["id"]]
        height = r.get("height") or plan["height"]
        area = area_m2(r)
        if not outside:
            total_area += area
            total_volume += area * height / 100
        placed = {k: [i.get(k) for i in items if i["kind"] == k and i.get(k)] for k in POINT_KINDS}
        for p in plants:
            if r.get("sensor") and p["location"] == r["sensor"] and p["id"] not in placed["plant"] and not any(
                    i["kind"] == "plant" and i.get("plant") == p["id"] for i in plan["items"]):
                placed["plant"].append(p["id"])
        for plug, room in cfg.get("plug_rooms", {}).items():
            if r.get("sensor") and room == r["sensor"] and not any(
                    i["kind"] == "plug" and i.get("plug") == plug for i in plan["items"]):
                placed["plug"].append(plug)
        walls = wall_lengths(r)
        north = plan.get("north")

        def on_wall(kind):
            out = []
            for i in items:
                if i["kind"] != kind:
                    continue
                entry = {"wall": i["wall"] + 1, "width_m": m(i["len"]), "from_wall_start_m": m(i["at"])}
                facing = wall_facing(r, i["wall"], north)
                if facing is not None:
                    entry.update(faces=DIRECTIONS[round(facing / 45) % 8], bearing=facing)
                out.append(entry)
            return out
        out.append({"id": r["id"], "name": r.get("name") or "", "sensor": r.get("sensor") or "", "outside": outside,
                    "area_m2": round(area, 2), "volume_m3": None if outside else round(area * height / 100, 1),
                    "ceiling_m": None if outside else m(height),
                    "box_m": {"x": m(r["x"]), "y": m(r["y"]), "width": m(r["w"]), "length": m(r["h"])},
                    "walls_m": [m(w) for w in walls],
                    "walls_facing": None if north is None else [DIRECTIONS[round(wall_facing(r, k, north) / 45) % 8]
                                                                for k in range(len(walls))],
                    "windows": on_wall("window"), "doors": on_wall("door"),
                    "radiators": on_wall("radiator"), "sensors": placed["sensor"], "plants": placed["plant"],
                    "plugs": placed["plug"], "neighbours": []})
    # Neighbours: rooms with a stretch of wall in common; a door of either room on that stretch joins them
    for i, a in enumerate(rooms):
        for j in range(i + 1, len(rooms)):
            b = rooms[j]
            stretches = [s for wa in absolute_walls(a) for wb in absolute_walls(b) if (s := shared_stretch(wa, wb))]
            if not stretches:
                continue
            door = False
            for room in (a, b):
                for item in plan["items"]:
                    if item["room"] != room["id"] or item["kind"] != "door" or not (span := item_span(item, room)):
                        continue
                    # On the same wall as the stretch, and over it
                    door = door or any(axis == span[0] and abs(at - span[1]) <= SHARED_GAP and span[2] < hi and span[3] > lo
                                       for axis, at, lo, hi in stretches)
            shared = round(sum(hi - lo for _, _, lo, hi in stretches) / 100, 2)
            out[i]["neighbours"].append({"room": b.get("name") or b["id"], "shared_wall_m": shared, "door": door})
            out[j]["neighbours"].append({"room": a.get("name") or a["id"], "shared_wall_m": shared, "door": door})
    north = plan.get("north")
    return {"units": "metres; x grows to the right and y downwards on the drawing; walls are numbered clockwise from 1",
            "orientation": ("not measured: no compass direction is known" if north is None else
                            f"up on the drawing is {north}° (0 = north); 'faces' is the compass direction out of a wall"),
            "ceiling_m": m(plan["height"]), "area_m2": round(total_area, 2), "volume_m3": round(total_volume, 1),
            "rooms": out}


CLIMATE_DAYS = 14
SEASON_MONTHS = {"winter": ("12", "01", "02"), "spring": ("03", "04", "05"), "summer": ("06", "07", "08"),
                 "autumn": ("09", "10", "11")}


@blueprint.get("/api/floorplan/climate")
def api_floorplan_climate():
    """The usual climate of each room and outdoors: the median temperature and humidity of the last two weeks. A median,
    so a shower or an airing does not count as how the room is."""
    since = (datetime.now() - timedelta(days=CLIMATE_DAYS)).isoformat(timespec="seconds")
    values = {}
    for row in fetch("SELECT sensor, temperature, humidity FROM readings WHERE timestamp >= ?", (since,)):
        v = values.setdefault(row["sensor"], {"temperature": [], "humidity": []})
        for key in v:
            if row[key] is not None:
                v[key].append(row[key])
    out = {sensor: {key: round(statistics.median(xs), 1) if xs else None for key, xs in v.items()}
           for sensor, v in values.items()}
    # For a season, outdoors is the mean temperature of its months in the weather history (no humidity is kept there);
    # the rooms keep their recent climate, as a house is heated or aired to a similar one all year
    months = SEASON_MONTHS.get(request.args.get("season", ""))
    if months:
        row = fetch("SELECT AVG(mean_temp) AS t, COUNT(*) AS n FROM daily_weather WHERE substr(date, 6, 2) IN (?, ?, ?)",
                    months)[0]
        if row["n"]:
            out[OUTDOOR] = {"temperature": round(row["t"], 1), "humidity": None, "season": True}
    return jsonify(out)


@blueprint.get("/api/floorplan/summary")
def api_floorplan_summary():
    cfg = read_config()
    return jsonify(summary(plan_of(cfg), cfg))


@blueprint.put("/api/floorplan")
def api_save_floorplan():
    plan = valid_plan(request_json())
    with live.lock:
        cfg = read_config()
        cfg["floorplan"] = plan
        save_config(cfg)
    return jsonify(plan)
