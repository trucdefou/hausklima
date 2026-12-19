"""The MCP server against the real dashboard, both over HTTP."""
import json
import threading

import pytest
from starlette.testclient import TestClient
from werkzeug.serving import make_server

import app as panel
from database import connection
import auth
import panel_client
import server

KEY = {"X-Internal-Key": "internal-test-key"}
TOOLS = {"get_current_state", "get_climate_history", "get_windows", "get_thermostats", "get_outages", "get_plants",
         "get_plant_history", "get_electricity", "get_heating_and_water", "get_house_metrics", "get_floor_plan", "describe_schema",
         "run_sql"}


@pytest.fixture(scope="module")
def mcp():
    web = make_server("127.0.0.1", 0, panel.app, threaded=True)
    threading.Thread(target=web.serve_forever, daemon=True).start()
    panel_client.PANEL_URL = f"http://127.0.0.1:{web.server_port}"
    with connection() as conn:
        conn.executemany("INSERT OR REPLACE INTO readings (timestamp, sensor, temperature, humidity) VALUES (?, ?, ?, ?)",
                         [("2026-01-01T10:00:00", "outdoor", 2, 80), ("2026-01-01T10:30:00", "outdoor", 4, 70)])
    with TestClient(server.create_app(), base_url="https://house.example") as client:
        yield client
    web.shutdown()


@pytest.fixture
def token(admin):
    return admin.post("/api/account/tokens", json={"name": "test", "days": 30}).json["token"]


