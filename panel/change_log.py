"""Who changed the thermostats and windows."""
import json

from flask import Blueprint, g, has_request_context, jsonify, request

from common import now, requested_range
from database import fetch, insert, where

blueprint = Blueprint("change_log", __name__)


def log_change(conn, entity, action, sensor, old=None, new=None):
    """Records who makes a change, in the same transaction as the change."""
    user = g.get("user") if has_request_context() else None
    insert(conn, "change_log", {"timestamp": now(), "username": user["username"] if user else "", "entity": entity,
                                "action": action, "sensor": sensor, "old_value": json.dumps(old or {}, ensure_ascii=False),
                                "new_value": json.dumps(new or {}, ensure_ascii=False)})


CHANGE_LOG_MAX = 1000


@blueprint.get("/api/change_log")
def api_change_log():
    """Who changed the thermostats and windows, newest first."""
    since, until = requested_range()
    condition, params = where(("timestamp >= ?", since), ("timestamp <= ?", until), ("sensor = ?", request.args.get("sensor")))
    changes = fetch(f"SELECT * FROM change_log{condition} ORDER BY id DESC LIMIT {CHANGE_LOG_MAX}", params)
    return jsonify([{**r, "old_value": json.loads(r["old_value"]), "new_value": json.loads(r["new_value"])} for r in changes])