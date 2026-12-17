"""Window openings and their effect on the room."""
import sqlite3
from datetime import datetime, timedelta

from flask import Blueprint, abort, jsonify, request

import telegram_notify
from broker import publish
from change_log import log_change
from common import (
    clean_text, iso, new_id, normalize_date, now, reporting, request_json, requested_lang, requested_range)
from config import name_of, read_config
from csv_files import csv_response
from database import connection, delete, fetch, find, insert, where
from live import live
from recorder import read_instantly
from thermostats import thermostat_on_close, thermostat_on_open

blueprint = Blueprint("windows", __name__)


def window_row(r):
    return {**r, "end_at": r["end_at"] or "", "note": r["note"] or ""}


def get_window(conn, id_):
    return window_row(dict(find(conn, "windows", id_)))


def has_window_sensor(conn, room):
    return conn.execute("SELECT 1 FROM window_sensors WHERE room = ?", (room,)).fetchone() is not None


def open_window_of(conn, room):
    row = conn.execute("SELECT * FROM windows WHERE sensor = ? AND end_at IS NULL", (room,)).fetchone()
    return row and window_row(dict(row))


def other_window_open(conn, sensor, exclude=""):
    return conn.execute("SELECT 1 FROM windows WHERE sensor = ? AND end_at IS NULL AND id != ?",
                       (sensor, exclude)).fetchone() is not None


def save_window(conn, v):
    insert(conn, "windows", {**v, "end_at": v["end_at"] or None}, replace=True)


def publish_open_windows():
    """Retained list of the open windows, so a service that starts later knows the current state."""
    with reporting("Error reading the open windows", sqlite3.Error):   # it must not kill the MQTT thread
        cfg = read_config()
        publish("windows/open", [{"room": name_of(v["sensor"], cfg), "start_at": v["start_at"]}
                                 for v in get_open_windows().values()], retain=True)


def notify_window(event, v):
    """event: "opened" or "closed"."""
    cfg = read_config()
    telegram_notify.notify_window(f"window_{event}", lambda lang: name_of(v["sensor"], cfg, lang),
                                  v["start_at"], v["end_at"])


def log_window(conn, action, old, new):
    fields = ("sensor", "start_at", "end_at", "note")
    log_change(conn, "window", action, (new or old)["sensor"],
               old and {f: old[f] for f in fields}, new and {f: new[f] for f in fields})


def start_window(conn, room, moment):
    """Logs that a window is open from a moment on, and turns the thermostat of the room down."""
    v = {"id": new_id(), "sensor": room, "start_at": moment, "end_at": "", "note": ""}
    save_window(conn, v)
    log_window(conn, "open", None, v)
    thermostat_on_open(conn, v)
    return v


def finish_window(conn, v, moment):
    closed = {**v, "end_at": max(moment, v["start_at"])}
    save_window(conn, closed)
    log_window(conn, "close", v, closed)
    thermostat_on_close(conn, closed)
    return closed


def announce(event, v):
    notify_window(event, v)
    publish_open_windows()


def get_open_windows():
    return {r["sensor"]: window_row(r) for r in fetch("SELECT * FROM windows WHERE end_at IS NULL")}


def apply_changes(win, data):
    if "sensor" in data:
        win["sensor"] = str(data["sensor"] or "")
    if "start_at" in data:
        win["start_at"] = normalize_date(data["start_at"])
    if "end_at" in data:
        win["end_at"] = normalize_date(data["end_at"])
    if "note" in data:
        win["note"] = clean_text(data["note"], 500)
    if not win.get("sensor"):
        abort(400, "err.missing_room")
    if not win.get("start_at"):
        abort(400, "err.missing_opening")
    if win.get("end_at") and win["end_at"] < win["start_at"]:
        abort(400, "err.end_before_start")
    return win


def minutes_after(moment, minutes):
    return iso(datetime.fromisoformat(moment) + timedelta(minutes=minutes))


def reading_before(conn, sensor, start_at):
    """Last reading up to 60 min before a moment or, if there is none, the closest one in time (before or after), up to
    3 h. Returns the reading, or None, and whether it is approximate (the closest one)."""
    query = "SELECT timestamp, temperature, humidity FROM readings WHERE sensor = ? AND temperature IS NOT NULL AND timestamp BETWEEN ? AND ?"
    previous = conn.execute(query + " ORDER BY timestamp DESC LIMIT 1",
                            (sensor, minutes_after(start_at, -60), start_at)).fetchone()
    if previous:
        return previous, False
    start = datetime.fromisoformat(start_at)
    near = conn.execute(query, (sensor, minutes_after(start_at, -180), minutes_after(start_at, 180))).fetchall()
    return min(near, key=lambda r: abs(datetime.fromisoformat(r["timestamp"]) - start), default=None), True


def humidity_drop(conn, v, before, end_at):
    """Down to the actual minimum humidity (not the one at the coldest moment). Only if the sensor reported during the
    opening or up to 15 min after closing: if it was down, the stored data repeats an old value."""
    # The same expression as in the index readings_by_measured
    measured = "sensor = ? AND COALESCE(last_reading, timestamp) >= ? AND COALESCE(last_reading, timestamp) <= ?"
    limit = minutes_after(v["end_at"], 15) if v["end_at"] else now()
    if not conn.execute(f"SELECT 1 FROM readings WHERE {measured} LIMIT 1", (v["sensor"], v["start_at"], limit)).fetchone():
        return None
    lowest = conn.execute(f"SELECT MIN(humidity) AS h FROM readings WHERE {measured} AND humidity IS NOT NULL",
                          (v["sensor"], v["start_at"], end_at)).fetchone()["h"]
    return None if lowest is None else round(before - lowest, 1)


