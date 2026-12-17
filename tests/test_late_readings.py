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
    panel.ieee_by_name.update(Room=ROOM, Plug=PLUG)
    yield
    for names in (panel.ieee_by_name, panel.latest, panel.plugs_latest, panel.plug_samples):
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


def test_late_plug_does_not_count_in_the_current_mean():
    seen = ago(60)
    receive("Plug", seen, power=1500)
    receive("Plug", ago(0), power=10)
    assert stored("power_readings", "power") == [(seen, 1500)]
    assert panel.plug_samples["Plug"] == [10]
