"""Readings that waited in the house until the connection with the server came back."""
import json
from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest

import app as panel

ROOM, PLUG = "0x01", "0x02"


@pytest.fixture(autouse=True)
def devices():
    with panel.connection() as conn:
        conn.execute("DELETE FROM readings")
        conn.execute("DELETE FROM power_readings")
        conn.execute("DELETE FROM plant_readings")
        conn.execute("DELETE FROM plants")
    panel.ieee_by_name.update(Room=ROOM, Plug=PLUG)
    yield
    for names in (panel.ieee_by_name, panel.latest, panel.plugs_latest, panel.plug_samples, panel.plants_latest):
        names.clear()


def ago(minutes):
    return (datetime.now() - timedelta(minutes=minutes)).isoformat(timespec="seconds")


def receive(name, seen, retain=False, **values):
    payload = json.dumps({**values, "last_seen": seen + "+01:00"})
    panel.on_message(None, None, SimpleNamespace(topic=f"zigbee2mqtt/{name}", payload=payload, retain=retain))


def stored(table="readings", value="temperature"):
    with panel.connection() as conn:
        return [tuple(r) for r in conn.execute(f"SELECT timestamp, {value} FROM {table} ORDER BY timestamp")]


def test_late_readings_keep_their_time():
    times = [ago(180), ago(120), ago(60)]
    for i, seen in enumerate(times):
        receive("Room", seen, temperature=20 + i)
    assert stored() == [(t, 20 + i) for i, t in enumerate(times)]
    assert panel.latest["Room"]["temperature"] == 22


def test_current_and_retained_readings_wait_for_the_interval():
    receive("Room", ago(0), temperature=20)
    receive("Room", ago(60), retain=True, temperature=20)
    assert stored() == []


def test_late_readings_before_the_list_of_devices():
    panel.ieee_by_name.clear()
    seen = ago(60)
    receive("Room", seen, temperature=20)
    assert stored() == []
    devices = [{"type": "EndDevice", "friendly_name": "Room", "ieee_address": ROOM}]
    panel.on_message(None, None, SimpleNamespace(topic="zigbee2mqtt/bridge/devices", payload=json.dumps(devices), retain=True))
    assert stored() == [(seen, 20)]
    assert panel.pending_late == []


def test_one_per_interval():
    for minutes in (64, 63, 62):
        receive("Room", ago(minutes), temperature=20)
    assert len(stored()) == 1


def test_replaces_the_copies_of_the_previous_value():
    old, seen = ago(100), ago(60)
    with panel.connection() as conn:
        conn.executemany("INSERT INTO readings (timestamp, sensor, temperature, last_reading) VALUES (?, ?, 18, ?)",
                         [(old, ROOM, old), (ago(80), ROOM, old), (ago(40), ROOM, old)])
    receive("Room", seen, temperature=21)
    assert [v for _, v in stored()] == [18, 18, 21]


def test_measured_in_the_second_of_a_save():
    seen = ago(60)
    with panel.connection() as conn:
        conn.execute("INSERT INTO readings (timestamp, sensor, temperature, last_reading) VALUES (?, ?, 18, ?)", (seen, ROOM, ago(90)))
    receive("Room", seen, temperature=21)
    assert stored() == [(seen, 21)]


def test_late_plug_does_not_count_in_the_current_mean():
    seen = ago(60)
    receive("Plug", seen, power=1500)
    receive("Plug", ago(0), power=10)
    assert stored("power_readings", "power") == [(seen, 1500)]
    assert panel.plug_samples["Plug"] == [10]


FLOWER = "AABBCCDDEEFF"


def receive_plant(received, **values):
    data = {"received": datetime.fromisoformat(received).astimezone().isoformat(), "topic": f"home/TheengsGateway/BTtoMQTT/{FLOWER}",
            "data": {"model_id": "HHCCJCY01HHCC", **values}}
    panel.on_message(None, None, SimpleNamespace(topic="home/plants/timed", payload=json.dumps(data), retain=False))


def slot(minutes):
    """A saving time (they are every 10 minutes) about that long ago"""
    moment = datetime.now() - timedelta(minutes=minutes)
    return moment.replace(minute=moment.minute // 10 * 10, second=0, microsecond=0)


def test_late_plant_values_of_an_interval_share_the_row(monkeypatch):
    monkeypatch.setattr(panel, "read_config", lambda: {"interval_minutes": 10})
    at = slot(60)
    receive_plant((at - timedelta(minutes=6)).isoformat(), moi=30)
    receive_plant((at - timedelta(minutes=2)).isoformat(), lux=500)
    receive_plant((at + timedelta(minutes=2)).isoformat(), moi=31)
    assert stored("plant_readings", "moisture, light") == [(at.isoformat(), 30, 500),
                                                          ((at + timedelta(minutes=10)).isoformat(), 31, None)]
    assert panel.plants_latest[FLOWER]["moisture"] == (31, (at + timedelta(minutes=2)).isoformat())


def test_current_plant_value_waits_for_the_interval():
    receive_plant(ago(0), moi=30)
    assert stored("plant_readings", "moisture") == []
    assert panel.plants_latest[FLOWER]["moisture"][0] == 30


def test_late_value_from_before_the_plant_had_the_sensor():
    with panel.connection() as conn:
        conn.execute("INSERT INTO plants (id, name, sensor, sensor_since) VALUES ('p', 'Ivy', ?, ?)", (FLOWER, ago(30)))
    receive_plant(ago(90), moi=30)
    assert len(stored("plant_readings", "moisture")) == 1
    assert FLOWER not in panel.plants_latest


def test_ignores_broken_messages():
    for payload in ("[]", "{}", '{"received": 5, "topic": "a", "data": {}}', '{"received": "2026-01-01T10:00:00", "topic": 5, "data": {"model_id": "HHCCJCY01", "moi": 1}}'):
        panel.on_message(None, None, SimpleNamespace(topic="home/plants/timed", payload=payload, retain=False))
    assert stored("plant_readings", "moisture") == []