def window_impact(conn, v):
    """How the room changed while the window was open (readings from the same sensor).

    Compares the last reading up to 60 min before opening with the lowest temperature
    (and the humidity at that moment) between the opening and 30 min after closing, because the room
    keeps cooling for a while. If the window is still open, up to now.
    """
    end_at = minutes_after(v["end_at"], 30) if v["end_at"] else now()
    previous, approximate = reading_before(conn, v["sensor"], v["start_at"])
    lowest = conn.execute(
        "SELECT timestamp, temperature, humidity FROM readings WHERE sensor = ? AND timestamp > ? AND timestamp <= ? "
        "AND temperature IS NOT NULL ORDER BY temperature ASC, timestamp ASC LIMIT 1",
        (v["sensor"], v["start_at"], end_at)).fetchone()
    if previous is None or lowest is None:
        return None
    hum_drop = None
    if previous["humidity"] is not None and not approximate:
        hum_drop = humidity_drop(conn, v, previous["humidity"], end_at)
    elapsed = datetime.fromisoformat(lowest["timestamp"]) - datetime.fromisoformat(v["start_at"])
    return {"temp_before": previous["temperature"], "temp_min": lowest["temperature"], "hum_drop": hum_drop,
            "drop": round(previous["temperature"] - lowest["temperature"], 2),
            "hum_before": previous["humidity"], "hum_min": lowest["humidity"],
            "approximate": approximate, "minutes_to_min": round(elapsed.total_seconds() / 60)}


def with_name(v, cfg):
    return {**v, "name": name_of(v["sensor"], cfg)}


def filtered_windows():
    since, until = requested_range()
    condition, params = where(("sensor = ?", request.args.get("sensor")), ("start_at <= ?", until),
                              ("(end_at IS NULL OR end_at >= ?)", since))
    return [window_row(r) for r in fetch(f"SELECT * FROM windows{condition} ORDER BY start_at DESC", params)]


@blueprint.get("/api/windows")
def api_windows():
    cfg = read_config()
    with connection() as conn:
        return jsonify([{**with_name(v, cfg), "impact": window_impact(conn, v)} for v in filtered_windows()])


@blueprint.get("/api/windows.csv")
def api_windows_csv():
    cfg = read_config()
    lang = requested_lang()
    windows = [{**v, "room": name_of(v["sensor"], cfg, lang)} for v in filtered_windows()]
    return csv_response("windows", ["room", "start_at", "end_at", "note", "sensor", "id"], windows, lang)


@blueprint.post("/api/windows")
def api_create_window():
    data = request_json()
    opened_now = "start_at" not in data
    v = apply_changes({"id": new_id(), "note": ""}, {"start_at": now(), "end_at": "", **data})
    with live.lock, connection() as conn:
        if not v["end_at"] and has_window_sensor(conn, v["sensor"]):
            abort(409, "err.window_sensor")
        if not v["end_at"] and other_window_open(conn, v["sensor"]):
            abort(409, "err.already_open")
        save_window(conn, v)
        log_window(conn, "create" if v["end_at"] else "open", None, v)
        if not v["end_at"]:
            thermostat_on_open(conn, v)
    if not v["end_at"]:
        announce("opened", v)
    if opened_now:
        read_instantly(v["start_at"])  # the reading at opening time is the reference (max.)
    return jsonify(with_name(v, read_config())), 201


@blueprint.put("/api/windows/<id_>")
def api_edit_window(id_):
    data = request_json()
    with live.lock, connection() as conn:
        v = get_window(conn, id_)
        was_open, previous = not v["end_at"], dict(v)
        v = apply_changes(v, data)
        if was_open != (not v["end_at"]) and has_window_sensor(conn, v["sensor"]):
            abort(409, "err.window_sensor")   # past openings can be corrected, but only the sensor opens and closes
        if not v["end_at"] and other_window_open(conn, v["sensor"], exclude=id_):
            abort(409, "err.already_open")
        save_window(conn, v)
        if v != previous:
            log_window(conn, "edit", previous, v)
    if was_open and v["end_at"]:
        notify_window("closed", v)
    publish_open_windows()
    return jsonify(with_name(v, read_config()))


@blueprint.post("/api/windows/<id_>/close")
def api_close_window(id_):
    with live.lock, connection() as conn:
        v = get_window(conn, id_)
        closed_now = not v["end_at"]
        if closed_now:
            if has_window_sensor(conn, v["sensor"]):
                abort(409, "err.window_sensor")
            v = finish_window(conn, v, now())
    if closed_now:
        announce("closed", v)
        read_instantly(v["end_at"])
    return jsonify(with_name(v, read_config()))


@blueprint.delete("/api/windows/<id_>")
def api_delete_window(id_):
    with live.lock, connection() as conn:
        v = get_window(conn, id_)
        delete(conn, "windows", id_)
        log_window(conn, "delete", v, None)
    publish_open_windows()
    return jsonify(ok=True)
