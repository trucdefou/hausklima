"""Heating and water meters, billing periods and consumption."""
from datetime import datetime, timedelta

from flask import Blueprint, abort, jsonify, request

from common import (
    clean_text, iso, new_id, normalize_date, now, request_json, requested_lang, requested_range, requested_set,
    to_number, valid_day)
from config import name_of, read_config
from csv_files import csv_response, csv_value
from database import connection, delete, find, insert, update
from live import live

WATER_KINDS = ("hot_water", "cold_water")
METER_KINDS = ("heating",) + WATER_KINDS

blueprint = Blueprint("consumption", __name__)


def read_periods(conn):
    return [dict(r) for r in conn.execute("SELECT * FROM periods ORDER BY start_at")]


def period_limits(p):
    """Start (00:00 of the first day) and end (23:59:59 of the last day) of a period."""
    return datetime.fromisoformat(p["start_at"]), datetime.fromisoformat(p["end_at"]) + timedelta(days=1, seconds=-1)


def period_of(periods, date):
    for p in periods:
        start, end_at = period_limits(p)
        if start <= date <= end_at:
            return p
    return None


def calculate_consumption(conn, meter, periods=None):
    """Readings in order with the consumption since the previous point and the cumulative total.

    Without periods: the first reading is the baseline and a counter that goes down is treated as a reset.
    With billing periods, calculated ("virtual") points are added:
        - the start of each period with the counter at 0 (the reading counts as consumption from that day);
        - the closing of each period with its final value, if entered.
    If a period starts without the previous closing being known, that segment is marked as missing data.
    """
    if periods is None:
        periods = read_periods(conn)
    meter_kind = conn.execute("SELECT kind FROM meters WHERE id = ?", (meter,)).fetchone()
    if meter_kind is not None and meter_kind["kind"] != "heating":
        periods = []      # water counters do not go back to 0 when the period changes
    closings = {r["period"]: r["value"] for r in conn.execute("SELECT period, value FROM period_closings WHERE meter = ?", (meter,))}
    events = []   # (date, order within the same instant, value, kind, reading row, period)
    for r in conn.execute("SELECT * FROM meter_readings WHERE meter = ? ORDER BY timestamp", (meter,)):
        f = datetime.fromisoformat(r["timestamp"])
        events.append((f, 1, r["value"], "reading", r, period_of(periods, f)))
    for p in periods:
        if p["id"] in closings:
            events.append((period_limits(p)[1], 2, closings[p["id"]], "closing", None, p))
    if periods and events:
        first, last = min(e[0] for e in events), max(e[0] for e in events)
        for p in periods:
            start, end_at = period_limits(p)
            if end_at >= first and start <= last:      # only the periods touching this meter's data
                events.append((start, 0, 0.0, "period_start", None, p))
    events.sort(key=lambda e: (e[0], e[1]))

    rows, previous, cumulative = [], None, 0.0
    for date, _, value, kind, r, p in events:
        consumption = days = None
        auto_reset = missing_closing = False
        if previous is not None:
            days = (date - previous["date"]).total_seconds() / 86400
            if kind == "period_start":
                consumption = 0.0
                # what was consumed between the last datum and the end of the previous period is unknown
                missing_closing = previous["kind"] != "closing"
            elif r is not None and r["reset"]:
                consumption = value
            elif value < previous["value"]:
                consumption, auto_reset = value, True
            else:
                consumption = value - previous["value"]
            cumulative += consumption
        rows.append({
            "id": r["id"] if r is not None else None, "meter": meter, "kind": kind, "virtual": r is None,
            "timestamp": iso(date), "value": value,
            "reset": bool(r["reset"]) if r is not None else False, "auto_reset": auto_reset,
            "missing_closing": missing_closing, "note": r["note"] if r is not None else "",
            "period": p["id"] if p else "", "period_name": p["name"] if p else "",
            "since": iso(previous["date"]) if previous is not None else "",
            "days": days, "consumption": consumption, "cumulative": cumulative,
        })
        previous = {"date": date, "value": value, "kind": kind}
    return apply_move_in(rows, read_config()["move_in_date"])


