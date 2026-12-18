"""Download of every table."""
import io
import zipfile

from flask import Blueprint, Response

from common import requested_lang
from config import name_of, read_config
from csv_files import CSV_FILES, csv_text
from database import connection
from electricity import plug_names
from plants import plant_names_by_sensor
from window_sensors import window_sensor_names

# file -> (table, order)
EXPORTED_TABLES = {
    "temperatures": ("readings", "timestamp, sensor"),
    "windows": ("windows", "start_at"),
    "thermostats": ("thermostats", "sensor, timestamp"),
    "meters": ("meters", "rowid"),
    "meter_readings": ("meter_readings", "meter, timestamp"),
    "periods": ("periods", "start_at"),
    "period_closings": ("period_closings", "rowid"),
    "sensor_outages": ("sensor_outages", "since"),
    "period_bills": ("period_bills", "rowid"),
    "plants": ("plant_readings", "timestamp, sensor"),
    "plant_species": ("plant_species", "name COLLATE NOCASE"),
    "plant_list": ("plants", "name COLLATE NOCASE"),
    "plant_assignments": ("plant_assignments", "sensor, since"),
    "change_log": ("change_log", "id"),
    "power": ("power_readings", "timestamp, plug"),
    "tariffs": ("tariffs", "valid_from"),
}

blueprint = Blueprint("exports", __name__)


@blueprint.get("/api/all.zip")
def api_export_zip():
    """All database tables, unfiltered, in a ZIP with one CSV per table."""
    cfg, lang = read_config(), requested_lang()
    plugs, plant_name, contacts = plug_names(lang), plant_names_by_sensor(), window_sensor_names(cfg, lang)

    def room_name(row):
        return (plugs.get(row["sensor"]) or contacts.get(row["sensor"]) or name_of(row["sensor"], cfg, lang)) if row["sensor"] else ""

    # Tables that get a column with the name of what a column identifies: (its column, the new one, its value)
    named = {"plant_readings": ("sensor", "plant", lambda row: plant_name(row["sensor"], row["timestamp"])),
             "power_readings": ("plug", "plug_name", lambda row: plugs.get(row["plug"], row["plug"])),
             **dict.fromkeys(("readings", "windows", "thermostats", "meters", "sensor_outages", "change_log"),
                             ("sensor", "room", room_name))}
    output = io.BytesIO()
    with connection() as conn, zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as z:
        for file, (table, order) in EXPORTED_TABLES.items():
            cur = conn.execute(f"SELECT * FROM {table} ORDER BY {order}")
            columns, rows = [c[0] for c in cur.description], [dict(r) for r in cur]
            if table in named:
                source, column, value = named[table]
                columns.insert(columns.index(source), column)
                for row in rows:
                    row[column] = value(row)
            z.writestr(CSV_FILES[file][lang] + ".csv", csv_text(columns, rows, lang))
    return Response(output.getvalue(), mimetype="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{CSV_FILES["all"][lang]}.zip"'})
