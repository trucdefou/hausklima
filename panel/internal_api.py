"""What the MCP server needs from the dashboard, besides the normal read-only API.

Requests carry the key MCP_INTERNAL_KEY (.env), shared by both containers. With it only the GET routes in READ_PATHS
and the routes of this file can be used.
"""
import hmac
import os
import sqlite3
import threading
import time

from flask import Blueprint, jsonify, request

import auth

KEY = os.environ.get("MCP_INTERNAL_KEY", "")
HEADER = "X-Internal-Key"
READ_PATHS = {"/api/state", "/api/temperatures", "/api/windows", "/api/thermostats", "/api/outages", "/api/plant_readings",
              "/api/power_readings", "/api/tariffs", "/api/metrics", "/api/home", "/api/energy", "/api/daily_weather",
              "/api/meters", "/api/meter_readings", "/api/periods", "/api/floorplan/summary"}

SQL_SECONDS = 5
SQL_MAX_ROWS = 1000
SQL_MAX_CHARS = 400_000         # size of the answer
SQL_MAX_VALUE = 1_000_000       # bytes of a single value, so that functions such as zeroblob() can't fill the memory
SQL_ACTIONS = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION, sqlite3.SQLITE_RECURSIVE}

PRIVATE_TABLES = {"change_log"}   # names of the users and what each one did

blueprint = Blueprint("internal", __name__)
sql_slots = threading.BoundedSemaphore(2)   # long queries must not take every thread of the web server
climate_db = None                           # path of climate.db, set by app.py


def has_key():
    return bool(KEY) and hmac.compare_digest(request.headers.get(HEADER, "").encode(), KEY.encode())


def allowed():
    return (request.method == "GET" and request.path in READ_PATHS) or request.path.startswith("/internal/")


@blueprint.post("/internal/introspect")
def introspect():
    data = auth.introspect(str((request.get_json(silent=True) or {}).get("token") or ""))
    return jsonify({"active": True, **data} if data else {"active": False})


@blueprint.post("/internal/agent_log")
def agent_log():
    data = request.get_json(silent=True) or {}
    auth.log_agent(str(data.get("token") or ""), data.get("tool"), data.get("arguments"), data.get("ok"))
    return jsonify(ok=True)


def open_read_only():
    conn = sqlite3.connect(f"file:{climate_db}?mode=ro", uri=True, timeout=5)
    conn.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, SQL_MAX_VALUE)
    # Only SELECT: no writes, no ATTACH (it would open other files) and no PRAGMA
    conn.set_authorizer(lambda action, arg1, arg2, *_: sqlite3.SQLITE_OK if action in SQL_ACTIONS and
                        not (action == sqlite3.SQLITE_READ and str(arg1).lower() in PRIVATE_TABLES) and
                        not (action == sqlite3.SQLITE_FUNCTION and arg2 == "load_extension") else sqlite3.SQLITE_DENY)
    deadline = time.monotonic() + SQL_SECONDS
    conn.set_progress_handler(lambda: time.monotonic() > deadline, 10_000)
    return conn


def plain(value):
    return f"<{len(value)} bytes>" if isinstance(value, bytes) else value


@blueprint.post("/internal/sql")
def sql():
    query = str((request.get_json(silent=True) or {}).get("query") or "")
    if not sql_slots.acquire(timeout=SQL_SECONDS):
        return jsonify(error="Too many queries at the same time, try again"), 429
    try:
        conn = open_read_only()
        try:
            cur = conn.execute(query)
            columns = [c[0] for c in cur.description or []]
            rows, size, truncated = [], 0, False
            for row in cur:
                row = [plain(v) for v in row]
                size += sum(len(str(v)) + 4 for v in row)
                if len(rows) >= SQL_MAX_ROWS or size > SQL_MAX_CHARS:
                    truncated = True
                    break
                rows.append(row)
        finally:
            conn.close()
    except (sqlite3.Error, sqlite3.Warning, ValueError) as e:
        message = f"The query took more than {SQL_SECONDS} seconds" if "interrupted" in str(e) else str(e)
        return jsonify(error=message), 400
    finally:
        sql_slots.release()
    return jsonify(columns=columns, rows=rows, truncated=truncated)


@blueprint.get("/internal/schema")
def schema():
    conn = open_read_only()
    try:
        tables = conn.execute("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name").fetchall()
        return jsonify([sql for name, sql in tables if sql and name not in PRIVATE_TABLES])
    finally:
        conn.close()
