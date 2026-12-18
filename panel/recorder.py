"""What runs on a schedule: stores the readings every N minutes and checks the alerts. Also stores what arrives late."""
import math
import sqlite3
import time
from datetime import datetime, timedelta

import backups
import telegram_notify
from common import iso, minutes_ago, now, reporting
from config import OUTDOOR, name_of, read_config
from database import PLANT_COLS, PLUG_COLS, TEMP_COLS, connection, insert_sql
from live import VALID_READING_MINUTES, live
from plants import plant_snapshot, read_plant_entities
from weather import WEATHER_INTERVAL

PLUG_VALID_MINUTES = 30   # they are mains powered and report often, so silence means trouble sooner than in a battery sensor
LATE_READING_MINUTES = 5   # a message older than this was waiting for the connection with the house
PLANT_SILENCE_MINUTES = 24 * 60   # Mi Flora reception is patchy: gaps of several hours are normal


def is_late(received):
    return received < minutes_ago(LATE_READING_MINUTES)


def store_late(table, key, name, row):
    """Stores a reading that arrives long after it was measured, with its real time: the broker of the house keeps the
    messages while it can't reach the server. One per saving interval, like the rest. Returns whether it was late."""
    seen = row["last_reading"]
    if not is_late(seen):
        return False
    with live.lock:
        id_ = live.ieee_by_name.get(name)
        if not live.ieee_by_name:
            live.pending_late.append((table, key, name, row))   # just started: the list of devices is still to arrive
    if id_ is None:
        return True
    start = minutes_ago(int(read_config()["interval_minutes"]), datetime.fromisoformat(seen))
    row = {**row, "timestamp": seen, key: id_}
    with reporting("Late reading not stored", sqlite3.Error), connection() as conn:
        # Meanwhile the previous value kept being stored as if it were still valid
        conn.execute(f"DELETE FROM {table} WHERE {key} = ? AND timestamp >= ? AND last_reading < ?", (id_, seen, seen))
        if not conn.execute(f"SELECT 1 FROM {table} WHERE {key} = ? AND last_reading > ? AND last_reading <= ?",
                            (id_, start, seen)).fetchone():
            conn.execute(insert_sql(table, row) + " ON CONFLICT DO NOTHING", row)
    return True


def store_late_plant(plant, values, received):
    """Like store_late(), but each advertisement carries a single value: those of the same saving interval share the row."""
    interval = int(read_config()["interval_minutes"]) * 60
    slot = datetime.fromtimestamp(math.ceil(datetime.fromisoformat(received).timestamp() / interval) * interval)
    if slot > datetime.now():
        return   # the next save includes it
    row = {"timestamp": iso(slot), "sensor": plant, **values, "last_reading": received}
    with reporting("Late plant reading not stored", sqlite3.Error), connection() as conn:
        conn.execute(insert_sql("plant_readings", row) + " ON CONFLICT (timestamp, sensor) DO UPDATE SET "
                     + ", ".join(f"{c} = excluded.{c}" for c in [*values, "last_reading"]), row)


def room_rows(date):
    """One row per room that is reporting, and the outdoor one. A sensor without recent data is left as a gap, not as a
    flat line with its last value."""
    rows = [{"sensor": s, **v} for s, v in sorted(live.recent_readings(minutes_ago(VALID_READING_MINUTES, date)).items())]
    weather = live.weather()
    if weather.get("temperature") is not None and \
            datetime.fromisoformat(weather["time"]) > date - timedelta(seconds=3 * WEATHER_INTERVAL):
        rows.append({"sensor": OUTDOOR, "temperature": weather["temperature"], "humidity": weather["humidity"],
                     "last_reading": weather["time"]})
    return rows


def plug_rows(date):
    """One row per plug that is reporting, with the mean and the peak power since the previous call."""
    limit, states = minutes_ago(PLUG_VALID_MINUTES, date), live.connections()
    with live.lock:
        samples = {live.ieee_by_name.get(n, n): v for n, v in live.plug_samples.items()}
        live.plug_samples.clear()
        plugs = live.plugs()
    rows = []
    for plug, v in sorted(plugs.items()):
        if v["last_reading"] >= limit and states.get(plug) != "offline":
            watts = samples.get(plug) or [v["power"]]
            rows.append({**v, "plug": plug, "power": round(sum(watts) / len(watts), 2), "power_max": max(watts)})
    return rows


