"""Smart plugs, their consumption and the tariffs."""
import calendar
import sqlite3
from datetime import date, timedelta

from flask import Blueprint, abort, jsonify

from common import (
    clean_text, new_id, request_json, requested_lang, requested_range, requested_set, to_number, valid_day)
from config import read_config, save_config
from csv_files import csv_response
from database import PLUG_COLS, connection, delete, fetch, insert, update, where
from live import live

PLUG_NAME = {"es": "Punto de medición", "en": "Metering point", "de": "Messpunkt"}

blueprint = Blueprint("electricity", __name__)


def known_plugs():
    """Every plug heard now or stored in the history."""
    return {r["plug"] for r in fetch("SELECT DISTINCT plug FROM power_readings")} | set(live.plugs())


def plug_names(lang="es"):
    """IEEE address -> name given in the dashboard or in Zigbee2MQTT; an unpaired one without it gets a generic name."""
    own = read_config()["plug_names"]
    with live.lock:
        names = {ieee: name for name, ieee in live.ieee_by_name.items()}
    return {p: own.get(p) or names.get(p) or f"{PLUG_NAME[lang]} {p[-4:]}" for p in known_plugs()}


def read_tariffs():
    """Prices by date, each with its last day (None in the last one)."""
    tariffs = fetch("SELECT * FROM tariffs ORDER BY valid_from")
    for r, following in zip(tariffs, tariffs[1:] + [None]):
        r["valid_until"] = following and (date.fromisoformat(following["valid_from"]) - timedelta(days=1)).isoformat()
    return tariffs


def price_on(tariffs, day):
    """€/kWh in effect on a day, None before the first tariff."""
    return next((r["price_kwh"] for r in reversed(tariffs) if r["valid_from"] <= day), None)


def cost_of(kwh, price):
    return None if kwh is None or price is None else round(kwh * price, 4)


def fee_of(monthly_fee, start, days):
    """Share of the fixed fee for some days from a date: each day costs the fee divided by the days of its month."""
    dates = (start + timedelta(days=i) for i in range(days))
    return round(sum(monthly_fee / calendar.monthrange(d.year, d.month)[1] for d in dates), 4)


def month_cost(plug, kwh, tariffs, today):
    """Cost of the plug's monthly counter. If the price changed during the month, the counter is shared out among the
    prices like the energy stored each day."""
    start = today[:8] + "01"
    prices = {price_on(tariffs, start)} | {r["price_kwh"] for r in tariffs if start < r["valid_from"] <= today}
    if len(prices) > 1 and kwh:
        days = [(day_kwh, cost_of(day_kwh, price_on(tariffs, day)) or 0)
                for day, _, day_kwh in daily_energy(start, "", {plug})]
        stored = sum(d[0] for d in days)
        if stored:
            return round(kwh * sum(d[1] for d in days) / stored, 4)
    return cost_of(kwh, price_on(tariffs, today))


def plug_states():
    """One entry per plug for the dashboard. One not heard since the restart shows its last stored row."""
    reports = live.plugs()
    states = live.connections()
    tariffs, today = read_tariffs(), date.today().isoformat()
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    out, rooms = [], read_config()["plug_rooms"]
    with connection() as conn:
        for plug, name in plug_names(requested_lang()).items():
            values = reports.get(plug)
            if values is None:
                row = conn.execute("SELECT * FROM power_readings WHERE plug = ? ORDER BY timestamp DESC LIMIT 1",
                                   (plug,)).fetchone()
                values = {k: row[k] for k in PLUG_COLS[2:]} if row else {}
            costs = {"cost_today": cost_of(values.get("energy_today"), price_on(tariffs, today)),
                     "cost_yesterday": cost_of(values.get("energy_yesterday"), price_on(tariffs, yesterday)),
                     "cost_month": month_cost(plug, values.get("energy_month"), tariffs, today)}
            out.append({**values, **costs, "id": plug, "name": name, "connection": states.get(plug), "room": rooms.get(plug, "")})
    return sorted(out, key=lambda p: p["name"].lower())


def power_filters(since, until, plugs, column):
    """WHERE clause shared by the power queries, over the given time column."""
    return where((f"{column} >= ?", since), (f"{column} <= ?", until), ("plug IN ({})", plugs))


def requested_power():
    return *requested_range(), requested_set("sensors")


def read_power(since, until, plugs):
    condition, params = power_filters(since, until, plugs, "timestamp")
    return fetch(f"SELECT {', '.join(PLUG_COLS)} FROM power_readings{condition} ORDER BY timestamp, plug", params)


def daily_energy(since, until, plugs):
    """[day, plug, kWh] from the increments of the plug's daily counter. A lower value means that it went back to 0, so
    it doesn't matter at what time the plug starts its day. The first row of a plug has nothing to be compared with."""
    condition, params = power_filters(since, until, plugs, "last_reading")
    sql = f"""SELECT substr(last_reading, 1, 10) AS day, plug,
                     SUM(CASE WHEN previous IS NULL THEN 0 WHEN energy_today >= previous THEN energy_today - previous
                              ELSE energy_today END) AS kwh
              FROM (SELECT plug, last_reading, energy_today,
                           LAG(energy_today) OVER (PARTITION BY plug ORDER BY timestamp) AS previous
                    FROM power_readings WHERE energy_today IS NOT NULL)
              {condition} GROUP BY day, plug ORDER BY day, plug"""
    return [[r["day"], r["plug"], round(r["kwh"], 3)] for r in fetch(sql, params)]


