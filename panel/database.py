"""The database data/climate.db (SQLite): its tables and the operations that every part uses."""
import os
import sqlite3
from contextlib import contextmanager

from flask import abort

from common import DATA_DIR

DB_PATH = os.path.join(DATA_DIR, "climate.db")
SCHEMA = """
CREATE TABLE IF NOT EXISTS readings (
    timestamp     TEXT NOT NULL,
    sensor         TEXT NOT NULL,
    temperature    REAL,
    humidity        REAL,
    battery        INTEGER,
    linkquality    INTEGER,
    last_reading TEXT,
    PRIMARY KEY (timestamp, sensor)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS readings_by_sensor ON readings (sensor, timestamp);
-- By the time of the measurement; the queries must use the same expression
CREATE INDEX IF NOT EXISTS readings_by_measured ON readings (sensor, COALESCE(last_reading, timestamp));

CREATE TABLE IF NOT EXISTS windows (
    id     TEXT PRIMARY KEY,
    sensor TEXT NOT NULL,
    start_at TEXT NOT NULL,
    end_at    TEXT,               -- NULL while the window is still open
    note   TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS windows_by_start ON windows (start_at);

-- Contact sensors of the windows and the last thing each one sent. The room with one is opened and closed by it
CREATE TABLE IF NOT EXISTS window_sensors (
    id           TEXT PRIMARY KEY,            -- IEEE address
    room         TEXT NOT NULL DEFAULT '',    -- '' while it is not linked to any
    is_open      INTEGER,                     -- NULL until it sends something
    changed_at   TEXT,
    last_reading TEXT,
    battery      INTEGER,
    linkquality  INTEGER
);

-- Thermostat level of each room: every row is a change and holds until the next one
CREATE TABLE IF NOT EXISTS thermostats (
    id         TEXT PRIMARY KEY,
    sensor     TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    level      REAL NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS thermostats_by_sensor ON thermostats (sensor, timestamp);
-- Who changed the thermostats and windows, and when. Rows are never edited and outlive the record they talk about.
-- Not available to the MCP server (internal_api.py).
CREATE TABLE IF NOT EXISTS change_log (
    id         INTEGER PRIMARY KEY,
    timestamp  TEXT NOT NULL,             -- when the change was made, not the date given to the record
    username   TEXT NOT NULL DEFAULT '',
    entity     TEXT NOT NULL,             -- 'thermostat' or 'window'
    action     TEXT NOT NULL,             -- 'create', 'edit', 'delete', 'open', 'close' or 'auto' (by opening or closing a window)
    sensor     TEXT NOT NULL,
    old_value  TEXT NOT NULL DEFAULT '{}',   -- fields before and after, as JSON
    new_value  TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS change_log_by_time ON change_log (timestamp);

-- Heating meters (e.g. the Heizkostenverteiler of each radiator or the gas meter)
CREATE TABLE IF NOT EXISTS meters (
    id     TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sensor TEXT NOT NULL DEFAULT '',          -- associated room (optional)
    unit TEXT NOT NULL DEFAULT ''
);
-- Counter readings; 'reset' = the counter went back to 0 before this reading (period change)
CREATE TABLE IF NOT EXISTS meter_readings (
    id         TEXT PRIMARY KEY,
    meter    TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    value      REAL NOT NULL,
    reset   INTEGER NOT NULL DEFAULT 0,
    note       TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS meter_readings_by_date ON meter_readings (meter, timestamp);

-- Billing periods (Abrechnungszeiträume), shared by the whole house. Dates YYYY-MM-DD, 'end_at' inclusive.
-- At the start of each period the counters go back to 0.
CREATE TABLE IF NOT EXISTS periods (
    id     TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    start_at TEXT NOT NULL,
    end_at    TEXT NOT NULL
);
-- Final value of each meter in each period (the Vorjahres-/Stichtagswert shown by the device)
CREATE TABLE IF NOT EXISTS period_closings (
    meter TEXT NOT NULL,
    period TEXT NOT NULL,
    value   REAL NOT NULL,
    PRIMARY KEY (meter, period)
);

-- Annual heating bill data, per period. Building figures only apply to an apartment.
CREATE TABLE IF NOT EXISTS period_bills (
    period           TEXT PRIMARY KEY,
    kwh_home      REAL,
    units_home REAL,
    kwh_building      REAL,
    units_building REAL,
    price_kwh        REAL,            -- energy price that year, per kWh
    paid            REAL             -- total amount paid at period close, in €
);

-- Sensor connection outages (Zigbee2MQTT availability).
-- 'since' is when it was detected (delayed by the availability timeout); 'last_reading' is the last real datum.
CREATE TABLE IF NOT EXISTS sensor_outages (
    id             TEXT PRIMARY KEY,
    sensor         TEXT NOT NULL,
    since          TEXT NOT NULL,
    until          TEXT,           -- NULL while the sensor remains disconnected
    last_reading TEXT,
    linkquality    INTEGER
);
CREATE INDEX IF NOT EXISTS outages_by_since ON sensor_outages (since);

-- Plant sensors (Mi Flora over Bluetooth): soil moisture (%), light (lux), conductivity (uS/cm), soil temperature
CREATE TABLE IF NOT EXISTS plant_readings (
    timestamp     TEXT NOT NULL,
    sensor        TEXT NOT NULL,
    moisture      REAL,
    light         INTEGER,
    conductivity  INTEGER,
    temperature   REAL,
    battery       INTEGER,
    rssi          INTEGER,
    last_reading  TEXT,
    PRIMARY KEY (timestamp, sensor)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS plant_readings_by_sensor ON plant_readings (sensor, timestamp);

-- Newest value of each measurement of a Mi Flora and when it arrived: they come in separate advertisements, so the
-- time of a plant_readings row is not the time of each value. Reloaded when the dashboard starts.
CREATE TABLE IF NOT EXISTS plant_latest (
    sensor    TEXT NOT NULL,
    measure   TEXT NOT NULL,
    value     REAL NOT NULL,
    received  TEXT NOT NULL,
    PRIMARY KEY (sensor, measure)
) WITHOUT ROWID;

-- Plant encyclopedia: species created by the user, with care notes and ideal ranges (preloaded ones: species.py)
CREATE TABLE IF NOT EXISTS plant_species (
    id                TEXT PRIMARY KEY,
    name              TEXT NOT NULL,
    scientific_name   TEXT NOT NULL DEFAULT '',
    notes             TEXT NOT NULL DEFAULT '',
    moisture_min      REAL NOT NULL,
    moisture_max      REAL NOT NULL,
    light_min         REAL NOT NULL,
    light_max         REAL NOT NULL,
    conductivity_min  REAL NOT NULL,
    conductivity_max  REAL NOT NULL,
    temperature_min   REAL NOT NULL,
    temperature_max   REAL NOT NULL,
    air_temperature_min  REAL NOT NULL,   -- air around the plant (room or outdoor)
    air_temperature_max  REAL NOT NULL,
    air_humidity_min     REAL NOT NULL,
    air_humidity_max     REAL NOT NULL
);
-- Plants: name, species (plant_species id or a preloaded one, '' = none), Mi Flora sensor ('' = none) and
-- location (room sensor id, 'outdoor' or '' = unknown). The readings stay in plant_readings by sensor;
-- those before sensor_since belong to whatever the sensor measured before this plant ('' = all are its own).
CREATE TABLE IF NOT EXISTS plants (
    id        TEXT PRIMARY KEY,
    name      TEXT NOT NULL,
    species   TEXT NOT NULL DEFAULT '',
    sensor    TEXT NOT NULL DEFAULT '',
    location  TEXT NOT NULL DEFAULT '',
    sensor_since TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS plants_by_sensor ON plants (sensor) WHERE sensor != '';
-- Which plant had each Mi Flora and when: a plant_readings row belongs to the plant whose assignment covers its
-- timestamp (since <= timestamp < until).
CREATE TABLE IF NOT EXISTS plant_assignments (
    sensor  TEXT NOT NULL,   -- plant_readings.sensor
    since   TEXT NOT NULL,   -- '' = from the beginning
    until   TEXT,            -- not included; NULL = the plant still has the sensor
    plant   TEXT NOT NULL,   -- plants.id
    PRIMARY KEY (sensor, since)
) WITHOUT ROWID;

-- Smart plugs: mean and peak power (W) since the previous row, voltage (V), current (A) and the plug's daily counter (kWh)
CREATE TABLE IF NOT EXISTS power_readings (
    timestamp     TEXT NOT NULL,
    plug          TEXT NOT NULL,
    power         REAL,
    power_max     REAL,
    voltage       REAL,
    current       REAL,
    energy_today  REAL,
    state         TEXT,
    linkquality   INTEGER,
    last_reading  TEXT NOT NULL,
    PRIMARY KEY (timestamp, plug)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS power_readings_by_plug ON power_readings (plug, timestamp);
-- Electricity tariff: each price holds from its date (YYYY-MM-DD) until the next one, so a change leaves the past as it was
CREATE TABLE IF NOT EXISTS tariffs (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL DEFAULT '',
    valid_from  TEXT NOT NULL UNIQUE,
    price_kwh   REAL NOT NULL,
    monthly_fee REAL NOT NULL DEFAULT 0   -- fixed fee of the contract (Grundpreis), in € per month
);

-- Daily mean outdoor temperature (Open-Meteo): splits consumption between readings according to the cold.
-- Can be downloaded again; depends on the configured place and is deleted if it changes.
CREATE TABLE IF NOT EXISTS daily_weather (
    date      TEXT PRIMARY KEY,   -- YYYY-MM-DD
    mean_temp REAL NOT NULL
);
"""