def apply_move_in(rows, move_in):
    """Subtracts what was consumed before the move-in date (it belonged to the previous tenant).

    If there is a reading that same day, it is the "move-in reading" and the calculation is exact; otherwise the value
    at move-in is estimated by splitting the segment between the previous and next readings evenly.
    """
    if not move_in or not rows:
        return rows
    m = datetime.fromisoformat(move_in)
    dates = [datetime.fromisoformat(f["timestamp"]) for f in rows]
    # a real reading on that same day (at any time) is the move-in reading: the calculation is exact
    same_day = [fe for fe, f in zip(dates, rows) if not f["virtual"] and fe.date() == m.date()]
    if same_day:
        m = same_day[0]
    if m <= dates[0] and not same_day:
        return rows                       # all data is after the move-in
    exact = m in dates
    if exact:
        base = rows[dates.index(m)]
        cum_m, value_m = base["cumulative"], base["value"]
    elif m >= dates[-1]:
        cum_m, value_m = rows[-1]["cumulative"], None
    else:
        i = max(k for k, f in enumerate(dates) if f < m)
        p, q = rows[i], rows[i + 1]
        frac = (m - dates[i]) / (dates[i + 1] - dates[i])
        cum_m = p["cumulative"] + (q["cumulative"] - p["cumulative"]) * frac
        # the counter value can only be estimated if it was not reset in that segment
        same_segment = q["kind"] == "reading" and not q["reset"] and not q["auto_reset"] or q["kind"] == "closing"
        value_m = p["value"] + (q["value"] - p["value"]) * frac if same_segment else None

    res, last = [], None
    for f, date in zip(rows, dates):
        f = dict(f)
        if date < m or (exact and date == m):
            if date == m:
                f.update(kind="entry" if not f["virtual"] else f["kind"], consumption=None, days=None)
            else:
                f["before_move_in"] = True
            f["cumulative"] = 0.0
            res.append(f)
            last = date
            continue
        if last is not None and last < m and not exact:
            # calculated point at the moment of the move-in
            res.append({**f, "id": None, "kind": "move_in", "virtual": True, "estimated": True,
                        "timestamp": iso(m), "value": value_m, "consumption": None, "days": None,
                        "reset": False, "auto_reset": False, "missing_closing": False, "note": "", "since": "", "cumulative": 0.0})
        if last is not None and last <= m:     # first segment after the move-in: counts only from that day
            f["since"] = iso(m)
            f["days"] = (date - m).total_seconds() / 86400
            f["consumption"] = 0.0 if f["kind"] == "period_start" else f["cumulative"] - cum_m
        f["cumulative"] = max(0.0, f["cumulative"] - cum_m)
        res.append(f)
        last = date
    return res


def read_meters(conn):
    res = []
    periods = read_periods(conn)
    current = period_of(periods, datetime.now())
    for m in conn.execute("SELECT id, name, sensor, unit, kind FROM meters ORDER BY name COLLATE NOCASE"):
        rows = calculate_consumption(conn, m["id"], periods)
        measured = [f for f in rows if not f["virtual"]]
        last = measured[-1] if measured else None
        res.append({**dict(m), "readings": len(measured), "last": last and {"value": last["value"], "timestamp": last["timestamp"]},
                    "cumulative": rows[-1]["cumulative"] if rows else 0,
                    "current_period": current["name"] if current and m["kind"] == "heating" else ""})
    return res


def meter_data(data, current=None):
    m = dict(current or {"sensor": "", "unit": "", "kind": "heating"})
    if "kind" in data:
        if data["kind"] not in METER_KINDS:
            abort(400, "err.invalid_data")
        # The kind is chosen when creating the meter; afterwards a water counter can only switch between hot and cold
        if current is None or (m["kind"] in WATER_KINDS and data["kind"] in WATER_KINDS):
            m["kind"] = data["kind"]
        elif data["kind"] != m["kind"]:
            abort(400, "err.invalid_data")
    if "name" in data:
        m["name"] = clean_text(data["name"], 40)
    if "sensor" in data:
        m["sensor"] = str(data["sensor"] or "")
    if "unit" in data:
        m["unit"] = clean_text(data["unit"], 15)
    if not m.get("name"):
        abort(400, "err.missing_name")
    return m


@blueprint.get("/api/meters")
def api_meters():
    with connection() as conn:
        return jsonify(read_meters(conn))


@blueprint.post("/api/meters")
def api_create_meter():
    m = meter_data(request_json())
    m["id"] = new_id("med_")
    with connection() as conn:
        insert(conn, "meters", m)
    return jsonify(m), 201


@blueprint.put("/api/meters/<id_>")
def api_edit_meter(id_):
    with connection() as conn:
        m = meter_data(request_json(), dict(find(conn, "meters", id_)))
        update(conn, "meters", m)
    return jsonify(m)


@blueprint.delete("/api/meters/<id_>")
def api_delete_meter(id_):
    with connection() as conn:
        delete(conn, "meters", id_)
        n = conn.execute("DELETE FROM meter_readings WHERE meter = ?", (id_,)).rowcount
        conn.execute("DELETE FROM period_closings WHERE meter = ?", (id_,))
    return jsonify(ok=True, deleted_readings=n)


def counter_value(value):
    number = to_number(value)
    if number is None or number < 0:
        abort(400, "err.invalid_reading")
    return number


@blueprint.get("/api/meter_readings")
def api_meter_readings():
    """All readings with calculated consumption (date filtering happens in the page)."""
    meter = request.args.get("meter", "")
    with connection() as conn:
        periods = read_periods(conn)
        ids = [meter] if meter else [r["id"] for r in conn.execute("SELECT id FROM meters")]
        return jsonify([f for m in ids for f in calculate_consumption(conn, m, periods)])


@blueprint.post("/api/meter_readings")
def api_create_meter_reading():
    data = request_json()
    meter, value = str(data.get("meter") or ""), counter_value(data.get("value"))
    date = normalize_date(data.get("timestamp")) or now()
    with connection() as conn:
        if conn.execute("SELECT 1 FROM meters WHERE id = ?", (meter,)).fetchone() is None:
            abort(400, "err.not_found")
        row = {"id": new_id(), "meter": meter, "timestamp": date, "value": value}
        insert(conn, "meter_readings", {**row, "reset": 1 if data.get("reset") else 0,
                                        "note": clean_text(data.get("note"), 200)}, replace=True)
    return jsonify(row), 201


