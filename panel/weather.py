"""Outdoor weather and places (Open-Meteo)."""
import os
import threading
import time
import urllib.parse
from datetime import datetime, timedelta

from flask import Blueprint, abort, jsonify, request

from common import LANGS, fetch_json, now, reporting, requested_lang
from config import read_config, save_config
from database import connection, fetch
from live import live

WEATHER_INTERVAL = int(os.environ.get("WEATHER_INTERVAL_SECONDS", "600"))
refresh_weather = threading.Event()
GEOCODING = "https://geocoding-api.open-meteo.com/v1/"
WEATHER_ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive?"
ARCHIVE_INTERVAL_HOURS = 6
next_archive_fetch = 0.0   # time.time() from which the archive is queried again

blueprint = Blueprint("weather", __name__)


def place_text(r):
    return ", ".join(x for x in (r.get("name"), r.get("admin1"), r.get("country")) if x)


def place_names(u, id_geo=None):
    """Name of the place in each language according to Open-Meteo, or None if the query failed.

    With the Open-Meteo id it is requested directly; without it (old configurations) it searches by name
    and takes the result matching the stored coordinates."""
    names = {}
    try:
        for lang in LANGS:
            if id_geo:
                r = fetch_json(GEOCODING + "get?" + urllib.parse.urlencode({"id": int(id_geo), "language": lang}))
            else:
                search = urllib.parse.urlencode({"name": u["name"].split(",")[0].strip(), "count": 10,
                                                   "language": lang, "format": "json"})
                r = next((x for x in fetch_json(GEOCODING + "search?" + search).get("results") or []
                          if abs(x["latitude"] - u["lat"]) < 0.1 and abs(x["longitude"] - u["lon"]) < 0.1), None)
            if r and r.get("name"):
                names[lang] = place_text(r)[:100]
    except Exception as e:  # noqa: BLE001
        print(f"Could not translate the place names: {e}", flush=True)
        return None
    return names


def fill_place_names():
    """Adds per-language names to a place saved before they existed."""
    u = read_config()["place"]
    if "names" in u:
        return
    names = place_names(u)
    if names is None:
        return  # no connection: retried on the next pass
    with live.lock:
        cfg = read_config()
        if cfg["place"].get("lat") == u["lat"] and cfg["place"].get("lon") == u["lon"]:
            cfg["place"]["names"] = names
            save_config(cfg)


def update_weather():
    u = read_config()["place"]
    url = "https://api.open-meteo.com/v1/forecast?" + urllib.parse.urlencode({
        "latitude": u["lat"], "longitude": u["lon"], "timezone": "auto",
        "current": "temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m",
    })
    c = fetch_json(url)["current"]
    with live.lock:
        live.outdoor.clear()
        live.outdoor.update({
            "temperature": c["temperature_2m"], "humidity": c["relative_humidity_2m"],
            "feels_like": c["apparent_temperature"], "code": c["weather_code"],
            "wind": c["wind_speed_10m"], "place": u["name"], "time": now(), "error": None,
        })


def fill_daily_weather():
    """Downloads the missing daily temperatures from the first period or meter reading until yesterday."""
    global next_archive_fetch
    if time.time() < next_archive_fetch:
        return
    with connection() as conn:
        start_at = conn.execute("SELECT MIN(f) AS f FROM (SELECT MIN(start_at) AS f FROM periods "
                             "UNION ALL SELECT MIN(substr(timestamp, 1, 10)) FROM meter_readings)").fetchone()["f"]
        known = {r["date"] for r in conn.execute("SELECT date FROM daily_weather")}
    if not start_at:
        return
    first = datetime.fromisoformat(start_at).date()
    days = [first + timedelta(days=i) for i in range((datetime.now().date() - first).days)]
    missing = [d.isoformat() for d in days if d.isoformat() not in known]
    if missing:
        u = read_config()["place"]
        d = fetch_json(WEATHER_ARCHIVE_URL + urllib.parse.urlencode({
            "latitude": u["lat"], "longitude": u["lon"], "timezone": "auto", "daily": "temperature_2m_mean",
            "start_date": missing[0], "end_date": missing[-1]}))["daily"]
        means = [(f, t) for f, t in zip(d["time"], d["temperature_2m_mean"]) if t is not None]
        with connection() as conn:
            conn.executemany("INSERT OR REPLACE INTO daily_weather (date, mean_temp) VALUES (?, ?)", means)
        print(f"Weather history: {len(means)} days stored", flush=True)
    next_archive_fetch = time.time() + ARCHIVE_INTERVAL_HOURS * 3600


def forget_daily_weather(conn):
    """The place has changed: the stored temperatures belonged to the previous one."""
    global next_archive_fetch
    conn.execute("DELETE FROM daily_weather")
    next_archive_fetch = 0.0


def weather_loop():
    while True:
        with reporting("Error filling in the place"):
            fill_place_names()
        with reporting("Error fetching the weather history"):   # without it, consumption is split evenly
            fill_daily_weather()
        try:
            update_weather()
        except Exception as e:  # noqa: BLE001
            print(f"Error fetching the weather: {e}", flush=True)
            with live.lock:
                live.outdoor["error"] = str(e)
        refresh_weather.wait(WEATHER_INTERVAL)
        refresh_weather.clear()


@blueprint.get("/api/daily_weather")
def api_daily_weather():
    return jsonify([[r["date"], r["mean_temp"]] for r in fetch("SELECT * FROM daily_weather ORDER BY date")])


@blueprint.get("/api/search_place")
def api_search_place():
    q = request.args.get("q", "").strip()
    if len(q) < 2:
        return jsonify([])
    url = GEOCODING + "search?" + urllib.parse.urlencode(
        {"name": q, "count": 8, "language": requested_lang(), "format": "json"})
    try:
        res = fetch_json(url).get("results") or []
    except Exception:  # noqa: BLE001
        abort(502, "err.search")
    return jsonify([{"id": r.get("id"), "name": place_text(r), "lat": r["latitude"], "lon": r["longitude"]}
                    for r in res])
