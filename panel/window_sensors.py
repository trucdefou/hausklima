"""Contact sensors (Zigbee) that open and close the window of their room by themselves."""
import sqlite3
import threading

from flask import Blueprint, abort, jsonify

from common import now, reporting, request_json
from config import OUTDOOR, name_of, read_config
from database import connection, fetch, find, marks, update
from live import live
from recorder import is_late, read_instantly
from windows import announce, finish_window, open_window_of, start_window

# A contact that moves back and forth while handling the window must not log several openings: a change counts if it
# lasts this long. It is stored with its real time.
SETTLE_SECONDS = 3
timers = {}   # room -> change waiting to settle

blueprint = Blueprint("window_sensors", __name__)


def is_contact(device):
    exposed = (device.get("definition") or {}).get("exposes") or []
    return any(e.get("name") == "contact" for e in exposed if isinstance(e, dict))


def register(devices):
    """Keeps the paired contact sensors, so they can be linked before they send anything, and forgets the removed ones."""
    paired = [d["ieee_address"] for d in devices]
    with reporting("Error storing the window sensors", sqlite3.Error), connection() as conn:
        conn.execute(f"DELETE FROM window_sensors WHERE id NOT IN ({marks(paired)})", paired)
        conn.executemany("INSERT OR IGNORE INTO window_sensors (id) VALUES (?)", [(d["ieee_address"],) for d in devices if is_contact(d)])


def on_contact(sensor, data, moment):
    """State sent by a sensor. Zigbee2MQTT: contact is true when closed."""
    is_open = int(not data["contact"])
    with reporting("Error storing the state of a window sensor", sqlite3.Error):
        with live.lock, connection() as conn:
            conn.execute("INSERT OR IGNORE INTO window_sensors (id) VALUES (?)", (sensor,))
            stored = find(conn, "window_sensors", sensor)
            if stored["last_reading"] and moment < stored["last_reading"]:
                return   # older than what is known
            changed = stored["is_open"] != is_open
            update(conn, "window_sensors", {
                "id": sensor, "is_open": is_open, "changed_at": moment if changed else stored["changed_at"],
                "last_reading": moment, "battery": data.get("battery"), "linkquality": data.get("linkquality")})
        live.mark_changed()
        if not stored["room"]:
            return
        if is_late(moment):   # it was waiting for the connection: what follows arrives at once, in order
            sync_room(stored["room"], moment)
        elif changed or stored["room"] not in timers:
            settle(stored["room"], moment)


def settle(room, moment):
    with live.lock:
        if room in timers:
            timers[room].cancel()
        timers[room] = timer = threading.Timer(SETTLE_SECONDS, settled, (room, moment))
        timer.daemon = True
        timer.start()


def settled(room, moment):
    with live.lock:
        timers.pop(room, None)
    with reporting("Error logging the window of a sensor"):
        sync_room(room, moment)


def sync_room(room, moment):
    """Opens or closes the window of a room according to its sensors. It is open if any of them is; a sensor that has
    not sent anything yet leaves it as it was."""
    with live.lock, connection() as conn:
        states = [r["is_open"] for r in conn.execute("SELECT is_open FROM window_sensors WHERE room = ?", (room,))]
        window = open_window_of(conn, room)
        if not window and any(states):
            last = conn.execute("SELECT MAX(end_at) AS t FROM windows WHERE sensor = ?", (room,)).fetchone()["t"]
            event, window = "opened", start_window(conn, room, max(moment, last or ""))
        elif window and states and all(s == 0 for s in states):
            event, window = "closed", finish_window(conn, window, moment)
        else:
            return
    announce(event, window)
    live.mark_changed()
    if not is_late(moment):
        read_instantly(window["end_at"] or window["start_at"])


def window_sensors():
    """Every contact sensor with its name, room ('' if it has none), state and connection."""
    states, names = live.connections(), live.names()
    return [{**r, "name": names.get(r["id"], ""), "is_open": None if r["is_open"] is None else bool(r["is_open"]), "connection": states.get(r["id"])}
            for r in fetch("SELECT * FROM window_sensors ORDER BY id")]


WINDOW_NAME = {"es": "Ventana", "en": "Window", "de": "Fenster"}


def window_sensor_names(cfg, lang="es"):
    names = live.names()
    return {r["id"]: names.get(r["id"]) or f"{WINDOW_NAME[lang]} · {name_of(r['room'], cfg, lang) if r['room'] else r['id'][-4:]}"
            for r in fetch("SELECT id, room FROM window_sensors")}


@blueprint.put("/api/window_sensors/<id_>")
def api_link_window_sensor(id_):
    """Links a sensor to a room or, with an empty one, unlinks it: the room goes back to the button."""
    room = str(request_json().get("room") or "")
    cfg = read_config()
    if room and (room == OUTDOOR or room not in set(cfg["rooms"]) | set(cfg["manual_sensors"]) | set(live.readings())):
        abort(400, "err.missing_room")
    with live.lock, connection() as conn:
        update(conn, "window_sensors", {"id": id_, "room": room})
    live.mark_changed()
    if room:
        sync_room(room, now())
    return jsonify(ok=True)