@contextmanager
def connection():
    """Short-lived connection per operation: commits on success and rolls back on error."""
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    try:
        with conn:
            yield conn
    finally:
        conn.close()


# ---------- common operations: table and column names always come from the code, never from a request ----------

def insert_sql(table, columns, replace=False):
    return (f"INSERT {'OR REPLACE ' if replace else ''}INTO {table} ({', '.join(columns)}) "
            f"VALUES ({', '.join(':' + c for c in columns)})")


def insert(conn, table, row, replace=False):
    conn.execute(insert_sql(table, row, replace), row)


def find(conn, table, id_):
    """The row with that id, or error 404."""
    return conn.execute(f"SELECT * FROM {table} WHERE id = ?", (id_,)).fetchone() or abort(404, "err.not_found")


def update(conn, table, row):
    """Changes the columns present in the row with the same id, or error 404."""
    sets = ", ".join(f"{c} = :{c}" for c in row if c != "id")
    if not conn.execute(f"UPDATE {table} SET {sets} WHERE id = :id", row).rowcount:
        abort(404, "err.not_found")


def delete(conn, table, id_):
    if not conn.execute(f"DELETE FROM {table} WHERE id = ?", (id_,)).rowcount:
        abort(404, "err.not_found")


def marks(values):
    return ", ".join("?" * len(values))


