"""Plants, their species and the readings of their Mi Flora sensors."""
from copy import deepcopy

from flask import Blueprint, abort, jsonify

from common import (
    clean_text, minutes_ago, new_id, now, request_json, requested_lang, requested_range, requested_set,
    required_name, to_number)
from config import OUTDOOR, read_config
from csv_files import csv_response
from database import PLANT_COLS, connection, delete, fetch, insert, newest_rows, update, where
from live import VALID_READING_MINUTES, live
from species import BUILTIN_SPECIES

PLANT_MEASURES = ("moisture", "light", "conductivity", "temperature")   # battery and rssi don't count as a reading
# Ideal soil ranges used when a plant has no species; generic values for common houseplants
PLANT_REF_DEFAULT = {"moisture": {"min": 15, "max": 60}, "light": {"min": 500, "max": 30000},
                     "conductivity": {"min": 350, "max": 2000}, "temperature": {"min": 10, "max": 32}}
PLANT_REF_LIMITS = {"moisture": (0, 100), "light": (0, 200000), "conductivity": (0, 10000), "temperature": (-20, 60)}
# A species also has ideal ranges for the air around the plant, compared with the room (or outdoor) where it stands
AIR_REF_DEFAULT = {"air_temperature": {"min": 15, "max": 30}, "air_humidity": {"min": 40, "max": 70}}
AIR_REF_LIMITS = {"air_temperature": (-20, 50), "air_humidity": (0, 100)}
SPECIES_REF_DEFAULT = {**PLANT_REF_DEFAULT, **AIR_REF_DEFAULT}
SPECIES_REF_LIMITS = {**PLANT_REF_LIMITS, **AIR_REF_LIMITS}

blueprint = Blueprint("plants", __name__)


def plant_snapshot(limit):
    """Latest values of each plant received since `limit`. Older fields are dropped, so a measurement that stopped
    arriving is not stored again as if it were new. last_reading is the newest real measurement."""
    out = {}
    for p, fields in live.plants().items():
        fresh = {col: (value, received) for col, (value, received) in fields.items() if received >= limit}
        times = [received for col, (_, received) in fresh.items() if col in PLANT_MEASURES]
        if times:
            out[p] = {**{col: value for col, (value, _) in fresh.items()}, "last_reading": max(times)}
    return out


def restore_plants_latest():
    """Recovers the newest plant values after a restart, except those from before the current plant had the sensor."""
    stored = fetch("SELECT l.* FROM plant_latest l LEFT JOIN plants p ON p.sensor = l.sensor "
                   "WHERE l.received >= COALESCE(p.sensor_since, '')")
    with live.lock:
        for r in stored:
            value = r["value"] if r["measure"] in ("moisture", "temperature") else int(r["value"])
            live.plants_latest.setdefault(r["sensor"], {}).setdefault(r["measure"], (value, r["received"]))


def species_row(r):
    """Database row to API shape: the ranges grouped as {measurement: {min, max}}."""
    return {"id": r["id"], "name": r["name"], "scientific_name": r["scientific_name"], "notes": r["notes"],
            "builtin": False, **{m: {"min": r[f"{m}_min"], "max": r[f"{m}_max"]} for m in SPECIES_REF_DEFAULT}}


def read_species():
    """Preloaded species (name and notes as {lang: text}) followed by the ones the user created (plain text)."""
    custom = fetch("SELECT * FROM plant_species ORDER BY name COLLATE NOCASE")
    return [{**s, "builtin": True} for s in BUILTIN_SPECIES] + [species_row(r) for r in custom]


def read_plant_entities():
    return fetch("SELECT * FROM plants ORDER BY name COLLATE NOCASE")


def generic_name(sensor):
    return f"Mi Flora {sensor[-4:]}"


def plant_names_by_sensor():
    """(sensor, timestamp) -> name of the plant it measured then; a reading of no plant gets a generic name."""
    assignments = {}
    for a in fetch("SELECT a.*, p.name FROM plant_assignments a JOIN plants p ON p.id = a.plant"):
        assignments.setdefault(a["sensor"], []).append((a["since"], a["until"], a["name"]))

    def name(sensor, timestamp):
        for since, until, plant in assignments.get(sensor, ()):
            if since <= timestamp and (until is None or timestamp < until):
                return plant
        return generic_name(sensor)
    return name


def known_plant_sensors():
    """Every Mi Flora heard now or stored in the history."""
    stored = {r["sensor"] for r in fetch("SELECT DISTINCT sensor FROM plant_readings")}
    return sorted(stored | set(plant_snapshot("")))


