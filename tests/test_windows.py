"""Opening a window."""
import windows


def test_reading_stored_when_a_window_is_opened_now(admin, monkeypatch):
    moments = []
    monkeypatch.setattr(windows, "read_instantly", moments.append)
    opened = admin.post("/api/windows", json={"sensor": "0x77"}).get_json()
    assert moments == [opened["start_at"]]
    admin.delete(f"/api/windows/{opened['id']}")
    admin.post("/api/windows", json={"sensor": "0x78", "start_at": "2026-01-01T10:00", "end_at": "2026-01-01T10:05"})
    assert len(moments) == 1   # entered afterwards: there is nothing to measure