def where(*conditions):
    """WHERE clause and its parameters from (SQL, value) pairs. The ones without value are left out; '{}' in the SQL
    stands for the marks of a set of values."""
    parts, params = [], []
    for sql, value in conditions:
        if not value:
            continue
        parts.append(sql.format(marks(value)) if isinstance(value, set) else sql)
        params.extend(sorted(value) if isinstance(value, set) else [value])
    return (" WHERE " + " AND ".join(parts) if parts else ""), params


def fetch(sql, params=()):
    """Every row of a query, as dictionaries."""
    with connection() as conn:
        return [dict(r) for r in conn.execute(sql, params)]


def newest_rows(conn, table, sensors=None):
    """Last stored row of each sensor, of the given ones or of all."""
    if sensors is not None and not sensors:
        return []
    condition, params = where(("sensor IN ({})", sensors))
    return conn.execute(f"SELECT l.* FROM {table} l JOIN (SELECT sensor, MAX(timestamp) AS m FROM {table}{condition} "
                        "GROUP BY sensor) u ON l.sensor = u.sensor AND l.timestamp = u.m", params).fetchall()


# Columns of the tables of readings, in the order in which they are sent to the browser
TEMP_COLS = ["timestamp", "sensor", "temperature", "humidity", "battery", "linkquality", "last_reading"]
PLANT_COLS = ["timestamp", "sensor", "moisture", "light", "conductivity", "temperature", "battery", "rssi", "last_reading"]
# Smart plugs (Zigbee). power is the mean and power_max the peak of the reports received since the previous row;
# energy_today is the plug's own counter (kWh), which goes back to 0 every day.
PLUG_COLS = ["timestamp", "plug", "power", "power_max", "voltage", "current", "energy_today", "state", "linkquality",
             "last_reading"]

# Columns from a previous version (period start per meter and closing per reading), replaced by
# the 'periods' and 'period_closings' tables. Kept so that existing databases remain valid.
ADDED_COLUMNS = [
    ("plants", "sensor_since", "TEXT NOT NULL DEFAULT ''"),
    ("meters", "period_start", "TEXT NOT NULL DEFAULT ''"),
    ("meter_readings", "closing_value", "REAL"),
    # 'heating' (Heizkostenverteiler: goes back to 0 each period), 'hot_water' (Warmwasserzähler) or
    # 'cold_water' (Kaltwasserzähler). Water counters always add up; only hot water is rated with the Warmwasserspiegel.
    ("meters", "kind", "TEXT NOT NULL DEFAULT 'heating'"),
    ("period_bills", "price_kwh", "REAL"),
    ("period_bills", "paid", "REAL"),
    ("tariffs", "monthly_fee", "REAL NOT NULL DEFAULT 0"),
]


def init_db():
    with connection() as conn:
        conn.execute("PRAGMA journal_mode=WAL")  # simultaneous reads and writes without blocking
        conn.executescript(SCHEMA)
        for table, column, kind in ADDED_COLUMNS:
            if column not in {r["name"] for r in conn.execute(f"PRAGMA table_info({table})")}:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {kind}")
        # Plants that got their sensor before plant_assignments existed
        conn.execute("INSERT OR IGNORE INTO plant_assignments (sensor, since, plant) "
                     "SELECT sensor, sensor_since, id FROM plants WHERE sensor != ''")
