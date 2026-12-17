"""Thermostat level of each room: every row is a change and holds until the next one."""
from flask import Blueprint, abort, jsonify, request

from change_log import log_change
from common import new_id, normalize_date, now, request_json, requested_lang, requested_range, to_number
from config import name_of, read_config
from csv_files import csv_response
from database import connection, delete, fetch, find, insert, newest_rows, update, where
from live import live

# 0.5 = ❄ frost protection (between 0 and 1 on the dial); from 1 to 5 half points are also valid
VALID_LEVELS = {0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5}

blueprint = Blueprint("thermostats", __name__)


def thermostat_level(conn, sensor, date, include=True):
    """Thermostat level of a room in effect at a given moment (None if never logged)."""
    r = conn.execute(f"SELECT level FROM thermostats WHERE sensor = ? AND timestamp {'<=' if include else '<'} ? "
                     "ORDER BY timestamp DESC LIMIT 1", (sensor, date)).fetchone()
    return r and r["level"]


def set_level(conn, sensor, date, level):
    """A single change per room and moment: if there was already one at that time, it is replaced."""
    row = {"id": new_id(), "sensor": sensor, "timestamp": date, "level": level}
    insert(conn, "thermostats", row, replace=True)
    return row


def requested_level(data):
    level = to_number(data.get("level"))
    if level not in VALID_LEVELS:
        abort(400, "err.invalid_level")
    return level


def thermostat_on_open(conn, v):
    """When a window opens, the room's thermostat is set to 0 (unless it already was)."""
    level = thermostat_level(conn, v["sensor"], v["start_at"])
    if level:
        set_level(conn, v["sensor"], v["start_at"], 0)
        log_change(conn, "thermostat", "auto", v["sensor"], {"level": level}, {"level": 0, "timestamp": v["start_at"]})


def thermostat_on_close(conn, v):
    """On closing, it goes back to the level it had before opening. If someone changed the thermostat
    by hand while it was open (it is no longer 0), that change is respected."""
    before = thermostat_level(conn, v["sensor"], v["start_at"], include=False)
    if before and thermostat_level(conn, v["sensor"], v["end_at"]) == 0:
        set_level(conn, v["sensor"], v["end_at"], before)
        log_change(conn, "thermostat", "auto", v["sensor"], {"level": 0}, {"level": before, "timestamp": v["end_at"]})


def current_thermostats():
    with connection() as conn:
        return {r["sensor"]: {"id": r["id"], "level": r["level"], "since": r["timestamp"]}
                for r in newest_rows(conn, "thermostats")}


def filtered_thermostats():
    """Level changes in effect during the range (includes the one already active at the start)."""
    since, until = requested_range()
    condition, params = where(("sensor = ?", request.args.get("sensor")), ("timestamp <= ?", until),
                              ("(until IS NULL OR until >= ?)", since))
    return [{**r, "until": r["until"] or ""} for r in fetch(
        "SELECT * FROM (SELECT id, sensor, timestamp, level, LEAD(timestamp) OVER (PARTITION BY sensor ORDER BY timestamp) "
        f"AS until FROM thermostats){condition} ORDER BY timestamp", params)]


@blueprint.get("/api/thermostats")
def api_thermostats():
    cfg = read_config()
    return jsonify([{**t, "name": name_of(t["sensor"], cfg)} for t in filtered_thermostats()])


@blueprint.get("/api/thermostats.csv")
def api_thermostats_csv():
    cfg = read_config()
    lang = requested_lang()
    changes = [{**t, "room": name_of(t["sensor"], cfg, lang), "since": t["timestamp"]} for t in filtered_thermostats()]
    return csv_response("thermostats", ["room", "level", "since", "until", "sensor", "id"], changes, lang)


@blueprint.post("/api/thermostats")
def api_create_thermostat():
    data = request_json()
    sensor = str(data.get("sensor") or "") or abort(400, "err.missing_room")
    level = requested_level(data)
    date = normalize_date(data.get("timestamp")) or now()
    with live.lock, connection() as conn:
        previous = thermostat_level(conn, sensor, date)
        if previous == level:
            return jsonify(unchanged=True)
        row = set_level(conn, sensor, date, level)
        log_change(conn, "thermostat", "create", sensor, None if previous is None else {"level": previous},
                   {"level": level, "timestamp": date})
    return jsonify(row), 201


@blueprint.put("/api/thermostats/<id_>")
def api_edit_thermostat(id_):
    """Corrects the level and/or date of an already logged thermostat change (the room does not change)."""
    data = request_json()
    level = requested_level(data)
    date = normalize_date(data.get("timestamp")) or abort(400, "err.invalid_date")
    with live.lock, connection() as conn:
        row = find(conn, "thermostats", id_)
        if conn.execute("SELECT 1 FROM thermostats WHERE sensor = ? AND timestamp = ? AND id <> ?",
                       (row["sensor"], date, id_)).fetchone():
            abort(409, "err.duplicate_thermo")
        update(conn, "thermostats", {"id": id_, "level": level, "timestamp": date})
        old, new = {"level": row["level"], "timestamp": row["timestamp"]}, {"level": level, "timestamp": date}
        if old != new:
            log_change(conn, "thermostat", "edit", row["sensor"], old, new)
    return jsonify(id=id_, sensor=row["sensor"], timestamp=date, level=level)


@blueprint.delete("/api/thermostats/<id_>")
def api_delete_thermostat(id_):
    with connection() as conn:
        row = find(conn, "thermostats", id_)
        delete(conn, "thermostats", id_)
        log_change(conn, "thermostat", "delete", row["sensor"], {"level": row["level"], "timestamp": row["timestamp"]})
    return jsonify(ok=True)