def newest_values(since):
    """Values of every sensor heard now and of the assigned ones (since: sensor -> date from which its values belong to
    its plant), with the time at which each one arrived in 'times'. After a restart, an assigned sensor shows its last
    stored row until a new advertisement arrives."""
    live_values = plant_snapshot(minutes_ago(VALID_READING_MINUTES))
    latest = live.plants()
    with connection() as conn:
        for r in newest_rows(conn, "plant_readings", set(since) - set(live_values)):
            if r["timestamp"] >= since[r["sensor"]]:   # otherwise, measured before this plant had the sensor
                live_values[r["sensor"]] = {c: r[c] for c in PLANT_COLS[2:]}
        # Each advertisement carries a single value and the reception is patchy, so a row (or the live snapshot)
        # often lacks some measures. Those show the newest stored value of that measure instead of being empty.
        for sensor, values in live_values.items():
            start = since.get(sensor, "")
            values["times"] = times = {}
            for m in PLANT_MEASURES:
                value, received = latest.get(sensor, {}).get(m, (None, None))
                if received is None or received < start:
                    # Stored before plant_latest existed: the row only tells the latest moment the value can be from
                    value, received = conn.execute(
                        f"SELECT {m}, MIN(timestamp, COALESCE(last_reading, timestamp)) FROM plant_readings WHERE sensor = ? "
                        f"AND {m} IS NOT NULL AND timestamp >= ? ORDER BY timestamp DESC LIMIT 1", (sensor, start)).fetchone() or (None, None)
                if received is not None:
                    values[m], times[m] = value, received
    return live_values


def current_plants(entities, species, air):
    """One entry per plant, with the newest values of its sensor, the air of its location (air: location ->
    {temperature, humidity, last_reading}) and the ideal ranges of its species, followed by the sensors heard now
    that are not assigned to any plant."""
    since = {p["sensor"]: p["sensor_since"] for p in entities if p["sensor"]}
    values = newest_values(since)
    species = {s["id"]: s for s in species}
    defaults = deepcopy(SPECIES_REF_DEFAULT)
    out = []
    for p in entities:
        sp = species.get(p["species"])
        out.append({**values.get(p["sensor"], {}), **p, "species": sp["id"] if sp else "",
                    "ref": {k: sp[k] for k in SPECIES_REF_DEFAULT} if sp else defaults,
                    "air": air.get(p["location"]) if p["location"] else None})
    for sensor in sorted(values.keys() - since.keys()):
        out.append({**values[sensor], "id": "", "name": generic_name(sensor), "species": "", "sensor": sensor,
                    "location": "", "ref": defaults, "air": None})
    return out


def requested_plants(own_only=False):
    return read_plants(*requested_range(), requested_set("plants"), own_only)


def read_plants(since, until, plants, own_only=False):
    """Stored plant readings. 'plant' is the id of the plant that had the sensor then, or the sensor itself if none
    had it; 'plants' filters by it. own_only leaves out the readings of no plant from before the sensor was assigned."""
    condition, params = where(("timestamp >= ?", since), ("timestamp <= ?", until),
                              ("COALESCE(a.plant, r.sensor) IN ({})", plants))
    if own_only:
        condition += (" AND " if condition else " WHERE ") + (
            "(a.plant IS NOT NULL OR NOT EXISTS (SELECT 1 FROM plant_assignments later "
            "WHERE later.sensor = r.sensor AND r.timestamp < later.since))")
    return fetch(f"SELECT {', '.join('r.' + c for c in PLANT_COLS)}, COALESCE(a.plant, r.sensor) AS plant FROM plant_readings r "
                 "LEFT JOIN plant_assignments a ON a.sensor = r.sensor AND r.timestamp >= a.since "
                 f"AND (a.until IS NULL OR r.timestamp < a.until){condition} ORDER BY r.timestamp, r.sensor", params)


def plant_ranges(conf):
    """Validated ideal ranges of a species, one {min, max} per measurement. An empty bound goes back to its
    default value."""
    ranges = {}
    for key, (low, high) in SPECIES_REF_LIMITS.items():
        ref = conf.get(key) or SPECIES_REF_DEFAULT[key]
        if not isinstance(ref, dict):
            abort(400, "err.plant_ref")
        mn = to_number(ref.get("min"))
        mx = to_number(ref.get("max"))
        mn = SPECIES_REF_DEFAULT[key]["min"] if mn is None else mn
        mx = SPECIES_REF_DEFAULT[key]["max"] if mx is None else mx
        if not low <= mn < mx <= high:
            abort(400, "err.plant_ref")
        ranges[key] = {"min": mn, "max": mx}
    return ranges


