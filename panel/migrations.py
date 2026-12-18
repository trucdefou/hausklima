"""Conversion of the data written by earlier versions: CSV files and Spanish names."""
import csv
import glob
import json
import os
import sqlite3
from datetime import datetime

from common import DATA_DIR, to_number, write_atomic
from config import CONFIG_PATH, OUTDOOR
from database import DB_PATH, connection

LEGACY_WINDOWS_CSV_PATH = os.path.join(DATA_DIR, "ventanas.csv")  # old format, only for migration


def migrate_csv():
    """Imports CSV files in the old format and renames them to *.migrado (nothing is deleted)."""
    files = sorted(glob.glob(os.path.join(DATA_DIR, "temperaturas_*.csv")))
    has_windows = os.path.exists(LEGACY_WINDOWS_CSV_PATH)
    if not files and not has_windows:
        return
    total_l = total_v = 0
    with connection() as conn:
        for path in files:
            with open(path, newline="", encoding="utf-8") as f:
                rows = [(r["fecha_hora"], r["sensor"], to_number(r.get("temperatura")), to_number(r.get("humedad")),
                          to_number(r.get("bateria"), int), to_number(r.get("linkquality"), int), r.get("ultima_lectura") or None)
                         for r in csv.DictReader(f) if r.get("fecha_hora", "")[:1].isdigit()]  # skips repeated headers
            conn.executemany("INSERT OR IGNORE INTO readings VALUES (?, ?, ?, ?, ?, ?, ?)", rows)
            total_l += len(rows)
        if has_windows:
            with open(LEGACY_WINDOWS_CSV_PATH, newline="", encoding="utf-8") as f:
                rows = [(r["id"], r["sensor"], r["inicio"], r.get("fin") or None, r.get("nota") or "")
                         for r in csv.DictReader(f)]
            conn.executemany("INSERT OR IGNORE INTO windows VALUES (?, ?, ?, ?, ?)", rows)
            total_v = len(rows)
    for path in files + ([LEGACY_WINDOWS_CSV_PATH] if has_windows else []):
        os.replace(path, path + ".migrado")
    print(f"Migration: {total_l} readings and {total_v} windows imported into {DB_PATH}", flush=True)


# Names used by earlier versions on disk. They only appear here, to convert existing installations.
LEGACY_DB_PATH = os.path.join(DATA_DIR, "clima.db")
BACKUP_DIR = os.path.join(DATA_DIR, "backups")
LEGACY_TABLES = {
    "lecturas": ("readings", {"fecha_hora": "timestamp", "temperatura": "temperature", "humedad": "humidity",
                              "bateria": "battery", "ultima_lectura": "last_reading"}),
    "ventanas": ("windows", {"inicio": "start_at", "fin": "end_at", "nota": "note"}),
    "termostatos": ("thermostats", {"fecha_hora": "timestamp", "nivel": "level"}),
    "medidores": ("meters", {"nombre": "name", "unidad": "unit", "inicio_periodo": "period_start", "tipo": "kind"}),
    "lecturas_medidor": ("meter_readings", {"medidor": "meter", "fecha_hora": "timestamp", "valor": "value", "reinicio": "reset",
                                            "nota": "note", "valor_cierre": "closing_value"}),
    "periodos": ("periods", {"nombre": "name", "inicio": "start_at", "fin": "end_at"}),
    "cierres_periodo": ("period_closings", {"medidor": "meter", "periodo": "period", "valor": "value"}),
    "facturas_periodo": ("period_bills", {"periodo": "period", "kwh_vivienda": "kwh_home", "unidades_vivienda": "units_home",
                                          "kwh_edificio": "kwh_building", "unidades_edificio": "units_building",
                                          "precio_kwh": "price_kwh", "pagado": "paid"}),
    "cortes_sensor": ("sensor_outages", {"desde": "since", "hasta": "until", "ultima_lectura": "last_reading"}),
    "clima_diario": ("daily_weather", {"fecha": "date", "temp_media": "mean_temp"}),
}
LEGACY_INDEXES = ("lecturas_por_sensor", "ventanas_por_inicio", "termostatos_por_sensor", "lecturas_medidor_por_fecha", "cortes_por_desde")
LEGACY_CONFIG_KEYS = {
    "ubicacion": "place", "nombre": "name", "nombres": "names", "habitaciones": "rooms", "intervalo_minutos": "interval_minutes",
    "segundos_vivo": "live_seconds", "sensores_manuales": "manual_sensors", "humedad_ref": "humidity_ref",
    "fecha_mudanza": "move_in_date", "vivienda": "home", "es_departamento": "is_apartment", "m2_edificio": "m2_building",
    "m2_medidores": "m2_meters", "personas": "people", "energia": "energy", "espejos_agua": "water_benchmarks",
    "espejo_agua": "water_benchmark", "casa": "house", "departamento": "apartment", "edicion": "edition",
    "franjas": "bands", "hasta": "until", "filas": "rows", "costo": "cost",
}