@blueprint.get("/api/power_readings")
def api_power_readings():
    filters, tariffs = requested_power(), read_tariffs()
    return jsonify(columns=PLUG_COLS, rows=[[f[c] for c in PLUG_COLS] for f in read_power(*filters)],
                   daily=[[day, plug, kwh, cost_of(kwh, price_on(tariffs, day))]
                          for day, plug, kwh in daily_energy(*filters)])


@blueprint.get("/api/power_readings.csv")
def api_power_readings_csv():
    lang = requested_lang()
    names = plug_names(lang)
    readings = [{**f, "plug_name": names.get(f["plug"], f["plug"])} for f in read_power(*requested_power())]
    return csv_response("power", ["timestamp", "plug_name"] + PLUG_COLS[1:], readings, lang)


@blueprint.put("/api/plugs/<id_>")
def api_edit_plug(id_):
    """Sets the name of a plug (an empty one goes back to the name in Zigbee2MQTT), its room (a known room, or none),
    or both: what the request leaves out stays as it is."""
    if id_ not in known_plugs():
        abort(404, "err.not_found")
    data = request_json()
    with live.lock:
        cfg = read_config()
        if "name" in data:
            name = clean_text(data.get("name"), 40)
            cfg["plug_names"].pop(id_, None)
            if name:
                cfg["plug_names"][id_] = name
        if "room" in data:
            room = str(data.get("room") or "")
            if room and room not in set(live.readings()) | set(cfg["rooms"]) | set(cfg["manual_sensors"]):
                abort(400, "err.not_found")
            cfg["plug_rooms"].pop(id_, None)
            if room:
                cfg["plug_rooms"][id_] = room
        save_config(cfg)
    live.mark_changed()
    return jsonify(id=id_, name=plug_names(requested_lang())[id_])


@blueprint.get("/api/tariffs")
def api_tariffs():
    """Every tariff with the energy and the cost of each plug while it was in effect. The fixed fee belongs to the whole
    home, so it is added to the total and not shared out among the plugs."""
    daily, names, today = daily_energy("", "", set()), plug_names(requested_lang()), date.today()
    first_day = daily[0][0] if daily else None
    out = []
    for r in read_tariffs():
        totals = {}
        for day, plug, kwh in daily:
            if r["valid_from"] <= day <= (r["valid_until"] or day):
                totals[plug] = totals.get(plug, 0) + kwh
        # Days with measurements: a tariff can be older than the first plug, or still be in effect
        start = max(r["valid_from"], first_day) if first_day else None
        end = min(r["valid_until"] or today.isoformat(), today.isoformat())
        days = (date.fromisoformat(end) - date.fromisoformat(start)).days + 1 if start and start <= end else 0
        kwh = sum(totals.values())
        cost = cost_of(kwh, r["price_kwh"])
        fee = fee_of(r["monthly_fee"], date.fromisoformat(start), days) if days else 0
        out.append({**r, "days": days, "kwh": round(kwh, 3), "cost": cost, "fee": fee, "total": round(cost + fee, 4),
                    "plugs": [{"id": p, "name": names.get(p, p), "kwh": round(v, 3), "cost": cost_of(v, r["price_kwh"])}
                              for p, v in sorted(totals.items(), key=lambda t: names.get(t[0], t[0]).lower())]})
    return jsonify(out)


def tariff_data(data):
    price = to_number(data.get("price_kwh"))
    if price is None or not 0 < price <= 10:
        abort(400, "err.electricity_price")
    fee = 0 if data.get("monthly_fee") in (None, "") else to_number(data["monthly_fee"])
    if fee is None or not 0 <= fee <= 1000:
        abort(400, "err.monthly_fee")
    return {"name": clean_text(data.get("name"), 60), "valid_from": valid_day(data.get("valid_from")), "price_kwh": price,
            "monthly_fee": fee}


def store_tariff(change, row):
    """change: insert or update. Two tariffs can't start on the same day."""
    try:
        with connection() as conn:
            change(conn, "tariffs", row)
    except sqlite3.IntegrityError:
        abort(409, "err.tariff_date")
    live.mark_changed()
    return jsonify(row)


@blueprint.post("/api/tariffs")
def api_create_tariff():
    return store_tariff(insert, {"id": new_id(), **tariff_data(request_json())}), 201


@blueprint.put("/api/tariffs/<id_>")
def api_edit_tariff(id_):
    return store_tariff(update, {"id": id_, **tariff_data(request_json())})


@blueprint.delete("/api/tariffs/<id_>")
def api_delete_tariff(id_):
    with connection() as conn:
        delete(conn, "tariffs", id_)
    live.mark_changed()
    return jsonify(ok=True)
