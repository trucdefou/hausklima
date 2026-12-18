"""Home data, annual heating bill and energy per period."""
from datetime import datetime

from flask import Blueprint, abort, jsonify

from common import request_json, to_number
from config import HEIZ_SOURCES, read_config, save_config
from consumption import calculate_consumption, period_limits, read_periods
from database import connection, insert
from live import live

BILL_COLUMNS = ("kwh_home", "units_home", "kwh_building", "units_building", "price_kwh", "paid")

blueprint = Blueprint("energy", __name__)


def heating_meters(conn):
    return [dict(m) for m in conn.execute("SELECT id, name FROM meters WHERE kind = 'heating' ORDER BY name COLLATE NOCASE")]


def read_bills(conn):
    return {r["period"]: dict(r) for r in conn.execute("SELECT * FROM period_bills")}


def positive(value):
    """Number greater than 0, or None if the field was left empty."""
    if value in ("", None):
        return None
    n = to_number(value)
    if n is None or n <= 0:
        abort(400, "err.home")
    return n


@blueprint.get("/api/home")
def api_home():
    with connection() as conn:
        return jsonify(home=read_config()["home"], periods=read_periods(conn), meters=heating_meters(conn),
                       bills=read_bills(conn))


@blueprint.put("/api/home")
def api_save_home():
    data = request_json()
    m2_meters = data.get("m2_meters") or {}
    bills = data.get("bills") or {}
    if not isinstance(m2_meters, dict) or not isinstance(bills, dict):
        abort(400, "err.invalid_data")
    people = to_number(data.get("people"), int)
    if data.get("people") not in ("", None) and (people is None or not 1 <= people <= 20):
        abort(400, "err.home")
    energy = data.get("energy") or None
    if energy is not None and energy not in HEIZ_SOURCES:
        abort(400, "err.home")
    home = {"is_apartment": bool(data.get("is_apartment")), "m2_total": positive(data.get("m2_total")),
                "m2_building": positive(data.get("m2_building")),
                "m2_meters": {str(k): positive(v) for k, v in m2_meters.items() if v not in ("", None)},
                "people": people, "energy": energy}
    bills = {str(p): {c: positive((f or {}).get(c)) for c in BILL_COLUMNS} for p, f in bills.items()}
    with live.lock, connection() as conn:
        if not bills.keys() <= {p["id"] for p in read_periods(conn)}:
            abort(400, "err.invalid_data")
        for period, bill in bills.items():
            if any(v is not None for v in bill.values()):
                insert(conn, "period_bills", {"period": period, **bill}, replace=True)
            else:
                conn.execute("DELETE FROM period_bills WHERE period = ?", (period,))
        cfg = read_config()
        cfg["home"] = home
        save_config(cfg)
    return jsonify(ok=True)


def units_by_period(conn, meters, periods):
    """{period: {meter: units}} counting only since the move-in."""
    res = {p["id"]: {} for p in periods}
    for m in meters:
        for f in calculate_consumption(conn, m["id"], periods):
            if f["period"] in res and f["consumption"] and not f.get("before_move_in"):
                res[f["period"]][m["id"]] = res[f["period"]].get(m["id"], 0) + f["consumption"]
    return res


def per_m2(kwh, m2, hours):
    if kwh is None or not m2:
        return {"kwh_m2": None, "w_m2": None}
    return {"kwh_m2": kwh / m2, "w_m2": kwh * 1000 / m2 / hours if hours else None}


class UnitValue:
    """kWh of each meter unit. The annual bill tells it; a period without a bill (e.g. the current one) uses the weighted
    average of the previous bills (accumulated kWh / units). For an apartment the building totals are preferred for that
    average: they cover full years, while the home may have a partial year because of the move-in."""

    def __init__(self, is_apartment):
        self.is_apartment = is_apartment
        self.kwh = self.units = 0.0

    def of(self, bill, units):
        """(kWh per unit or None, 'home' / 'building' / None if it is estimated) of the next period."""
        building = self.is_apartment and bill.get("kwh_building") and bill.get("units_building")
        units = bill.get("units_home") or units
        if bill.get("kwh_home") and units:
            factor, source = bill["kwh_home"] / units, "home"
        elif building:
            factor, source = bill["kwh_building"] / bill["units_building"], "building"
        else:
            return (self.kwh / self.units if self.units else None), None
        self.kwh += bill["kwh_building"] if building else factor * units
        self.units += bill["units_building"] if building else units
        return factor, source


@blueprint.get("/api/energy")
def api_energy():
    """Energy per period. Meter units are not kWh: see UnitValue."""
    cfg = read_config()
    home = cfg["home"]
    m2_meters, is_apt = home["m2_meters"], home["is_apartment"]
    with connection() as conn:
        periods, meters, bills = read_periods(conn), heating_meters(conn), read_bills(conn)
        units = units_by_period(conn, meters, periods)
    m2_home = home["m2_total"] or sum(v for k, v in m2_meters.items() if any(m["id"] == k for m in meters)) or None
    now_dt = datetime.now()
    move_in = datetime.fromisoformat(cfg["move_in_date"]) if cfg["move_in_date"] else None
    unit_value, price, rows = UnitValue(is_apt), None, []
    for p in periods:
        start, end_at = period_limits(p)
        if start > now_dt:
            continue
        bill, own_units = bills.get(p["id"], {}), units[p["id"]]
        total = sum(own_units.values())
        factor, source = unit_value.of(bill, total)
        price = bill.get("price_kwh") or price   # without its own, the one of the previous bill
        hours = max((min(end_at, now_dt) - max(start, move_in or start)).total_seconds() / 3600, 0)
        before_move_in = bool(move_in and end_at < move_in)      # no own consumption; building data does exist
        partial = bool(move_in and start < move_in <= end_at)
        kwh = bill["kwh_home"] if source == "home" else total * factor if factor and not before_move_in else None
        in_home = per_m2(kwh, m2_home, hours)
        building = None
        if is_apt and bill.get("kwh_building"):
            building = {"kwh": bill["kwh_building"], **per_m2(bill["kwh_building"], home["m2_building"], hours)}
            # With a mid-period move-in, the home counts only part and the building the full year
            if in_home["kwh_m2"] and building["kwh_m2"] and not partial:
                building["difference"] = (in_home["kwh_m2"] / building["kwh_m2"] - 1) * 100
        per_meter = {}
        for m in meters:
            used = own_units.get(m["id"], 0)
            meter_kwh = used * factor if factor else None
            per_meter[m["id"]] = {"units": used, "kwh": meter_kwh, **per_m2(meter_kwh, m2_meters.get(m["id"]), hours)}
        rows.append({**p, "units": total, "billed_units": bill.get("units_home"), "factor": factor, "source": source,
                     "estimated": source is None, "kwh": kwh, **in_home, "building": building,
                     "price": price, "price_estimated": bool(price) and not bill.get("price_kwh"),
                     "cost": kwh * price if kwh is not None and price else None, "paid": bill.get("paid"),
                     "hours": hours, "in_progress": end_at >= now_dt, "partial_move_in": partial, "per_meter": per_meter})
    return jsonify(is_apartment=is_apt, energy=home.get("energy"), m2_home=m2_home, m2_building=home["m2_building"], periods=rows,
                   meters=[{**m, "m2": m2_meters.get(m["id"])} for m in meters])
