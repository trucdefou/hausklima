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

from flask import Blueprint, abort, jsonify

from common import clean_text, request_json, to_number
from config import read_config, save_config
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
    return {"height": number(data.get("height", 250), 150, 600), "rooms": rooms, "items": items}


@blueprint.get("/api/floorplan")
def api_floorplan():
    return jsonify(plan_of(read_config()))


@blueprint.put("/api/floorplan")
def api_save_floorplan():
    plan = valid_plan(request_json())
    with live.lock:
        cfg = read_config()
        cfg["floorplan"] = plan
        save_config(cfg)
    return jsonify(plan)