def save_readings(date=None):
    date = date or datetime.now()
    timestamp = iso(date)
    rooms, plugs = room_rows(date), plug_rows(date)
    plants = [{"sensor": p, **v} for p, v in sorted(plant_snapshot(minutes_ago(VALID_READING_MINUTES, date)).items())]
    if not rooms and not plants and not plugs:
        print("No readings yet, nothing to store", flush=True)
        return 0
    with connection() as conn:
        for table, columns, rows in (("readings", TEMP_COLS, rooms), ("plant_readings", PLANT_COLS, plants),
                                     ("power_readings", PLUG_COLS, plugs)):
            conn.executemany(insert_sql(table, columns, replace=True),
                             [{**{c: row.get(c) for c in columns}, "timestamp": timestamp} for row in rows])
        conn.executemany("INSERT OR REPLACE INTO plant_latest (sensor, measure, value, received) VALUES (?, ?, ?, ?)",
                         [(p, col, value, received) for p, fields in live.plants().items()
                          for col, (value, received) in fields.items()])
    print(f"{len(rooms)} readings, {len(plants)} plant readings and {len(plugs)} plug readings stored", flush=True)
    return len(rooms) + len(plants) + len(plugs)


def read_instantly(iso_date):
    """Stores a reading of every sensor at the exact time a window was opened/closed."""
    with reporting("Error storing the window reading"):   # the window has already been logged
        save_readings(datetime.fromisoformat(iso_date))


def save_loop():
    while True:
        interval = int(read_config()["interval_minutes"]) * 60
        wait = interval - time.time() % interval  # aligns to 18:00, 18:05, ...
        if live.interval_changed.wait(wait):
            live.interval_changed.clear()
            continue
        with reporting("Error storing"):
            save_readings()


def last_stored(conn, table, sensor):
    """Time of the last real reading in the database: the rows repeat the last value, so timestamp is not valid."""
    row = conn.execute(f"SELECT last_reading FROM {table} WHERE sensor = ? AND last_reading IS NOT NULL "
                       "ORDER BY timestamp DESC LIMIT 1", (sensor,)).fetchone()
    return row["last_reading"] if row else ""


def check_sensor_alerts(alerts, cfg, started, downtime):
    """Notifies the disconnected or silent sensors. started: when the dashboard started; downtime: seconds it had
    been stopped before."""
    rooms = live.addresses() - set(cfg["manual_sensors"])
    plants = {p["sensor"]: p["name"] for p in read_plant_entities() if p["sensor"]}
    sensors = {}
    with connection() as conn:
        offline = dict(conn.execute("SELECT sensor, since FROM sensor_outages WHERE until IS NULL").fetchall())
        online = dict(conn.execute("SELECT sensor, MAX(until) FROM sensor_outages GROUP BY sensor").fetchall())
        for ids, heard, table, minutes, event in (
                (rooms, live.readings(), "readings", VALID_READING_MINUTES, "sensor_no_data"),
                (plants, plant_snapshot(""), "plant_readings", PLANT_SILENCE_MINUTES, "plant_no_data")):
            for s in sorted(ids):
                last = max(heard.get(s, {}).get("last_reading", ""), last_stored(conn, table, s))
                if last:   # never heard from: nothing to miss
                    sensors[s] = {"last_reading": last, "online_since": online.get(s), "offline_since": offline.get(s),
                                  "limit": minutes * 60, "no_data_event": event,
                                  "downtime": downtime if last < started else 0}
    telegram_notify.notify_sensors(alerts, sensors, lambda s, lang: plants.get(s) or name_of(s, cfg, lang))


def check_climate_alerts(alerts, cfg):
    telegram_notify.notify_climate(alerts, live.recent_readings(minutes_ago(VALID_READING_MINUTES)),
                                   {"humidity": cfg["humidity_ref"], "temperature": cfg["temp_ref"]},
                                   lambda sensor, lang: name_of(sensor, cfg, lang))


def alert_loop():
    """Checks every minute whether a room left the recommended ranges (Settings -> Rooms and climate) or a sensor is failing."""
    climate_alerts, sensor_alerts = telegram_notify.ClimateAlerts(), telegram_notify.SensorAlerts()
    started = now()
    with connection() as conn:
        previous = conn.execute("SELECT MAX(timestamp) AS t FROM readings").fetchone()["t"] or started
    downtime = max(0, (datetime.fromisoformat(started) - datetime.fromisoformat(previous)).total_seconds())
    while True:
        time.sleep(60)
        with reporting("Error checking the climate alerts"):
            check_climate_alerts(climate_alerts, read_config())
        with reporting("Error checking the sensor alerts"):
            check_sensor_alerts(sensor_alerts, read_config(), started, downtime)
        with reporting("Error checking the backups"):
            backups.check_alert(telegram_notify.notify_backup)
