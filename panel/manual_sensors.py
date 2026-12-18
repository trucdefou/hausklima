"""Sensors whose records are entered by hand, and conversion between them and the Zigbee ones."""
from flask import Blueprint, abort, jsonify, request

from common import new_id, normalize_date, request_json, required_name, to_number
from config import OUTDOOR, read_config, save_config
from database import connection, insert
from live import live

blueprint = Blueprint("manual_sensors", __name__)


def require_manual(sensor, cfg):
    if sensor not in cfg["manual_sensors"]:
        abort(400, "err.not_manual")


@blueprint.post("/api/manual_sensors")
def api_create_manual():
    name = required_name(request_json().get("name"), 40)
    with live.lock:
        cfg = read_config()
        id_ = new_id("manual_")
        cfg["manual_sensors"].append(id_)
        cfg["rooms"][id_] = name
        save_config(cfg)
    return jsonify(id=id_, name=name), 201


@blueprint.delete("/api/manual_sensors/<id_>")
def api_delete_manual(id_):
    """Deletes the manual sensor together with its records and window openings."""
    with live.lock:
        cfg = read_config()
        require_manual(id_, cfg)
        with connection() as conn:
            n = conn.execute("DELETE FROM readings WHERE sensor = ?", (id_,)).rowcount
            conn.execute("DELETE FROM windows WHERE sensor = ?", (id_,))
            conn.execute("DELETE FROM thermostats WHERE sensor = ?", (id_,))
            conn.execute("UPDATE window_sensors SET room = '' WHERE room = ?", (id_,))
        cfg["manual_sensors"].remove(id_)
        cfg["rooms"].pop(id_, None)
        save_config(cfg)
    return jsonify(ok=True, records_deleted=n)


def move_history(conn, source, target):
    """Moves readings, windows and thermostats from one sensor to another. If the target already has a record at the
    same moment, the target's record is kept. What names the sensor as its room moves too: the heating meters and the
    location of the plants."""
    for table in ("readings", "thermostats"):
        conn.execute(f"UPDATE OR IGNORE {table} SET sensor = ? WHERE sensor = ?", (target, source))
        conn.execute(f"DELETE FROM {table} WHERE sensor = ?", (source,))
    conn.execute("UPDATE windows SET sensor = ? WHERE sensor = ?", (target, source))
    conn.execute("UPDATE window_sensors SET room = ? WHERE room = ?", (target, source))
    conn.execute("UPDATE meters SET sensor = ? WHERE sensor = ?", (target, source))
    conn.execute("UPDATE plants SET location = ? WHERE location = ?", (target, source))


def move_links(cfg, source, target):
    """In the settings, what names the sensor as its room: the room of each plug, and the rooms and climate sensors of
    the floor plan."""
    cfg["plug_rooms"] = {plug: target if room == source else room for plug, room in cfg["plug_rooms"].items()}
    plan = cfg.get("floorplan") or {}
    for entry in plan.get("rooms", []) + plan.get("items", []):
        if entry.get("sensor") == source:
            entry["sensor"] = target


@blueprint.post("/api/manual_sensors/<id_>/automatic")
def api_manual_to_automatic(id_):
    """Links a manual sensor to a Zigbee sensor: history and name move to the Zigbee sensor."""
    target = str(request_json().get("target") or "")
    known = live.addresses() | set(live.readings())
    with live.lock:
        cfg = read_config()
        require_manual(id_, cfg)
        if (not target or target == OUTDOOR or target in cfg["manual_sensors"]
                or target not in known | set(cfg["rooms"])):
            abort(400, "err.invalid_target")
        with connection() as conn:
            move_history(conn, id_, target)
        cfg["rooms"][target] = cfg["rooms"].pop(id_, "Manual")
        cfg["manual_sensors"].remove(id_)
        move_links(cfg, id_, target)
        save_config(cfg)
    return jsonify(ok=True, id=target)


@blueprint.post("/api/manual_sensors/convert/<id_>")
def api_automatic_to_manual(id_):
    """Converts a Zigbee sensor to manual: history and name move to a new manual sensor."""
    with live.lock:
        cfg = read_config()
        if id_ == OUTDOOR or id_ in cfg["manual_sensors"]:
            abort(400, "err.not_automatic")
        new = new_id("manual_")
        with connection() as conn:
            move_history(conn, id_, new)
        cfg["rooms"][new] = cfg["rooms"].pop(id_, f"Sensor {id_[-4:]}")
        cfg["manual_sensors"].append(new)
        move_links(cfg, id_, new)
        save_config(cfg)
    return jsonify(ok=True, id=new)


@blueprint.post("/api/manual_readings")
def api_create_manual_reading():
    data = request_json()
    sensor = str(data.get("sensor") or "")
    require_manual(sensor, read_config())
    date = normalize_date(data.get("timestamp")) or abort(400, "err.invalid_date")
    temperature = to_number(data.get("temperature"))
    humidity = to_number(data.get("humidity"))
    if temperature is None or not -50 <= temperature <= 80:
        abort(400, "err.temp_invalid")
    if humidity is not None and not 0 <= humidity <= 100:
        abort(400, "err.invalid_humidity")
    row = {"timestamp": date, "sensor": sensor, "temperature": temperature, "humidity": humidity}
    with connection() as conn:
        insert(conn, "readings", {**row, "last_reading": date}, replace=True)
    return jsonify(row), 201


@blueprint.delete("/api/manual_readings")
def api_delete_manual_reading():
    sensor = request.args.get("sensor", "")
    require_manual(sensor, read_config())
    date = normalize_date(request.args.get("timestamp", ""))
    with connection() as conn:
        n = conn.execute("DELETE FROM readings WHERE sensor = ? AND timestamp = ?", (sensor, date)).rowcount
    if not n:
        abort(404, "err.not_found")
    return jsonify(ok=True)
