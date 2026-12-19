"""The floor plan: rooms to scale, L-shaped ones too, with what is on their walls."""

HALL = {"id": "hall", "name": "Flur", "sensor": "", "x": 0, "y": 0, "w": 330, "h": 260,
        "cut": {"corner": "ne", "w": 196, "h": 135}}


def plan(rooms, items=()):
    return {"height": 250, "rooms": rooms, "items": list(items)}


def test_an_empty_plan_to_begin_with(admin):
    assert admin.get("/api/floorplan").get_json() == {"height": 250, "rooms": [], "items": []}


def test_an_l_shaped_room_has_six_walls(admin):
    door = {"id": "d1", "kind": "door", "room": "hall", "wall": 5, "at": 20, "len": 80, "inward": False}
    saved = admin.put("/api/floorplan", json=plan([HALL], [door])).get_json()
    assert saved["rooms"][0]["cut"] == {"corner": "ne", "w": 196, "h": 135}
    assert saved["items"][0] == {**door, "flip": False}
    assert admin.get("/api/floorplan").get_json() == saved


def test_an_item_must_fit_on_its_wall(admin):
    # The second wall of the hall (the inner one, 1.34 m long) is too short for a 1.50 m window
    window = {"id": "w1", "kind": "window", "room": "hall", "wall": 1, "at": 0, "len": 150}
    assert admin.put("/api/floorplan", json=plan([HALL], [window])).status_code == 400
    wall_7 = {"id": "w2", "kind": "window", "room": "hall", "wall": 6, "at": 0, "len": 50}
    assert admin.put("/api/floorplan", json=plan([HALL], [wall_7])).status_code == 400


def test_the_missing_corner_is_smaller_than_the_room(admin):
    room = {**HALL, "cut": {"corner": "ne", "w": 330, "h": 135}}
    assert admin.put("/api/floorplan", json=plan([room])).status_code == 400


def test_a_viewer_cannot_change_the_plan(viewer):
    assert viewer.put("/api/floorplan", json=plan([HALL])).status_code == 403


def test_a_room_of_any_shape_is_a_polygon(admin):
    # A hall with a slanted wall: five corners, clockwise from the top left
    corners = [[0, 0], [330, 0], [330, 125], [200, 260], [0, 260]]
    hall = {"id": "hall", "name": "Flur", "x": 50, "y": 0, "w": 1, "h": 1, "points": corners}
    door = {"id": "d1", "kind": "door", "room": "hall", "wall": 2, "at": 20, "len": 80}
    saved = admin.put("/api/floorplan", json=plan([hall], [door])).get_json()
    room = saved["rooms"][0]
    assert room["points"] == corners and (room["w"], room["h"]) == (330, 260) and room["cut"] is None
    assert room["locked"] == []
    # Locked walls are kept, by their numbers
    locked = admin.put("/api/floorplan", json=plan([{**hall, "locked": [4, 0, 0]}])).get_json()["rooms"][0]
    assert locked["locked"] == [0, 4]
    assert admin.put("/api/floorplan", json=plan([{**hall, "locked": [5]}])).status_code == 400
    # The slanted wall is 1.87 m long: a door of 2 m does not fit on it
    too_wide = {**door, "len": 200}
    assert admin.put("/api/floorplan", json=plan([hall], [too_wide])).status_code == 400


def test_a_polygon_must_be_a_simple_clockwise_shape(admin):
    def room(points):
        return {"id": "r", "name": "", "x": 0, "y": 0, "w": 100, "h": 100, "points": points}
    counter_clockwise = [[0, 0], [0, 100], [100, 100], [100, 0]]
    crossing = [[0, 0], [100, 100], [100, 0], [0, 100]]
    away_from_the_corner = [[10, 10], [100, 10], [100, 100]]
    for points in (counter_clockwise, crossing, away_from_the_corner, [[0, 0], [100, 0]]):
        assert admin.put("/api/floorplan", json=plan([room(points)])).status_code == 400


