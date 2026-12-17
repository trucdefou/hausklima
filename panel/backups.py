"""Backups: state for the dashboard, settings and requests. The 'backup' service makes them (see backup/backup.py).

Both talk only through files in data/, because that service can mount disks and has no network."""
import json
import os
import re
import time
from datetime import datetime, timedelta

DATA_DIR = os.environ.get("DATA_DIR", "/data")
SETTINGS_PATH = os.path.join(DATA_DIR, "backup.json")
STATUS_PATH = os.path.join(DATA_DIR, "backup_status.json")
REQUEST_PATH = os.path.join(DATA_DIR, "backup_request")
NOTIFIED_PATH = os.path.join(DATA_DIR, "backup_alert.json")
FREQUENCIES = (6, 12, 24, 168)   # hours
DEFAULTS = {"enabled": True, "every_hours": 24, "time": "04:00"}
TIME_RE = re.compile(r"([01]\d|2[0-3]):[0-5]\d")
REQUEST_SECONDS = 60             # the service looks every few seconds
OVERDUE = timedelta(hours=2)     # the service always keeps the next date in the future


class BackupSettingsError(Exception):
    """Its message is a translation key of the dashboard (err.*)."""


def read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            value = json.load(f)
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def write_json(path, value):
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(value, f, indent=2)
    os.replace(path + ".tmp", path)


def state():
    """'problem' is None or the reason why there is no recent backup."""
    status = read_json(STATUS_PATH)
    if not status:   # the service has never run in this installation
        return {"available": False}
    settings = {**DEFAULTS, **read_json(SETTINGS_PATH)}
    try:
        waiting = time.time() - os.path.getmtime(REQUEST_PATH)
    except OSError:
        waiting = None
    running = status.get("state") == "running"
    upcoming = status.get("next_run")
    stopped = not running and waiting is not None and waiting > REQUEST_SECONDS
    if not running and upcoming and datetime.now() > datetime.fromisoformat(upcoming) + OVERDUE:
        stopped = True
    problem = "stopped" if stopped else status.get("error") if status.get("state") == "error" else None
    return {"available": True, **{k: settings[k] for k in DEFAULTS},
            "running": running or (waiting is not None and not stopped), "problem": problem,
            "last_success": status.get("last_success"), "next_run": upcoming if settings["enabled"] else None,
            "copies": status.get("copies"), "size_bytes": status.get("size_bytes")}


def save_settings(data):
    settings = {**DEFAULTS, **read_json(SETTINGS_PATH)}
    if "enabled" in data:
        settings["enabled"] = data["enabled"] is True
    if "every_hours" in data:
        if data["every_hours"] not in FREQUENCIES:
            raise BackupSettingsError("err.backup_frequency")
        settings["every_hours"] = data["every_hours"]
    if "time" in data:
        if not TIME_RE.fullmatch(str(data["time"])):
            raise BackupSettingsError("err.backup_time")
        settings["time"] = data["time"]
    write_json(SETTINGS_PATH, settings)


def request_now():
    with open(REQUEST_PATH, "w", encoding="utf-8"):
        pass


def check_alert(notify):
    """Calls notify(problem, last_success) once per problem; a good backup allows the next notification."""
    current = state()
    if not current["available"] or current["running"]:
        return
    notified = os.path.exists(NOTIFIED_PATH)
    if current["problem"] and not notified:
        if notify(current["problem"], current["last_success"]):
            write_json(NOTIFIED_PATH, {"problem": current["problem"]})
    elif not current["problem"] and notified:
        os.remove(NOTIFIED_PATH)
