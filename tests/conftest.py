"""The dashboard runs on a temporary data directory, without MQTT or background threads."""
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / "panel"), str(ROOT / "mcp_server")]
os.environ.update(DATA_DIR=tempfile.mkdtemp(), PANEL_PASSWORD="old-pass", PUBLIC_URL="https://house.example",
                  MCP_INTERNAL_KEY="internal-test-key")

import pytest  # noqa: E402

import access  # noqa: E402
import app as panel  # noqa: E402
import auth  # noqa: E402
import database  # noqa: E402

database.init_db()
access.time.sleep = lambda seconds: None   # the delay after a wrong password


@pytest.fixture(autouse=True)
def clean():
    """Every test starts with only the initial admin."""
    with auth.connection(write=True) as conn:
        conn.execute("DELETE FROM users")
        conn.execute("DELETE FROM oauth_clients")
        auth.insert_user(conn, "admin", "old-pass", "admin")
    for throttle in (access.failures_by_address, access.failures_by_user, access.oauth_web.registrations):
        throttle.events.clear()


def sign_in(username, password):
    client = panel.app.test_client()
    client.post("/login", data={"username": username, "password": password})
    return client


@pytest.fixture
def admin():
    return sign_in("admin", "old-pass")


@pytest.fixture
def viewer(admin):
    admin.post("/api/users", json={"username": "guest", "password": "guest-password", "role": "viewer"})
    return sign_in("guest", "guest-password")


@pytest.fixture
def anonymous():
    return panel.app.test_client()