@blueprint.put("/api/meter_readings/<id_>")
def api_edit_meter_reading(id_):
    data = request_json()
    with connection() as conn:
        v = dict(find(conn, "meter_readings", id_))
        if "value" in data:
            v["value"] = counter_value(data["value"])
        if "timestamp" in data:
            v["timestamp"] = normalize_date(data["timestamp"]) or abort(400, "err.invalid_date")
        if "reset" in data:
            v["reset"] = 1 if data["reset"] else 0
        if "note" in data:
            v["note"] = clean_text(data["note"], 200)
        update(conn, "meter_readings", v)
    return jsonify(v)


@blueprint.delete("/api/meter_readings/<id_>")
def api_delete_meter_reading(id_):
    with connection() as conn:
        delete(conn, "meter_readings", id_)
    return jsonify(ok=True)


def period_data(data, current=None):
    p = dict(current or {})
    if "name" in data:
        p["name"] = clean_text(data["name"], 40)
    for field in ("start_at", "end_at"):
        if field in data:
            p[field] = valid_day(data[field])
    if not p.get("name"):
        abort(400, "err.missing_name")
    if not p.get("start_at") or not p.get("end_at"):
        abort(400, "err.invalid_date")
    if p["end_at"] < p["start_at"]:
        abort(400, "err.period_dates")
    return p


def validate_overlap(conn, p):
    other = conn.execute("SELECT name FROM periods WHERE id != ? AND start_at <= ? AND end_at >= ?",
                       (p.get("id", ""), p["end_at"], p["start_at"])).fetchone()
    if other is not None:
        abort(409, "err.overlapping_period")


@blueprint.get("/api/periods")
def api_periods():
    with connection() as conn:
        return jsonify(periods=read_periods(conn),
                       closings=[dict(r) for r in conn.execute("SELECT * FROM period_closings")])


@blueprint.post("/api/periods")
def api_create_period():
    p = period_data(request_json())
    p["id"] = new_id("per_")
    with live.lock, connection() as conn:
        validate_overlap(conn, p)
        insert(conn, "periods", p)
    return jsonify(p), 201


@blueprint.put("/api/periods/<id_>")
def api_edit_period(id_):
    with live.lock, connection() as conn:
        p = period_data(request_json(), dict(find(conn, "periods", id_)))
        validate_overlap(conn, p)
        update(conn, "periods", p)
    return jsonify(p)


@blueprint.delete("/api/periods/<id_>")
def api_delete_period(id_):
    with connection() as conn:
        delete(conn, "periods", id_)
        conn.execute("DELETE FROM period_closings WHERE period = ?", (id_,))
        conn.execute("DELETE FROM period_bills WHERE period = ?", (id_,))
    return jsonify(ok=True)


@blueprint.put("/api/periods/<id_>/closings")
def api_period_closings(id_):
    """Final period values per meter: {"values": {"med_x": 1605, "med_y": ""}} ('' deletes)."""
    values = request_json().get("values") or {}
    if not isinstance(values, dict):
        abort(400, "err.invalid_data")
    with connection() as conn:
        find(conn, "periods", id_)
        for meter, value in values.items():
            if value in ("", None):
                conn.execute("DELETE FROM period_closings WHERE meter = ? AND period = ?", (meter, id_))
                continue
            insert(conn, "period_closings", {"meter": meter, "period": id_, "value": counter_value(value)}, replace=True)
    return jsonify(ok=True)


@blueprint.get("/api/consumption.csv")
def api_consumption_csv():
    since, until = requested_range()
    meter = request.args.get("meter", "")
    kinds = requested_set("kind")
    cfg, lang = read_config(), requested_lang()
    rows = []
    with connection() as conn:
        for m in read_meters(conn):
            if (meter and m["id"] != meter) or (kinds and m["kind"] not in kinds):
                continue
            for f in calculate_consumption(conn, m["id"]):
                if f["consumption"] is None or f["kind"] == "period_start" or f.get("before_move_in") or \
                        (since and f["timestamp"] < since) or (until and f["since"] > until):
                    continue
                rows.append({"meter": m["name"], "room": name_of(m["sensor"], cfg, lang) if m["sensor"] else "",
                              "unit": m["unit"], "since": f["since"], "until": f["timestamp"],
                              "days": round(f["days"], 2), "reading": f["value"], "consumption": round(f["consumption"], 3),
                              "consumption_per_day": round(f["consumption"] / f["days"], 3) if f["days"] else "",
                              "cumulative": round(f["cumulative"], 3),
                              "reset": csv_value("yes" if f["reset"] or f["auto_reset"] else "no", lang),
                              "kind": csv_value(f["kind"], lang), "period": f["period_name"]})
    return csv_response("consumption", ["meter", "room", "unit", "period", "since", "until", "days", "reading", "consumption",
                                     "consumption_per_day", "cumulative", "reset", "kind"], rows, lang)
