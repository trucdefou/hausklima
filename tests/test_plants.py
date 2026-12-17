"""The history of each plant when its sensor moves to another one."""
import csv
import io
import zipfile

import pytest

import plants
from database import connection
from database import init_db

SENSOR = "AABBCCDDEEFF"


@pytest.fixture
def clock(monkeypatch):
    """Sets the time of the dashboard, which starts without plants."""
    with connection() as conn:
        for table in ("plants", "plant_assignments", "plant_readings"):
            conn.execute(f"DELETE FROM {table}")
    return lambda time: monkeypatch.setattr(plants, "now", lambda: time)


def store(*days):
    with connection() as conn:
        conn.executemany("INSERT INTO plant_readings (timestamp, sensor, moisture) VALUES (?, ?, ?)",
                         [(f"2026-01-{day:02}T12:00:00", SENSOR, day) for day in days])


def create(admin, name, sensor=""):
    return admin.post("/api/plants", json={"name": name, "sensor": sensor}).json["id"]


def edit(admin, id_, name, sensor):
    assert admin.put(f"/api/plants/{id_}", json={"name": name, "sensor": sensor}).status_code == 200


def history(admin, plants=""):
    """{plant: days with readings}"""
    data = admin.get("/api/plant_readings", query_string={"plants": plants}).json
    out = {}
    for row in (dict(zip(data["columns"], r)) for r in data["rows"]):
        out.setdefault(row["plant"], []).append(int(row["moisture"]))
    return out


def move_sensor(admin, clock):
    """Ivy has the sensor from day 2 to 4 and Fern from day 4. The reading of day 1 is of no plant."""
    store(1, 2, 3, 4, 5)
    clock("2026-01-02T00:00:00")
    ivy, fern = create(admin, "Ivy", SENSOR), create(admin, "Fern")
    clock("2026-01-04T00:00:00")
    edit(admin, ivy, "Ivy", "")
    edit(admin, fern, "Fern", SENSOR)
    return ivy, fern


def test_each_plant_keeps_its_history(admin, clock):
    ivy, fern = move_sensor(admin, clock)
    assert history(admin) == {ivy: [2, 3], fern: [4, 5]}
    assert history(admin, ivy) == {ivy: [2, 3]}
    assert history(admin, fern) == {fern: [4, 5]}


def test_sensor_comes_back(admin, clock):
    ivy, fern = move_sensor(admin, clock)
    clock("2026-01-05T00:00:00")
    edit(admin, fern, "Fern", "")
    edit(admin, ivy, "Ivy", SENSOR)
    edit(admin, ivy, "Ivy renamed", SENSOR)
    assert history(admin) == {ivy: [2, 3, 5], fern: [4]}


def test_moved_within_the_same_second(admin, clock):
    store(2)
    clock("2026-01-02T00:00:00")
    ivy, fern = create(admin, "Ivy", SENSOR), create(admin, "Fern")
    edit(admin, ivy, "Ivy", "")
    edit(admin, fern, "Fern", SENSOR)
    assert history(admin) == {fern: [2]}


def test_deleted_plant(admin, clock):
    ivy, fern = move_sensor(admin, clock)
    admin.delete(f"/api/plants/{fern}")
    assert history(admin) == {ivy: [2, 3], SENSOR: [4, 5]}


def test_exports_name_the_plant_of_each_reading(admin, clock):
    move_sensor(admin, clock)
    expected = ["Mi Flora EEFF", "Ivy", "Ivy", "Fern", "Fern"]
    single = admin.get("/api/plant_readings.csv?lang=en").data
    with zipfile.ZipFile(io.BytesIO(admin.get("/api/all.zip?lang=en").data)) as z:
        assert "plant_assignments.csv" in z.namelist()
        full = z.read("plants.csv")
    for content in (single, full):
        text = content.decode("utf-8-sig")
        rows = csv.DictReader(io.StringIO(text), dialect=csv.Sniffer().sniff(text.splitlines()[0]))
        assert [r["Plant"] for r in rows] == expected


def test_existing_plants_get_their_assignment(admin, clock):
    store(1, 2)
    with connection() as conn:
        conn.execute("INSERT INTO plants (id, name, sensor, sensor_since) VALUES ('plant_old', 'Old', ?, '2026-01-02T00:00:00')",
                     (SENSOR,))
    init_db()
    init_db()
    assert history(admin) == {"plant_old": [2]}