def test_plants_and_plugs_are_points_in_a_room(admin):
    plant = {"id": "p1", "kind": "plant", "room": "hall", "x": 40, "y": 200, "plant": "monstera"}
    plug = {"id": "s1", "kind": "plug", "room": "hall", "x": 300, "y": 30, "plug": "0xA4C138"}
    saved = admin.put("/api/floorplan", json=plan([HALL], [plant, plug])).get_json()
    assert saved["items"] == [plant, plug]
    outside = {**plug, "x": 400}
    assert admin.put("/api/floorplan", json=plan([HALL], [outside])).status_code == 400


def test_a_plug_is_given_a_room(admin):
    from database import connection
    from config import read_config, save_config
    with connection() as conn:
        conn.execute("INSERT INTO power_readings (timestamp, plug, power, last_reading) VALUES ('2026-12-01 10:00:00', 'PLUG1', 5, '2026-12-01 10:00:00')")
    cfg = read_config()
    cfg["manual_sensors"] = ["manual_office"]
    save_config(cfg)
    assert admin.put("/api/plugs/PLUG1", json={"room": "manual_office"}).status_code == 200
    assert read_config()["plug_rooms"] == {"PLUG1": "manual_office"}
    # Renaming leaves the room as it is; an unknown room is refused; an empty one takes it away
    admin.put("/api/plugs/PLUG1", json={"name": "Desk"})
    assert read_config()["plug_rooms"] == {"PLUG1": "manual_office"} and read_config()["plug_names"]["PLUG1"] == "Desk"
    assert admin.put("/api/plugs/PLUG1", json={"room": "nowhere"}).status_code == 400
    admin.put("/api/plugs/PLUG1", json={"room": ""})
    assert read_config()["plug_rooms"] == {}


def test_what_names_a_sensor_as_its_room_follows_it(admin):
    # A Zigbee sensor turned manual: its heating meter, its plants, its plugs and the floor plan follow the new id
    from database import connection
    from config import read_config, save_config
    with connection() as conn:
        conn.execute("INSERT INTO meters (id, name, sensor, unit) VALUES ('m1', 'Office', 'ZB1', 'units')")
        conn.execute("INSERT INTO plants (id, name, location) VALUES ('p1', 'Ivy', 'ZB1')")
    cfg = read_config()
    cfg["plug_rooms"] = {"PLUG1": "ZB1", "PLUG2": "ZB2"}
    cfg["floorplan"] = plan([{**HALL, "sensor": "ZB1"}], [{"id": "s", "kind": "sensor", "room": "hall", "x": 1, "y": 1, "sensor": "ZB1"}])
    save_config(cfg)
    new = admin.post("/api/manual_sensors/convert/ZB1").get_json()["id"]
    with connection() as conn:
        assert conn.execute("SELECT sensor FROM meters WHERE id = 'm1'").fetchone()[0] == new
        assert conn.execute("SELECT location FROM plants WHERE id = 'p1'").fetchone()[0] == new
    cfg = read_config()
    assert cfg["plug_rooms"] == {"PLUG1": new, "PLUG2": "ZB2"}
    assert cfg["floorplan"]["rooms"][0]["sensor"] == new and cfg["floorplan"]["items"][0]["sensor"] == new


def test_usual_climate_of_each_room(admin):
    # A median: one shower does not make the bathroom humid
    from database import connection
    from datetime import datetime, timedelta
    now = datetime.now()
    rows = [((now - timedelta(hours=h)).isoformat(timespec="seconds"), "BATH", 21, 60 + (30 if h == 1 else 0)) for h in range(1, 6)]
    rows.append(((now - timedelta(days=30)).isoformat(timespec="seconds"), "BATH", 5, 10))   # too old to count
    with connection() as conn:
        conn.executemany("INSERT INTO readings (timestamp, sensor, temperature, humidity) VALUES (?, ?, ?, ?)", rows)
    assert admin.get("/api/floorplan/climate").json["BATH"] == {"temperature": 21, "humidity": 60}
    # For a season, outdoors comes from the weather history of its months
    with connection() as conn:
        conn.executemany("INSERT OR REPLACE INTO daily_weather (date, mean_temp) VALUES (?, ?)",
                         [("2025-06-10", 18), ("2025-07-10", 22), ("2025-12-10", 2)])
    assert admin.get("/api/floorplan/climate?season=summer").json["outdoor"] == {"temperature": 20, "humidity": None,
                                                                                 "season": True}
