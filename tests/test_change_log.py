"""Who changed the thermostats and windows."""
import pytest

import windows
from database import connection
from conftest import sign_in

ROOM = "manual_room"


@pytest.fixture(autouse=True)
def empty(monkeypatch):
    with connection() as conn:
        for table in ("change_log", "thermostats", "windows"):
            conn.execute(f"DELETE FROM {table}")
    monkeypatch.setattr(windows, "notify_window", lambda *args: None)
    monkeypatch.setattr(windows, "read_instantly", lambda *args: None)


def log(client):
    """Oldest first: (user, entity, action, level before, level after)"""
    return [(c["username"], c["entity"], c["action"], c["old_value"].get("level"), c["new_value"].get("level"))
            for c in reversed(client.get("/api/change_log").json)]


def set_level(client, level, **data):
    return client.post("/api/thermostats", json={"sensor": ROOM, "level": level, **data}).json


def test_each_user_signs_their_changes(admin):
    admin.post("/api/users", json={"username": "partner", "password": "partner-password", "role": "admin"})
    partner = sign_in("partner", "partner-password")
    set_level(admin, 2, timestamp="2026-01-01T10:00")
    id_ = set_level(partner, 3)["id"]
    assert set_level(partner, 3) == {"unchanged": True}
    admin.put(f"/api/thermostats/{id_}", json={"level": 4, "timestamp": "2026-01-02T10:00"})
    partner.delete(f"/api/thermostats/{id_}")
    assert log(admin) == [("admin", "thermostat", "create", None, 2), ("partner", "thermostat", "create", 2, 3),
                          ("admin", "thermostat", "edit", 3, 4), ("partner", "thermostat", "delete", 4, None)]


def test_window_moves_the_thermostat(admin):
    set_level(admin, 2, timestamp="2026-01-01T10:00")
    window = admin.post("/api/windows", json={"sensor": ROOM}).json
    with connection() as conn:   # opened a while ago
        conn.execute("UPDATE windows SET start_at = '2026-01-01T11:00:00'")
        conn.execute("UPDATE thermostats SET timestamp = '2026-01-01T11:00:00' WHERE level = 0")
    admin.post(f"/api/windows/{window['id']}/close")
    admin.delete(f"/api/windows/{window['id']}")
    assert log(admin)[1:] == [("admin", "window", "open", None, None), ("admin", "thermostat", "auto", 2, 0),
                              ("admin", "window", "close", None, None), ("admin", "thermostat", "auto", 0, 2),
                              ("admin", "window", "delete", None, None)]


def test_filters(admin):
    set_level(admin, 2)
    assert len(admin.get("/api/change_log", query_string={"sensor": ROOM}).json) == 1
    assert admin.get("/api/change_log", query_string={"sensor": "other"}).json == []
    assert admin.get("/api/change_log", query_string={"until": "2020-01-01T00:00"}).json == []


def test_not_available_to_agents(admin, anonymous):
    key = {"X-Internal-Key": "internal-test-key"}
    set_level(admin, 2)
    assert anonymous.get("/api/change_log", headers=key).status_code == 403
    for query in ("SELECT * FROM change_log", "SELECT username FROM CHANGE_LOG", "SELECT COUNT(*) FROM change_log"):
        assert anonymous.post("/internal/sql", json={"query": query}, headers=key).status_code == 400, query
    assert "change_log" not in str(anonymous.get("/internal/schema", headers=key).json)
