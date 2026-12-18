"""Messages received over MQTT: Zigbee2MQTT (rooms and plugs) and Theengs Gateway (Mi Flora plant sensors)."""
import json
import os
import sqlite3
from contextlib import suppress
from datetime import datetime

import paho.mqtt.client as mqtt

import broker
from common import iso, new_id, now, reporting, without_zone
from database import PLUG_COLS, connection, insert, marks
from live import live
from plants import read_plant_entities
from recorder import is_late, store_late, store_late_plant
from window_sensors import on_contact, register
from windows import publish_open_windows

MQTT_HOST = os.environ.get("MQTT_HOST", "mosquitto")
MQTT_PORT = int(os.environ.get("MQTT_PORT", "1883"))
# With a fixed name, the broker keeps for the dashboard the messages that arrive while it is stopped
MQTT_CLIENT_ID = os.environ.get("MQTT_CLIENT_ID", "")
BASE_TOPIC = os.environ.get("BASE_TOPIC", "zigbee2mqtt")
# Theengs Gateway publishes every decoded BLE device under <PLANT_TOPIC>/<MAC without colons>
PLANT_TOPIC = os.environ.get("PLANT_TOPIC", "home/TheengsGateway/BTtoMQTT")
# The same messages with the time they were received in the house, when the dashboard runs on a server (plant-times in
# docker-compose.house.yml): {"received": ..., "topic": <original topic>, "data": <original message>}
TIMED_PLANT_TOPIC = os.environ.get("TIMED_PLANT_TOPIC", "home/plants/timed")
# Theengs Decoder key mapped to our column. Each BLE advertisement carries only some of them.
PLANT_KEYS = {"moi": "moisture", "lux": "light", "fer": "conductivity", "tempc": "temperature", "batt": "battery", "rssi": "rssi"}
PLUG_KEYS = ("power", "voltage", "current", "energy_today", "energy_yesterday", "energy_month", "state", "linkquality")
PLANT_MODELS = ("HHCCJCY01",)   # Xiaomi Flower Care / Mi Flora ("HHCCJCY01HHCC" in Theengs)
DEVICES_TOPIC = f"{BASE_TOPIC}/bridge/devices"
AVAILABILITY = "/availability"


def on_connect(client, userdata, flags, reason_code, properties):
    print(f"Connected to MQTT ({reason_code})", flush=True)
    client.subscribe([(topic, 1) for topic in (DEVICES_TOPIC, f"{BASE_TOPIC}/+", f"{BASE_TOPIC}/+{AVAILABILITY}",
                                               f"{PLANT_TOPIC}/+", TIMED_PLANT_TOPIC)])
    publish_open_windows()


def on_message(client, userdata, msg):
    """Hands every message to the function of its topic."""
    try:
        data = json.loads(msg.payload)
    except ValueError:
        return
    if msg.topic.startswith(PLANT_TOPIC + "/"):
        on_plant_message(msg.topic, data)
    elif msg.topic == TIMED_PLANT_TOPIC:
        on_timed_plant_message(data)
    elif msg.topic == DEVICES_TOPIC:
        if isinstance(data, list):
            on_devices(data)
    elif isinstance(data, dict):
        name = msg.topic[len(BASE_TOPIC) + 1:].removesuffix(AVAILABILITY)
        if name == "bridge":
            return
        if msg.topic.endswith(AVAILABILITY):
            if data.get("state") in ("online", "offline"):
                update_connection_state(name, data["state"])
        elif isinstance(data.get("power"), (int, float)):
            on_plug_message(name, data, msg.retain)
        elif "temperature" in data:
            on_room_message(name, data, msg.retain)
        elif isinstance(data.get("contact"), bool):
            on_contact_message(name, data)


def reading_time(data):
    """Time at which Zigbee2MQTT received the reading (last_seen). Without it, retained and
    republished messages would look freshly arrived even if the sensor has not transmitted for hours."""
    try:
        return without_zone(data["last_seen"])
    except (KeyError, TypeError, ValueError):
        return now()


# ---------- rooms and plugs (Zigbee2MQTT) ----------

def on_room_message(name, data, retained):
    reading = {**{k: data.get(k) for k in ("temperature", "humidity", "battery", "linkquality")},
               "last_reading": reading_time(data)}
    with live.lock:
        if live.is_removed(name):
            return
        live.latest[name] = reading
    if not retained:
        store_late("readings", "sensor", name, reading)
    live.mark_changed()


def on_plug_message(name, data, retained):
    """Keeps the latest report of a smart plug and its power, to store the mean and the peak of the interval."""
    values = {k: data.get(k) for k in PLUG_KEYS}
    reading = {**{c: values[c] for c in PLUG_COLS if c in values}, "power_max": values["power"], "last_reading": reading_time(data)}
    late = not retained and store_late("power_readings", "plug", name, reading)
    with live.lock:
        if live.is_removed(name):
            return
        previous = live.plugs_latest.get(name, {})
        live.plugs_latest[name] = {**values, "last_reading": reading["last_reading"]}
        if not late:
            live.plug_samples.setdefault(name, []).append(values["power"])
    # Plugs report every few seconds: the browser is only told when something other than the signal changed
    if any(previous.get(k) != v for k, v in values.items() if k != "linkquality"):
        live.mark_changed()


