"""Temperature dashboard.

- Listens to Zigbee2MQTT sensors over MQTT.
- Listens to Mi Flora plant sensors (Bluetooth LE) decoded by Theengs Gateway over MQTT.
- Stores readings (and the outdoor temperature) in SQLite (data/climate.db) every N minutes (configurable).
- Logs window openings in the same database.
- CSV files are generated when downloaded.
- Serves the dashboard web UI, with its users, and authorizes the agents that use the MCP server.

This file puts the parts together and starts them; each part has its own routes."""
import gzip
import os
import secrets
import threading
from datetime import timedelta

from flask import Flask, jsonify, request, send_from_directory
from flask.sessions import SecureCookieSessionInterface
from waitress import serve
from werkzeug.exceptions import HTTPException

import access
import auth
import change_log
import consumption
import electricity
import energy
import exports
import floorplan
import internal_api
import listener
import manual_sensors
import metrics
import oauth_web
import plants
import recorder
import rooms
import settings
import telegram_notify
import thermostats
import weather
import window_sensors
import windows
from common import DATA_DIR
from database import DB_PATH, init_db
from migrations import migrate_csv, migrate_legacy_storage

PORT = int(os.environ.get("PORT", "8000"))
COMPRESSED_TYPES = {"text/html", "text/css", "text/csv", "text/javascript", "application/javascript", "application/json", "image/svg+xml"}
COMPRESS_FROM_BYTES = 1000

app = Flask(__name__, static_folder="static")


def secret_key():
    """Key used to sign session cookies; generated once and stored in /data."""
    path = os.path.join(DATA_DIR, ".session_key")
    legacy_path = os.path.join(DATA_DIR, ".clave_sesion")
    if os.path.exists(legacy_path) and not os.path.exists(path):
        os.replace(legacy_path, path)
    try:
        with open(path, "rb") as f:
            return f.read()
    except FileNotFoundError:
        os.makedirs(DATA_DIR, exist_ok=True)
        key = secrets.token_bytes(32)
        with open(path, "wb") as f:
            f.write(key)
        os.chmod(path, 0o600)
        return key


class ProtocolAwareSession(SecureCookieSessionInterface):
    """'Secure' cookie when accessed over HTTPS (Cloudflare tunnel); no Secure flag on the local HTTP network."""

    def get_cookie_secure(self, app):
        return request.is_secure


app.session_interface = ProtocolAwareSession()
app.secret_key = secret_key()
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    PERMANENT_SESSION_LIFETIME=timedelta(days=180),
)
auth.init(DATA_DIR, os.environ.get("PANEL_PASSWORD", ""))
internal_api.climate_db = DB_PATH
for module in (access, rooms, manual_sensors, windows, thermostats, change_log, metrics, plants, electricity, consumption,
               energy, weather, window_sensors, exports, floorplan, settings, oauth_web, internal_api):
    app.register_blueprint(module.blueprint)


@app.after_request
def compress(response):
    """Sends pages, scripts and data compressed. Not what must not be stored: those answers carry secrets, and the size
    of a compressed answer gives hints about its content."""
    response.vary.add("Accept-Encoding")
    if (response.status_code != 200 or request.method == "HEAD" or response.content_encoding
            or response.cache_control.no_store or response.mimetype not in COMPRESSED_TYPES
            or not request.accept_encodings["gzip"] or (response.content_length or 0) < COMPRESS_FROM_BYTES):
        return response
    response.direct_passthrough = False   # files are sent without reading them unless told otherwise
    response.set_data(gzip.compress(response.get_data(), 5))
    response.content_encoding = "gzip"
    return response


@app.errorhandler(HTTPException)
def error_json(e):
    return jsonify(error=e.description), e.code


@app.get("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.get("/favicon.ico")
def favicon():
    return send_from_directory(app.static_folder, "favicon.svg", mimetype="image/svg+xml")


def main():
    os.makedirs(DATA_DIR, exist_ok=True)
    migrate_legacy_storage()
    init_db()
    migrate_csv()
    plants.restore_plants_latest()
    listener.start()
    telegram_notify.start()
    for loop in (recorder.save_loop, recorder.alert_loop, weather.weather_loop):
        threading.Thread(target=loop, daemon=True).start()
    print(f"Dashboard on port {PORT}", flush=True)
    # cloudflared adds X-Forwarded-Proto: https; waitress uses it to know the visit came over HTTPS.
    # Only that header is trusted (it solely decides whether the cookie carries the Secure flag).
    serve(app, host="0.0.0.0", port=PORT, threads=8, trusted_proxy="*",
          trusted_proxy_headers={"x-forwarded-proto"}, trusted_proxy_count=1)


if __name__ == "__main__":
    main()
