"""Current state of the house, temperatures and outages."""
from flask import Blueprint, abort, jsonify, request

from common import now, requested_lang, requested_range, requested_set, to_number
from config import OUTDOOR, name_of, read_config
from csv_files import csv_response
from database import TEMP_COLS, connection, fetch, newest_rows, where
from electricity import plug_names, plug_states, read_tariffs
from live import live
from plants import current_plants, known_plant_sensors, read_plant_entities, read_species
from recorder import save_readings
from thermostats import current_thermostats
from window_sensors import window_sensor_names, window_sensors
from windows import get_open_windows

blueprint = Blueprint("rooms", __name__)


def read_temperatures(since, until, sensors):
    condition, params = where(("timestamp >= ?", since), ("timestamp <= ?", until), ("sensor IN ({})", sensors))
    return fetch(f"SELECT {', '.join(TEMP_COLS)} FROM readings{condition} ORDER BY timestamp, sensor", params)


def requested_temperatures():
    return read_temperatures(*requested_range(), requested_set("sensors"))


def latest_manual(sensors):
    with connection() as conn:
        return {r["sensor"]: {"temperature": r["temperature"], "humidity": r["humidity"], "last_reading": r["timestamp"]}
                for r in newest_rows(conn, "readings", sensors)}


@blueprint.get("/api/state")
def api_status():
    cfg = read_config()
    species = read_species()
    manual_sensors = set(cfg["manual_sensors"])
    reading = {**live.readings(), **latest_manual(manual_sensors)}
    open_windows = get_open_windows()
    thermos = current_thermostats()
    outages = {r["sensor"]: r for r in fetch("SELECT * FROM sensor_outages WHERE until IS NULL")}
    states = live.connections()
    ids = set(reading) | set(cfg["rooms"]) | manual_sensors
    contacts = window_sensors()
    with_contact = {c["room"] for c in contacts}
    sensors = [{"id": s, "name": name_of(s, cfg), "configured_name": cfg["rooms"].get(s, ""),
                 "manual": s in manual_sensors, **reading.get(s, {}), "open_window": open_windows.get(s),
                 "window_sensor": s in with_contact,
                 "thermostat": thermos.get(s), "connection": "offline" if s in outages else states.get(s),
                 "outage": outages.get(s)} for s in ids]
    sensors.sort(key=lambda s: s["name"].lower())
    a = live.weather()
    # Air around the plants: the latest reading of each room, and the outdoor weather
    air = {s: {k: v.get(k) for k in ("temperature", "humidity", "last_reading")} for s, v in reading.items()}
    if a.get("temperature") is not None:
        air[OUTDOOR] = {"temperature": a["temperature"], "humidity": a.get("humidity"), "last_reading": a.get("time")}
    return jsonify(sensors=sensors, outdoor=a, place=cfg["place"],
                   interval_minutes=cfg["interval_minutes"], live_seconds=cfg["live_seconds"],
                   humidity_ref=cfg["humidity_ref"], temp_ref=cfg["temp_ref"],
                   move_in_date=cfg["move_in_date"], has_tariff=bool(read_tariffs()),
                   include_monthly_fee=cfg["include_monthly_fee"], plants=current_plants(read_plant_entities(), species, air),
                   plant_species=species, plant_sensors=known_plant_sensors(), plugs=plug_states(),
                   window_sensors=contacts, now=now())


@blueprint.post("/api/save_now")
def api_save_now():
    """Stores the current readings right now (outside the automatic interval)."""
    n = save_readings()
    if not n:
        abort(409, "err.nothing_to_save")
    return jsonify(saved=n, timestamp=now())


@blueprint.get("/api/live")
def api_live():
    """Lightweight query: the browser requests /api/state only when this version changes."""
    return jsonify(version=live.version)


@blueprint.get("/api/outages")
def api_outages():
    """Log of sensor connection outages, most recent first."""
    cfg = read_config()
    limit = to_number(request.args.get("limit"), int) or 200
    outages = fetch("SELECT * FROM sensor_outages ORDER BY since DESC LIMIT ?", (min(max(limit, 1), 1000),))
    names = {**plug_names(), **window_sensor_names(cfg)}
    return jsonify([{**r, "name": names.get(r["sensor"]) or name_of(r["sensor"], cfg)} for r in outages])


@blueprint.get("/api/temperatures")
def api_temperatures():
    return jsonify(columns=TEMP_COLS, rows=[[f[c] for c in TEMP_COLS] for f in requested_temperatures()])


@blueprint.get("/api/temperatures.csv")
def api_temperatures_csv():
    cfg = read_config()
    lang = requested_lang()
    readings = [{**f, "room": name_of(f["sensor"], cfg, lang)} for f in requested_temperatures()]
    return csv_response("temperatures", ["timestamp", "room"] + TEMP_COLS[1:], readings, lang)
