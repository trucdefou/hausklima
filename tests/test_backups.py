import importlib.util
import json
import os
import sys
from datetime import datetime, timedelta

import pytest

import backups
import telegram_notify
from conftest import ROOT

sys.path.append(str(ROOT / "backup"))
import schedule  # noqa: E402

spec = importlib.util.spec_from_file_location("backup_service", ROOT / "backup" / "backup.py")
service = importlib.util.module_from_spec(spec)
spec.loader.exec_module(service)

DAILY = {"enabled": True, "every_hours": 24, "time": "04:00"}


@pytest.fixture(autouse=True)
def files():
    yield
    for path in (backups.SETTINGS_PATH, backups.STATUS_PATH, backups.REQUEST_PATH, backups.NOTIFIED_PATH):
        if os.path.exists(path):
            os.remove(path)


def status(**changes):
    upcoming = (datetime.now() + timedelta(hours=3)).isoformat(timespec="seconds")
    backups.write_json(backups.STATUS_PATH, {"state": "ok", "last_success": "2026-12-01T04:00:00", "next_run": upcoming, **changes})


@pytest.mark.parametrize("hours, at, expected", [
    (24, "2026-12-17T03:59", "2026-12-16T04:00"), (24, "2026-12-17T04:00", "2026-12-17T04:00"),
    (6, "2026-12-17T03:00", "2026-12-16T22:00"), (12, "2026-12-17T17:00", "2026-12-17T16:00"),
    (168, "2026-12-17T10:00", "2026-12-14T04:00"), (168, "2026-12-14T03:00", "2026-12-07T04:00")])
def test_slots(hours, at, expected):
    settings = {**DAILY, "every_hours": hours}
    slot = schedule.latest_slot(settings, datetime.fromisoformat(at))
    assert slot == datetime.fromisoformat(expected)
    assert schedule.next_slot(settings, datetime.fromisoformat(at)) == slot + timedelta(hours=hours)


def test_when_it_is_due():
    at = datetime(2026, 12, 17, 5)
    assert service.is_due(DAILY, {}, at)
    assert not service.is_due({**DAILY, "enabled": False}, {}, at)
    assert service.is_due(DAILY, {"state": "ok", "started": "2026-12-16T04:00:00"}, at)       # also if it was off at 04:00
    assert not service.is_due(DAILY, {"state": "ok", "started": "2026-12-17T04:00:00"}, at)
    assert not service.is_due(DAILY, {"state": "error", "started": "2026-12-17T04:30:00"}, at)
    assert service.is_due(DAILY, {"state": "error", "started": "2026-12-17T04:00:00"}, at)    # retries


def test_settings_reach_the_service(admin):
    status()
    assert admin.put("/api/backup", json={"every_hours": 6, "time": "21:30"}).status_code == 200
    assert schedule.read_settings(backups.DATA_DIR) == {"enabled": True, "every_hours": 6, "time": "21:30"}
    for wrong in ({"every_hours": 5}, {"every_hours": "6"}, {"time": "25:00"}, {"time": "4:00\n"}, []):
        assert admin.put("/api/backup", json=wrong).status_code == 400
    assert schedule.read_settings(backups.DATA_DIR)["every_hours"] == 6


def test_permissions(admin, viewer, anonymous):
    assert admin.get("/api/backup").json == {"available": False}
    assert admin.post("/api/backup/run").status_code == 409
    status()
    assert viewer.get("/api/backup").json["last_success"] == "2026-12-01T04:00:00"
    assert viewer.post("/api/backup/run").status_code == 403
    assert viewer.put("/api/backup", json={"enabled": False}).status_code == 403
    assert anonymous.get("/api/backup").status_code == 401
    assert admin.post("/api/backup/run").json["running"]


def test_problems(admin):
    status(state="error", error="disk_missing")
    assert admin.get("/api/backup").json["problem"] == "disk_missing"
    status(next_run="2026-12-01T04:00:00")
    assert admin.get("/api/backup").json["problem"] == "stopped"
    status()
    backups.request_now()
    os.utime(backups.REQUEST_PATH, (1, 1))
    data = admin.get("/api/backup").json
    assert (data["problem"], data["running"]) == ("stopped", False)


def test_notified_once_per_problem(monkeypatch):
    sent = []
    settings = {**telegram_notify.DEFAULTS, "enabled": True, "events": []}
    monkeypatch.setattr(telegram_notify, "read_settings", lambda: settings)
    monkeypatch.setattr(telegram_notify, "enqueue", lambda s, text: sent.append(text))
    check = lambda: backups.check_alert(telegram_notify.notify_backup)  # noqa: E731
    status(state="error", error="disk_missing")
    check()
    assert sent == []   # turned off
    settings["events"] = ["backup_failed"]
    check(), check()
    assert len(sent) == 1 and "no se encuentra el disco" in sent[0] and "01/12 04:00" in sent[0]
    status()
    check()
    status(state="error", error="failed", last_success=None)
    check()
    assert len(sent) == 2 and "ninguna" in sent[1]


def test_every_problem_has_a_text():
    for texts in telegram_notify.TEXTS.values():
        for problem in ("disk_missing", "mount_failed", "disk_full", "error", "stopped", "never", "failed"):
            assert texts["backup_" + problem]


def test_stage_has_the_data_but_no_secrets_or_old_copies(tmp_path, monkeypatch):
    data, project = tmp_path / "data", tmp_path / "project"
    (data / "backups").mkdir(parents=True)
    (data / "backups" / "old").write_text("x")
    for name in ("config.json", "telegram.json", ".session_key"):
        (data / name).write_text("{}")
    with service.sqlite3.connect(data / "climate.db") as conn:
        conn.execute("CREATE TABLE a (b)")
        conn.execute("INSERT INTO a VALUES (7)")
    (project / "zigbee2mqtt/data/log").mkdir(parents=True)
    (project / "zigbee2mqtt/data/database.db").write_text("z")
    (project / ".env").write_text("A=1")
    project.chmod(0o775)
    monkeypatch.setattr(service, "DATA", str(data))
    monkeypatch.setattr(service, "PROJECT", str(project))
    monkeypatch.setattr(service, "STAGE", str(tmp_path / "stage"))
    service.stage()
    root = tmp_path / "stage" / "hausklima"
    assert sorted(str(p.relative_to(root)) for p in root.rglob("*") if p.is_file()) == [
        "data/climate.db", "data/config.json", "zigbee2mqtt/data/database.db"]
    for folder in ("", "zigbee2mqtt", "zigbee2mqtt/data"):
        assert (root / folder).stat().st_mode == (project / folder).stat().st_mode
    with service.sqlite3.connect(root / "data" / "climate.db") as conn:
        assert conn.execute("SELECT b FROM a").fetchone() == (7,)


def test_failure_is_written_for_the_dashboard(tmp_path, monkeypatch):
    monkeypatch.setattr(service, "STATUS", str(tmp_path / "status.json"))
    monkeypatch.setattr(service, "make_backup", lambda: (_ for _ in ()).throw(service.BackupError("disk_full")))
    service.write_status({"last_success": "2026-12-01T04:00:00"})
    service.attempt()
    stored = json.loads((tmp_path / "status.json").read_text())
    assert (stored["state"], stored["error"], stored["last_success"]) == ("error", "disk_full", "2026-12-01T04:00:00")
