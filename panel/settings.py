"""Settings page: configuration, backups and Telegram."""
from copy import deepcopy

from flask import Blueprint, abort, jsonify, request

import backups
import telegram_notify
from common import request_json, to_number, valid_day
from config import DEFAULT_CONFIG, HEIZ_SOURCES, read_config, save_config
from database import connection
from live import live
from weather import forget_daily_weather, place_names, refresh_weather

blueprint = Blueprint("settings", __name__)


# ---------- reference tables (Warmwasserspiegel and Heizspiegel) ----------

def ascending_limits(values, error):
    """Limits of the categories A, B and C, each one greater than the previous."""
    if not isinstance(values, list) or len(values) != 3:
        abort(400, error)
    a, b, c = (to_number(v) for v in values)
    if None in (a, b, c) or not 0 < a < b < c <= 10000:
        abort(400, error)
    return [a, b, c]


def validate_water_benchmark(data, error):
    """Table with limits A, B and C for 1 to 5 people, per home kind."""
    if not isinstance(data, dict) or set(data) != {"house", "apartment"} or \
            not all(isinstance(table, list) and len(table) == 5 for table in data.values()):
        abort(400, error)
    return {kind: [ascending_limits(row, error) for row in table] for kind, table in data.items()}


def validate_heizspiegel(data, error):
    """One edition: ascending floor-area bands, the last one unbounded, with limits A, B and C for each source."""
    if not isinstance(data, dict) or not isinstance(data.get("bands"), list) or not 1 <= len(data["bands"]) <= 8:
        abort(400, error)
    edition, min_m2 = to_number(data.get("edition"), int), to_number(data.get("min_m2"))
    if edition is None or not 2000 <= edition <= 2100 or min_m2 is None or min_m2 < 0:
        abort(400, error)
    bands, previous = [], min_m2
    for band in data["bands"]:
        sources = band.get("rows") if isinstance(band, dict) else None
        if not isinstance(sources, dict) or not sources or not sources.keys() <= set(HEIZ_SOURCES) \
                or not all(isinstance(row, dict) for row in sources.values()):
            abort(400, error)
        until, is_last = to_number(band.get("until")), band is data["bands"][-1]
        if (until is None) != is_last or (until is not None and until <= previous):
            abort(400, error)
        previous = until
        bands.append({"until": until, "rows": {source: {k: ascending_limits(row.get(k), error) for k in ("kwh", "cost")}
                                               for source, row in sources.items()}})
    return {"edition": edition, "min_m2": min_m2, "bands": bands}


# ---------- fields of the configuration: each function validates a value of the request and stores it in cfg ----------

def set_rooms(cfg, value):
    if not isinstance(value, dict):
        abort(400, "err.invalid_data")
    previous = cfg["rooms"]
    cfg["rooms"] = {str(k): str(v).strip()[:40] for k, v in value.items() if str(v).strip()}
    for m in cfg["manual_sensors"]:
        cfg["rooms"].setdefault(m, previous.get(m, "Manual"))


def set_monthly_fee(cfg, value):
    cfg["include_monthly_fee"] = bool(value)


def set_move_in_date(cfg, value):
    cfg["move_in_date"] = valid_day(value) if value else ""


def whole_number(key, low, high, error):
    def change(cfg, value):
        number = to_number(value, int)
        if number is None or not low <= number <= high:
            abort(400, error)
        cfg[key] = number
    return change


def reference_range(key, low, high, error):
    def change(cfg, value):
        ref = value or {}
        mn, mx = to_number(ref.get("min")), to_number(ref.get("max"))
        if mn is None or mx is None or not low <= mn < mx <= high:
            abort(400, error)
        cfg[key] = {"min": mn, "max": mx}
    return change


def yearly_tables(key, validate, error):
    """{year: table}, with at least one year."""
    def change(cfg, value):
        if not isinstance(value, dict) or not value:
            abort(400, error)
        if not all(str(year).isdigit() and 2000 <= int(year) <= 2100 for year in value):
            abort(400, "err.benchmark_year")
        cfg[key] = {str(year): validate(table, error) for year, table in value.items()}
    return change


def restore_water_benchmark(cfg, wanted):
    if wanted:
        cfg["water_benchmarks"]["2024"] = deepcopy(DEFAULT_CONFIG["water_benchmarks"]["2024"])