def species_data(data):
    """Validated species from the request, flattened to the columns of plant_species."""
    row = {"name": required_name(data.get("name"), 60), "scientific_name": clean_text(data.get("scientific_name"), 80),
           "notes": clean_text(data.get("notes"), 4000)}
    for m, r in plant_ranges(data).items():
        row[f"{m}_min"], row[f"{m}_max"] = r["min"], r["max"]
    return row


def plant_entity_data(data, id_):
    """Validated plant from the request. A sensor can only belong to one plant; the location is a known room
    (Zigbee, manual or named) or outdoor."""
    cfg = read_config()
    rooms = set(live.readings()) | set(cfg["rooms"]) | set(cfg["manual_sensors"])
    name = required_name(data.get("name"), 60)
    plants = {p["id"]: p for p in read_plant_entities()}
    species = str(data.get("species") or "")
    if species and species not in {s["id"] for s in read_species()}:
        abort(400, "err.not_found")
    sensor = str(data.get("sensor") or "").strip().upper()[:32]
    if sensor and any(p["sensor"] == sensor and p["id"] != id_ for p in plants.values()):
        abort(400, "err.sensor_taken")
    location = str(data.get("location") or "")
    if location and location != OUTDOOR and location not in rooms:
        abort(400, "err.not_found")
    previous = plants.get(id_)
    if previous and previous["sensor"] == sensor:
        sensor_since = previous["sensor_since"]
    else:
        sensor_since = now() if sensor else ""
    return {"id": id_, "name": name, "species": species, "sensor": sensor, "location": location,
            "sensor_since": sensor_since}


def save_assignment(conn, row):
    """Records which plant has the sensor from now on. The plant keeps the readings of the sensor it had before."""
    conn.execute("UPDATE plant_assignments SET until = ? WHERE plant = ? AND until IS NULL AND sensor != ?",
                 (now(), row["id"], row["sensor"]))
    if row["sensor"]:
        conn.execute("INSERT INTO plant_assignments (sensor, since, plant) VALUES (:sensor, :sensor_since, :id) "
                     "ON CONFLICT (sensor, since) DO UPDATE SET plant = excluded.plant, until = NULL", row)


def forget_previous_values(row):
    """Drops the values a sensor sent before it was assigned to this plant, so they are not shown as its own."""
    with live.lock:
        fields = live.plants_latest.get(row["sensor"], {})
        for col in [c for c, (_, received) in fields.items() if received < row["sensor_since"]]:
            del fields[col]


@blueprint.get("/api/plant_readings")
def api_plant_readings():
    columns = PLANT_COLS + ["plant"]
    return jsonify(columns=columns, rows=[[f[c] for c in columns] for f in requested_plants(own_only=True)])


@blueprint.get("/api/plant_readings.csv")
def api_plant_readings_csv():
    name = plant_names_by_sensor()
    readings = [{**f, "plant": name(f["sensor"], f["timestamp"])} for f in requested_plants()]
    return csv_response("plants", ["timestamp", "plant"] + PLANT_COLS[1:], readings, requested_lang())


@blueprint.post("/api/species")
def api_create_species():
    row = {**species_data(request_json()), "id": new_id("sp_")}
    with connection() as conn:
        insert(conn, "plant_species", row)
    live.mark_changed()
    return jsonify(species_row(row)), 201


@blueprint.put("/api/species/<id_>")
def api_edit_species(id_):
    row = {**species_data(request_json()), "id": id_}
    with connection() as conn:
        update(conn, "plant_species", row)   # not a preloaded species: those are duplicated, not edited
    live.mark_changed()
    return jsonify(species_row(row))


@blueprint.delete("/api/species/<id_>")
def api_delete_species(id_):
    with connection() as conn:
        delete(conn, "plant_species", id_)
        conn.execute("UPDATE plants SET species = '' WHERE species = ?", (id_,))   # they fall back to the defaults
    live.mark_changed()
    return jsonify(ok=True)


@blueprint.post("/api/plants")
def api_create_plant():
    row = plant_entity_data(request_json(), new_id("plant_"))
    with connection() as conn:
        insert(conn, "plants", row)
        save_assignment(conn, row)
    forget_previous_values(row)
    live.mark_changed()
    return jsonify(row), 201


@blueprint.put("/api/plants/<id_>")
def api_edit_plant(id_):
    row = plant_entity_data(request_json(), id_)
    with connection() as conn:
        update(conn, "plants", row)
        save_assignment(conn, row)
    forget_previous_values(row)
    live.mark_changed()
    return jsonify(row)


@blueprint.delete("/api/plants/<id_>")
def api_delete_plant(id_):
    """Deletes the plant; the readings of its sensor are kept."""
    with connection() as conn:
        delete(conn, "plants", id_)
        conn.execute("DELETE FROM plant_assignments WHERE plant = ?", (id_,))
    live.mark_changed()
    return jsonify(ok=True)
