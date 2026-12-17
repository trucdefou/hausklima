"""Contact sensors that open and close the window of their room."""
import json
from types import SimpleNamespace

import pytest

import listener
import window_sensors
import windows
from common import minutes_ago, now
from config import read_config, save_config
from database import connection, fetch
from live import live

ROOM, CONTACT, OTHER = "0xroom", "0xcontact", "0xother"


@pytest.fixture(autouse=True)
def house(monkeypatch):
    with connection() as conn:
        for table in ("change_log", "thermostats", "windows", "window_sensors"):
            conn.execute(f"DELETE FROM {table}")
    cfg = read_config()
    cfg["rooms"][ROOM] = "Bath"
    save_config(cfg)
    events = []
    monkeypatch.setattr(windows, "notify_window", lambda event, v: events.append(event))
    monkeypatch.setattr(window_sensors, "read_instantly", lambda moment: None)
    monkeypatch.setattr(window_sensors, "settle", window_sensors.sync_room)   # without waiting
    contact = {"definition": {"exposes": [{"name": "battery"}, {"name": "contact"}]}}
    send("bridge/devices", [{"friendly_name": "Contact", "ieee_address": CONTACT, **contact},
                            {"friendly_name": "Other", "ieee_address": OTHER, **contact},
                            {"friendly_name": "Room", "ieee_address": ROOM, "definition": None}])
    yield events
    live.ieee_by_name.clear()
    cfg["rooms"].pop(ROOM)
    save_config(cfg)


def send(topic, data):
    listener.on_message(None, None, SimpleNamespace(topic="zigbee2mqtt/" + topic, payload=json.dumps(data), retain=False))


def contact(closed, moment=None, name="Contact"):
    send(name, {"contact": closed, "battery": 100, "linkquality": 90, "last_seen": moment or now()})


def link(client, sensor=CONTACT, room=ROOM):
    return client.put(f"/api/window_sensors/{sensor}", json={"room": room})


def logged():
    return fetch("SELECT start_at, end_at FROM windows WHERE sensor = ? ORDER BY start_at", (ROOM,))


def room_state(client):
    return next(s for s in client.get("/api/state").json["sensors"] if s["id"] == ROOM)


def test_opens_and_closes_the_window_and_the_thermostat(admin, house):
    admin.post("/api/thermostats", json={"sensor": ROOM, "level": 3, "timestamp": minutes_ago(60)})
    assert link(admin).status_code == 200
    contact(closed=False)
    state = room_state(admin)
    assert state["window_sensor"] and state["open_window"] and state["thermostat"]["level"] == 0
    contact(closed=False)   # it repeats its state from time to time
    contact(closed=True)
    assert [bool(w["end_at"]) for w in logged()] == [True] and house == ["opened", "closed"]
    assert room_state(admin)["thermostat"]["level"] == 3


def test_without_a_room_it_only_shows_its_state(admin):
    contact(closed=False)
    sensors = {s["id"]: s for s in admin.get("/api/state").json["window_sensors"]}
    assert sensors.keys() == {CONTACT, OTHER} and sensors[CONTACT]["is_open"] is True and sensors[OTHER]["is_open"] is None
    assert not logged()


def test_linking_takes_the_state_of_the_sensor(admin):
    contact(closed=False)
    link(admin)
    assert room_state(admin)["open_window"]


def test_the_button_stops_working_until_it_is_unlinked(admin):
    link(admin)
    assert admin.post("/api/windows", json={"sensor": ROOM}).status_code == 409
    contact(closed=False)
    window = room_state(admin)["open_window"]["id"]
    assert admin.post(f"/api/windows/{window}/close").status_code == 409
    assert admin.put(f"/api/windows/{window}", json={"note": "hot"}).status_code == 200
    link(admin, room="")
    assert admin.post(f"/api/windows/{window}/close").status_code == 200


def test_several_sensors_in_a_room(admin):
    link(admin), link(admin, OTHER)
    contact(closed=False), contact(closed=False, name="Other")
    contact(closed=True)
    assert room_state(admin)["open_window"]
    contact(closed=True, name="Other")
    assert not room_state(admin)["open_window"] and len(logged()) == 1


def test_late_messages_keep_their_time(admin):
    link(admin)
    opened, closed = minutes_ago(90), minutes_ago(80)
    contact(closed=False, moment=opened)
    contact(closed=True, moment=closed)
    contact(closed=False, moment=opened)   # an older one, again
    assert logged() == [{"start_at": opened, "end_at": closed}]


def test_a_contact_that_trembles_is_one_opening(admin, monkeypatch):
    monkeypatch.undo()
    monkeypatch.setattr(windows, "notify_window", lambda *args: None)
    monkeypatch.setattr(window_sensors, "SETTLE_SECONDS", 0.2)
    link(admin)
    for closed in (False, True, False, True, False):
        contact(closed)
    assert not logged()
    window_sensors.timers[ROOM].join()
    assert len(logged()) == 1 and logged()[0]["end_at"] is None


def test_a_removed_sensor_gives_the_button_back(admin):
    link(admin)
    send("bridge/devices", [{"friendly_name": "Room", "ieee_address": ROOM}])
    assert not room_state(admin)["window_sensor"]


def test_only_administrators_link(viewer, admin):
    assert link(viewer).status_code == 403
    assert link(admin, room="0xunknown").status_code == 400 and link(admin, sensor="0xnone").status_code == 404


def test_name_given_in_zigbee2mqtt(admin):
    def name():
        return next(s["name"] for s in admin.get("/api/state").json["window_sensors"] if s["id"] == CONTACT)
    assert name() == "Contact"
    version = live.version
    send("bridge/devices", [{"friendly_name": "Window 1", "ieee_address": CONTACT}])
    assert name() == "Window 1" and live.version > version
    send("bridge/devices", [{"friendly_name": CONTACT, "ieee_address": CONTACT}])
    assert name() == ""   # it was not given any