def restore_heizspiegel(cfg, year):
    if year:
        if str(year) not in DEFAULT_CONFIG["heizspiegels"]:
            abort(400, "err.heizspiegel")
        cfg["heizspiegels"][str(year)] = deepcopy(DEFAULT_CONFIG["heizspiegels"][str(year)])


# What the request may bring, in the order in which it is applied
FIELDS = {
    "rooms": set_rooms,
    "interval_minutes": whole_number("interval_minutes", 1, 1440, "err.interval"),
    "include_monthly_fee": set_monthly_fee,
    "live_seconds": whole_number("live_seconds", 3, 300, "err.live_seconds"),
    "humidity_ref": reference_range("humidity_ref", 0, 100, "err.humidity_ref"),
    "temp_ref": reference_range("temp_ref", -10, 40, "err.temp_ref"),
    "water_benchmarks": yearly_tables("water_benchmarks", validate_water_benchmark, "err.water_benchmark"),
    "restore_benchmark_2024": restore_water_benchmark,
    "heizspiegels": yearly_tables("heizspiegels", validate_heizspiegel, "err.heizspiegel"),
    "restore_heizspiegel": restore_heizspiegel,
    "move_in_date": set_move_in_date,
}


def names_of_place(place):
    """Asked to Open-Meteo. Without them (search without id or no connection) the weather thread fills them in."""
    if not isinstance(place, dict) or not place.get("id"):
        return None
    try:
        return place_names(place, place["id"])
    except (TypeError, ValueError):
        abort(400, "err.place")


def set_place(cfg, place, names):
    try:
        lat, lon = float(place["lat"]), float(place["lon"])
    except (KeyError, TypeError, ValueError):
        abort(400, "err.place")
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        abort(400, "err.place")
    cfg["place"] = {"name": str(place.get("name") or f"{lat}, {lon}")[:100], "lat": lat, "lon": lon}
    if names:
        cfg["place"]["names"] = names
    with connection() as conn:
        forget_daily_weather(conn)


@blueprint.get("/api/config")
def api_config():
    return jsonify(read_config())


@blueprint.put("/api/config")
def api_save_config():
    data = request_json()
    place = data.get("place")
    names = names_of_place(place)   # before taking the lock, because it asks on the internet
    with live.lock:
        cfg = read_config()
        previous_interval = cfg["interval_minutes"]
        for key, change in FIELDS.items():
            if key in data:
                change(cfg, data[key])
        if place:
            set_place(cfg, place, names)
        save_config(cfg)
    # notify the threads only after writing the config, so they read the new value
    if place:
        refresh_weather.set()
    if cfg["interval_minutes"] != previous_interval:
        live.interval_changed.set()
    return jsonify(cfg)


# ---------- backups ----------

def request_object():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        abort(400, "err.invalid_data")
    return data


@blueprint.get("/api/backup")
def api_backup():
    return jsonify(backups.state())


@blueprint.put("/api/backup")
def api_save_backup():
    data = request_object()
    try:
        backups.save_settings(data)
    except backups.BackupSettingsError as e:
        abort(400, str(e))
    return jsonify(backups.state())


@blueprint.post("/api/backup/run")
def api_run_backup():
    if not backups.state()["available"]:
        abort(409, "err.backup_unavailable")
    backups.request_now()
    return jsonify(backups.state()), 202


# ---------- Telegram notifications ----------

@blueprint.app_errorhandler(telegram_notify.TelegramError)
def telegram_error(e):
    return jsonify(error=str(e)), 400


def telegram_request():
    """Body of the request and the token to use: the one just typed or, if empty, the stored one."""
    data = request_object()
    if str(data.get("token") or "").strip():
        return data, telegram_notify.valid_token(data["token"])
    token = telegram_notify.read_settings()["token"]
    if not token:
        raise telegram_notify.TelegramError("err.telegram_no_token")
    return data, token


@blueprint.get("/api/telegram")
def api_telegram():
    return jsonify(telegram_notify.public_settings())


@blueprint.put("/api/telegram")
def api_save_telegram():
    data = request_object()
    telegram_notify.save_settings(data)
    return jsonify(telegram_notify.public_settings())


@blueprint.post("/api/telegram/test")
def api_test_telegram():
    data, token = telegram_request()
    telegram_notify.send_test(token, telegram_notify.valid_chats(data.get("chats")), data.get("lang"))
    return jsonify(ok=True)


@blueprint.post("/api/telegram/detect")
def api_detect_telegram_chats():
    return jsonify(telegram_notify.detect_chats(telegram_request()[1]))