def rename_legacy_keys(value):
    if isinstance(value, dict):
        return {LEGACY_CONFIG_KEYS.get(k, k): rename_legacy_keys(v) for k, v in value.items()}
    if isinstance(value, list):
        return [rename_legacy_keys(v) for v in value]
    return value


def migrate_legacy_db(backup_suffix):
    """Backs up the old database, renames its tables, columns and stored values, then moves it to DB_PATH."""
    os.makedirs(BACKUP_DIR, exist_ok=True)
    source = sqlite3.connect(LEGACY_DB_PATH)
    backup = sqlite3.connect(os.path.join(BACKUP_DIR, f"clima-{backup_suffix}.db"))
    with backup:
        source.backup(backup)
    backup.close()
    source.close()

    conn = sqlite3.connect(LEGACY_DB_PATH, isolation_level=None)
    try:
        conn.execute("BEGIN IMMEDIATE")
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        for index in LEGACY_INDEXES:
            conn.execute(f"DROP INDEX IF EXISTS {index}")
        for old_table, (new_table, columns) in LEGACY_TABLES.items():
            if old_table not in tables:
                continue
            conn.execute(f"ALTER TABLE {old_table} RENAME TO {new_table}")
            existing = {r[1] for r in conn.execute(f"PRAGMA table_info({new_table})")}
            for old_column, new_column in columns.items():
                if old_column in existing:
                    conn.execute(f"ALTER TABLE {new_table} RENAME COLUMN {old_column} TO {new_column}")
        conn.execute("UPDATE readings SET sensor = ? WHERE sensor = 'afuera'", (OUTDOOR,))
        conn.execute("UPDATE meters SET kind = 'heating' WHERE kind = 'calefaccion'")
        conn.execute("UPDATE meters SET kind = 'hot_water' WHERE kind = 'agua_caliente'")
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    conn.execute("PRAGMA journal_mode=DELETE")  # no -wal/-shm files left behind when moving the database
    conn.close()
    os.replace(LEGACY_DB_PATH, DB_PATH)
    print(f"Database migrated to {DB_PATH}", flush=True)


def migrate_legacy_config(backup_suffix):
    with open(CONFIG_PATH, encoding="utf-8") as f:
        raw = f.read()
    os.makedirs(BACKUP_DIR, exist_ok=True)
    write_atomic(os.path.join(BACKUP_DIR, f"config-{backup_suffix}.json"), raw)
    write_atomic(CONFIG_PATH, json.dumps(rename_legacy_keys(json.loads(raw)), ensure_ascii=False, indent=2))
    print("Configuration migrated to the English keys", flush=True)


def migrate_legacy_storage():
    """One-time conversion of data written by versions that used Spanish names. Backups go to BACKUP_DIR."""
    suffix = "pre-english-" + datetime.now().strftime("%Y%m%d-%H%M%S")
    if os.path.exists(LEGACY_DB_PATH) and not os.path.exists(DB_PATH):
        migrate_legacy_db(suffix)
    try:
        with open(CONFIG_PATH, encoding="utf-8") as f:
            legacy_config = "habitaciones" in json.load(f)
    except (OSError, ValueError):
        legacy_config = False
    if legacy_config:
        migrate_legacy_config(suffix)