def rpc(mcp, token, method, params=None):
    headers = {"Accept": "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return mcp.post("/mcp", headers=headers, json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}})


def use(mcp, token, name, **arguments):
    result = rpc(mcp, token, "tools/call", {"name": name, "arguments": arguments}).json()["result"]
    return result.get("isError", False), result["content"][0]["text"] if result["content"] else "[]"


def test_requires_a_valid_token(mcp, token):
    response = rpc(mcp, None, "tools/list")
    assert response.status_code == 401
    assert "https://house.example/.well-known/oauth-protected-resource/mcp" in response.headers["www-authenticate"]
    assert rpc(mcp, "hk_personal_wrong", "tools/list").status_code == 401
    metadata = mcp.get("/.well-known/oauth-protected-resource/mcp").json()
    assert metadata["resource"] == "https://house.example/mcp"
    assert metadata["authorization_servers"] == ["https://house.example"]


def test_revoking_has_effect_at_once(mcp, token, admin):
    assert rpc(mcp, token, "tools/list").status_code == 200
    admin.delete("/api/account/access/" + admin.get("/api/account").json["access"][0]["id"])
    assert rpc(mcp, token, "tools/list").status_code == 401


def test_every_tool_answers(mcp, token):
    tools = rpc(mcp, token, "tools/list").json()["result"]["tools"]
    assert {t["name"] for t in tools} == TOOLS
    assert all(t["annotations"]["readOnlyHint"] for t in tools)
    for name in TOOLS - {"run_sql"}:
        error, text = use(mcp, token, name)
        assert not error, (name, text)
        assert '"lat"' not in text


def test_floor_plan(mcp, token, admin):
    # Two rooms side by side with a door on their shared wall, and a balcony that counts in no total
    with connection() as conn:
        conn.execute("INSERT OR REPLACE INTO plants (id, name, location) VALUES ('p_rose', 'Rose', 'outdoor')")
    plan = {"height": 250, "rooms": [
        {"id": "a", "name": "Office", "sensor": "", "x": 0, "y": 0, "w": 300, "h": 400},
        {"id": "b", "name": "Kitchen", "sensor": "", "x": 300, "y": 0, "w": 200, "h": 300},
        {"id": "c", "name": "Balcony", "sensor": "outdoor", "x": 500, "y": 0, "w": 200, "h": 100}],
        "items": [{"id": "d", "kind": "door", "room": "a", "wall": 1, "at": 50, "len": 90},
                  {"id": "e", "kind": "door", "room": "b", "wall": 3, "at": 100, "len": 80}]}
    assert admin.put("/api/floorplan", json=plan).status_code == 200
    error, text = use(mcp, token, "get_floor_plan")
    assert not error
    data = json.loads(text)
    office, kitchen, balcony = data["rooms"]
    assert data["area_m2"] == 18 and data["volume_m3"] == 45
    assert office["walls_m"] == [3, 4, 3, 4] and office["doors"] == [{"wall": 2, "width_m": 0.9, "from_wall_start_m": 0.5}]
    assert office["neighbours"] == [{"room": "Kitchen", "shared_wall_m": 3, "door": True}]
    # The balcony touches the other wall of the kitchen: a neighbour, but the door on the office side does not join them
    assert kitchen["neighbours"] == [{"room": "Office", "shared_wall_m": 3, "door": True},
                                     {"room": "Balcony", "shared_wall_m": 1, "door": False}]
    assert balcony["outside"] and balcony["volume_m3"] is None and balcony["plants"] == ["Rose"]

    # Measured on a phone: out of the office's right wall (the door's) is east, so up on the drawing is north
    plan["north"] = 0
    assert admin.put("/api/floorplan", json=plan).status_code == 200
    office = json.loads(use(mcp, token, "get_floor_plan")[1])["rooms"][0]
    assert office["walls_facing"] == ["N", "E", "S", "W"] and office["doors"][0]["faces"] == "E"
    plan["north"] = 90   # up is east: the right wall now looks south
    admin.put("/api/floorplan", json=plan)
    assert json.loads(use(mcp, token, "get_floor_plan")[1])["rooms"][0]["doors"][0]["bearing"] == 180


def test_history(mcp, token):
    error, text = use(mcp, token, "get_climate_history", since="2026-01-01", until="2026-01-01", rooms=["outdoors"],
                      resolution="hour")
    assert not error
    assert json.loads(text)["rows"] == [["2026-01-01T10", "Outdoors", 3.0, 2, 4, 75.0, 70, 80]]
    error, text = use(mcp, token, "get_climate_history", rooms=["attic"])
    assert error and "Available" in text
    assert use(mcp, token, "get_climate_history", since="yesterday")[0]


def test_plant_history_after_moving_the_sensor(mcp, token):
    with connection() as conn:
        conn.executemany("INSERT INTO plants (id, name, sensor, sensor_since) VALUES (?, ?, ?, ?)",
                         [("plant_a", "Ivy", "", ""), ("plant_b", "Fern", "001122334455", "2026-01-02T00:00:00")])
        conn.executemany("INSERT INTO plant_assignments (sensor, since, until, plant) VALUES ('001122334455', ?, ?, ?)",
                         [("", "2026-01-02T00:00:00", "plant_a"), ("2026-01-02T00:00:00", None, "plant_b")])
        conn.executemany("INSERT INTO plant_readings (timestamp, sensor, moisture) VALUES (?, '001122334455', ?)",
                         [("2026-01-01T12:00:00", 10), ("2026-01-02T12:00:00", 20)])
    for plants, expected in ((None, [["Ivy", 10], ["Fern", 20]]), (["Ivy"], [["Ivy", 10]]), (["Fern"], [["Fern", 20]])):
        error, text = use(mcp, token, "get_plant_history", since="2026-01-01", until="2026-01-03", resolution="raw", plants=plants)
        assert not error, text
        assert [r[1:3] for r in json.loads(text)["rows"]] == expected


def test_log_of_the_agents(mcp, token, admin, viewer, anonymous):
    use(mcp, token, "get_windows", room="outdoors", until="")
    use(mcp, token, "get_climate_history", rooms=["attic"])
    use(mcp, token, "run_sql", query="SELECT '" + "x" * 5000 + "'")
    long, failed, good = admin.get("/api/users/agent_log").json[:3]
    assert (good["username"], good["agent"], good["tool"], good["ok"]) == ("admin", "test", "get_windows", 1)
    assert json.loads(good["arguments"]) == {"room": "outdoors"}
    assert (failed["tool"], failed["ok"]) == ("get_climate_history", 0)
    assert len(long["arguments"]) < 1100
    assert token not in str(admin.get("/api/users/agent_log").json)
    assert viewer.get("/api/users/agent_log").status_code == 403
    assert anonymous.get("/api/users/agent_log", headers=KEY).status_code == 403


def test_agents_answer_even_if_the_log_fails(mcp, token, monkeypatch):
    def broken(*args):
        raise panel_client.PanelError("down")
    real = server.call
    monkeypatch.setattr(server, "call", lambda path, *a, **k: broken() if path == "/internal/agent_log" else real(path, *a, **k))
    assert not use(mcp, token, "get_windows")[0]


def test_sql_is_read_only(mcp, token):
    error, text = use(mcp, token, "run_sql", query="SELECT COUNT(*) AS n FROM readings WHERE sensor = 'outdoor'")
    assert not error and json.loads(text)["rows"][0][0] >= 2
    for query in ("DELETE FROM readings", "DROP TABLE readings", "CREATE TEMP TABLE x (a)", "PRAGMA journal_mode = DELETE",
                  f"ATTACH '{auth.db_path}' AS a", "SELECT load_extension('x')", "SELECT 1; DELETE FROM readings",
                  "VACUUM INTO '/tmp/copy.db'", "SELECT * FROM users", "SELECT zeroblob(900000000)", ""):
        error, text = use(mcp, token, "run_sql", query=query)
        assert error or json.loads(text)["rows"] == [], query
    with connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM readings").fetchone()[0] >= 2


def test_sql_limits(mcp, token, monkeypatch):
    endless = "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT {} FROM c"
    assert json.loads(use(mcp, token, "run_sql", query=endless.format("x"))[1])["truncated"]
    monkeypatch.setattr(panel.internal_api, "SQL_SECONDS", 0.2)
    error, text = use(mcp, token, "run_sql", query=endless.format("COUNT(*)"))
    assert error and "seconds" in text


def test_internal_key_cannot_write_or_read_secrets(anonymous):
    assert anonymous.get("/api/state", headers=KEY).status_code == 200
    for method, path in (("get", "/api/telegram"), ("get", "/api/users"), ("get", "/api/config"), ("get", "/"),
                         ("post", "/api/windows"), ("post", "/api/account/tokens"), ("get", "/oauth/authorize")):
        assert getattr(anonymous, method)(path, headers=KEY).status_code == 403, path
    assert anonymous.post("/internal/sql", json={"query": "SELECT 1"}).status_code == 404
    assert anonymous.post("/internal/sql", json={"query": "SELECT 1"}, headers={"X-Internal-Key": "bad"}).status_code == 404