def on_contact_message(name, data):
    with live.lock:
        if live.is_removed(name):
            return
        sensor = live.ieee_by_name.get(name)
        if sensor is None:   # the list of devices has not arrived yet
            live.pending_contacts.append((name, data))
            return
    on_contact(sensor, data, reading_time(data))


def on_devices(devices):
    """List of paired devices: forgets the removed ones and goes on with what was waiting for their addresses."""
    with live.lock:
        live.ieee_by_name.clear()
        live.ieee_by_name.update({d["friendly_name"]: d["ieee_address"] for d in devices if d.get("type") != "Coordinator"})
        for values in (live.latest, live.plugs_latest, live.plug_samples):
            for name in values.keys() - live.ieee_by_name.keys():
                del values[name]
        states, live.pending_connection = live.pending_connection, {}
        late, live.pending_late = live.pending_late, []
        contacts, live.pending_contacts = live.pending_contacts, []
    if live.ieee_by_name:
        for reading in late:
            store_late(*reading)
        register(devices)
        for name, data in contacts:
            on_contact_message(name, data)
    for name, state in states.items():
        update_connection_state(name, state)
    close_outages_of_removed()
    live.mark_changed()   # a device may have a new name


def update_connection_state(name, state):
    """Opens an outage when the sensor goes offline and closes it when it comes back online.

    It is idempotent: the retained state received when the panel restarts does not duplicate outages."""
    with live.lock:
        ieee = live.ieee_by_name.get(name)
        if ieee is None:
            live.pending_connection[name] = state
            return
        live.sensor_connection[ieee] = state
        reading = live.latest.get(name, {})
    live.mark_changed()
    with reporting(f"Error logging the outage of {name}", sqlite3.Error), connection() as conn:
        if state == "online":
            conn.execute("UPDATE sensor_outages SET until = ? WHERE sensor = ? AND until IS NULL", (now(), ieee))
        elif not conn.execute("SELECT 1 FROM sensor_outages WHERE sensor = ? AND until IS NULL", (ieee,)).fetchone():
            open_outage(conn, ieee, reading)


def open_outage(conn, ieee, reading):
    previous = conn.execute("SELECT last_reading, linkquality FROM readings WHERE sensor = ? AND last_reading IS NOT NULL "
                            "ORDER BY timestamp DESC LIMIT 1", (ieee,)).fetchone() or {"last_reading": None, "linkquality": None}
    last = reading.get("last_reading") or previous["last_reading"]
    insert(conn, "sensor_outages", {"id": new_id(), "sensor": ieee, "since": now(), "last_reading": last,
                                    "linkquality": reading.get("linkquality") or previous["linkquality"]})
    # Until the outage is detected the last value kept being stored with a new time: those copies are not measurements.
    # The first row of that reading is the real datum and is kept.
    conn.execute("DELETE FROM readings WHERE sensor = ? AND last_reading = ? AND timestamp > "
                 "(SELECT MIN(timestamp) FROM readings WHERE sensor = ? AND last_reading = ?)", (ieee, last, ieee, last))


def close_outages_of_removed():
    """A device removed from Zigbee2MQTT will never send 'online' again: its alert must not stay forever."""
    known = live.addresses()
    if known:
        with reporting("Error closing outages", sqlite3.Error), connection() as conn:
            conn.execute(f"UPDATE sensor_outages SET until = ? WHERE until IS NULL AND sensor NOT IN ({marks(known)})",
                         [now(), *known])


# ---------- plants (Theengs Gateway) ----------

def on_timed_plant_message(data):
    with suppress(KeyError, TypeError, ValueError, AttributeError):   # not a message of the house
        received = iso(datetime.fromisoformat(data["received"]).astimezone().replace(tzinfo=None))
        on_plant_message(data["topic"], data["data"], min(received, now()))


def on_plant_message(topic, data, received=None):
    """Merges a Theengs Gateway advertisement into the latest values of that Mi Flora. received: when it reached the
    house, if it is known; otherwise, now."""
    if not isinstance(data, dict) or not str(data.get("model_id", "")).startswith(PLANT_MODELS):
        return
    plant = topic.rsplit("/", 1)[-1].upper()
    values = {col: data[key] for key, col in PLANT_KEYS.items() if isinstance(data.get(key), (int, float))}
    if not values:
        return
    received = received or now()
    if is_late(received):
        store_late_plant(plant, values, received)
        if any(p["sensor"] == plant and received < p["sensor_since"] for p in read_plant_entities()):
            return   # measured before the current plant had the sensor
    with live.lock:
        fields = live.plants_latest.setdefault(plant, {})
        fields.update({col: (value, received) for col, value in values.items() if col not in fields or fields[col][1] <= received})
    live.mark_changed()


def start():
    broker.client = client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=MQTT_CLIENT_ID or new_id("panel-"),
                                         clean_session=not MQTT_CLIENT_ID)
    client.reconnect_delay_set(1, 30)
    client.on_connect = on_connect
    client.on_message = on_message
    client.connect_async(MQTT_HOST, MQTT_PORT)
    client.loop_start()
