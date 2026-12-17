"""How each room behaves: humidity and heat lost with the windows open, and cooling at night."""
import statistics
from bisect import bisect_left, bisect_right
from datetime import datetime, timedelta

from flask import Blueprint, jsonify

from config import OUTDOOR, name_of, read_config
from database import connection

MINUTES_BEFORE_OPENING = 60     # maximum age of the reference reading before opening
MINUTES_AFTER_CLOSING = 15        # the sensor must have reported up to here: otherwise it was down
RECOVERY_MINUTES = 60
MAX_GAP_MINUTES = 90       # do not interpolate between readings further apart

blueprint = Blueprint("metrics", __name__)


def measured_series(conn, sensor):
    """Actually measured readings: one per 'last_reading', without the copies stored while there is no new data."""
    views, points = set(), []
    for r in conn.execute("SELECT timestamp, temperature, humidity, last_reading FROM readings WHERE sensor = ? "
                         "AND temperature IS NOT NULL ORDER BY timestamp", (sensor,)):
        moment = r["last_reading"] or r["timestamp"]
        if moment not in views:
            views.add(moment)
            points.append((datetime.fromisoformat(moment), r["temperature"], r["humidity"]))
    return sorted(points, key=lambda p: p[0])


def until_moment(series, moment):
    """How many points of the series (sorted by time) are not later than a moment."""
    return bisect_right(series, moment, key=lambda p: p[0])


def interpolate(series, moment, index):
    """Value of column 'index' at a moment, between the two neighboring readings (None if they are too far apart)."""
    split = until_moment(series, moment)
    a = next((series[i] for i in range(split - 1, -1, -1) if series[i][index] is not None), None)
    if a is None or a[0] == moment:
        return a and a[index]
    b = next((series[i] for i in range(split, len(series)) if series[i][index] is not None), None)
    if b is None or b[0] - a[0] > timedelta(minutes=MAX_GAP_MINUTES):
        return None
    return a[index] + (b[index] - a[index]) * (moment - a[0]) / (b[0] - a[0])


def opening_effect(series, start_at, end_at, next):
    """Humidity and temperature before, at the minimum and one hour later. None if there were no real readings during the opening."""
    opening = until_moment(series, start_at)
    during = series[opening:until_moment(series, end_at + timedelta(minutes=MINUTES_AFTER_CLOSING))]
    if not opening or not during or series[opening - 1][0] < start_at - timedelta(minutes=MINUTES_BEFORE_OPENING):
        return None
    before, res = series[opening - 1], {}
    for key, index in (("hum", 2), ("temp", 1)):
        valid = [p for p in during if p[index] is not None]
        if before[index] is None or not valid:
            continue
        lowest = min(valid, key=lambda p: p[index])
        minutes = (lowest[0] - start_at).total_seconds() / 60
        res[f"{key}_drop"] = before[index] - lowest[index]
        if minutes > 0:
            res[f"{key}_per_min"] = res[f"{key}_drop"] / minutes
        after = lowest[0] + timedelta(minutes=RECOVERY_MINUTES)
        if after <= next:   # another opening would interrupt the recovery
            value = interpolate(series, after, index)
            if value is not None:
                res[f"{key}_recovers"] = value - lowest[index]
    return res


def nightly_drops(series, outdoor, windows):
    """Temperature drop from 23:00 to 06:00, on nights without open windows and with real readings at both ends."""
    res = []
    if not series:
        return res
    day = series[0][0].date()
    while day < series[-1][0].date():
        a = datetime.combine(day, datetime.min.time()) + timedelta(hours=23)
        b = a + timedelta(hours=7)
        day += timedelta(days=1)
        ta, tb = interpolate(series, a, 1), interpolate(series, b, 1)
        if ta is None or tb is None or any(i < b and f > a for i, f in windows):
            continue
        exterior = [p[1] for p in outdoor[bisect_left(outdoor, a, key=lambda p: p[0]):until_moment(outdoor, b)]]
        res.append({"drop": ta - tb, "outdoor": statistics.mean(exterior) if exterior else None})
    return res


def median(events, key, decimals=1):
    values = [e[key] for e in events if e.get(key) is not None]
    return round(statistics.median(values), decimals) if values else None


def metrics_summary(openings, nights):
    with_hum = [a for a in openings if a.get("hum_drop") is not None]
    with_temp = [a for a in openings if a.get("temp_drop") is not None]
    return {"n_hum": len(with_hum), "hum_drop": median(openings, "hum_drop"), "hum_per_min": median(openings, "hum_per_min"),
            "hum_recovers": median(openings, "hum_recovers"), "n_hum_recovers": sum(a.get("hum_recovers") is not None for a in openings),
            "n_temp": len(with_temp), "temp_drop": median(openings, "temp_drop"),
            "temp_recovers": median(openings, "temp_recovers"), "n_temp_recovers": sum(a.get("temp_recovers") is not None for a in openings),
            "n_nights": len(nights), "night_drop": median(nights, "drop"), "night_outdoor": median(nights, "outdoor")}


@blueprint.get("/api/metrics")
def api_metrics():
    """How each room behaves, using medians so that a shower or an unusual opening does not distort them."""
    cfg = read_config()
    manual_sensors = set(cfg["manual_sensors"])
    all_openings, all_nights, sensors = [], [], []
    with connection() as conn:
        outdoor = measured_series(conn, OUTDOOR)
        ids = [r["sensor"] for r in conn.execute("SELECT DISTINCT sensor FROM readings") if r["sensor"] != OUTDOOR and r["sensor"] not in manual_sensors]
        for sensor in ids:
            series = measured_series(conn, sensor)
            windows = [(datetime.fromisoformat(r["start_at"]), datetime.fromisoformat(r["end_at"])) for r in
                        conn.execute("SELECT start_at, end_at FROM windows WHERE sensor = ? AND end_at IS NOT NULL ORDER BY start_at", (sensor,))]
            openings = []
            for n, (start_at, end_at) in enumerate(windows):
                next = windows[n + 1][0] if n + 1 < len(windows) else datetime.max
                effect = opening_effect(series, start_at, end_at, next)
                if effect:
                    openings.append(effect)
            nights = nightly_drops(series, outdoor, windows)
            all_openings += openings
            all_nights += nights
            sensors.append({"sensor": sensor, "name": name_of(sensor, cfg), **metrics_summary(openings, nights)})
    sensors.sort(key=lambda s: s["name"].lower())
    return jsonify(sensors=sensors, house=metrics_summary(all_openings, all_nights))
