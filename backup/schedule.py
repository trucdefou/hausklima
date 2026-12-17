"""When the backups are due. Times are local and the slots are fixed: daily at 04:00, every 6 hours from 04:00..."""
import json
import os
import re
from datetime import datetime, timedelta

FREQUENCIES = (6, 12, 24, 168)   # hours; the weekly one is made on Mondays
DEFAULTS = {"enabled": True, "every_hours": 24, "time": "04:00"}
TIME_RE = re.compile(r"([01]\d|2[0-3]):[0-5]\d")


def read_settings(folder):
    """Anything invalid counts as its default value."""
    try:
        with open(os.path.join(folder, "backup.json"), encoding="utf-8") as f:
            stored = json.load(f)
    except (OSError, ValueError):
        stored = {}
    stored = stored if isinstance(stored, dict) else {}
    settings = dict(DEFAULTS)
    if isinstance(stored.get("enabled"), bool):
        settings["enabled"] = stored["enabled"]
    if stored.get("every_hours") in FREQUENCIES:
        settings["every_hours"] = stored["every_hours"]
    if TIME_RE.fullmatch(str(stored.get("time"))):
        settings["time"] = stored["time"]
    return settings


def latest_slot(settings, at):
    """Last moment, up to 'at', at which a backup was due."""
    hour, minute = map(int, settings["time"].split(":"))
    slot = datetime(at.year, at.month, at.day, hour, minute)
    step = timedelta(hours=settings["every_hours"])
    if settings["every_hours"] == 168:
        slot -= timedelta(days=slot.weekday())
    else:
        slot += timedelta(days=1)
    while slot > at:
        slot -= step
    return slot


def next_slot(settings, at):
    return latest_slot(settings, at) + timedelta(hours=settings["every_hours"])
