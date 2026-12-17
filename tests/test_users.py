import os

import auth
from conftest import sign_in


def test_initial_admin_uses_the_old_password(admin, anonymous):
    assert admin.get("/api/state").status_code == 200
    assert anonymous.get("/api/state").status_code == 401
    assert anonymous.get("/").location == "/login"


def test_auth_db_is_private_and_has_no_plain_password(admin):
    assert os.stat(auth.db_path).st_mode & 0o077 == 0
    assert b"old-pass" not in open(auth.db_path, "rb").read()


def test_wrong_password_and_lockout(anonymous):
    for _ in range(10):
        assert anonymous.post("/login", data={"username": "admin", "password": "x"}).status_code == 401
    assert anonymous.post("/login", data={"username": "admin", "password": "old-pass"}).status_code == 429


def test_viewer_only_reads(viewer):
    assert viewer.get("/api/state").status_code == 200
    assert viewer.get("/api/all.zip").status_code == 200
    for method, path in (("post", "/api/windows"), ("put", "/api/config"), ("post", "/api/save_now"),
                         ("delete", "/api/meters/x"), ("get", "/api/users"), ("post", "/api/users"), ("get", "/api/telegram")):
        assert getattr(viewer, method)(path, json={} if method != "get" else None).status_code == 403, path


def test_deactivating_closes_sessions_and_tokens(admin, viewer):
    token = viewer.post("/api/account/tokens", json={"name": "script", "days": 30}).json["token"]
    assert auth.introspect(token)["username"] == "guest"
    user = next(u for u in admin.get("/api/users").json["users"] if u["username"] == "guest")
    assert admin.put(f"/api/users/{user['id']}", json={"active": False}).status_code == 200
    assert auth.introspect(token) is None
    assert viewer.get("/api/state").status_code == 401
    assert sign_in("guest", "guest-password").get("/api/state").status_code == 401


def test_own_password(admin):
    other = sign_in("admin", "old-pass")
    assert admin.put("/api/account/password", json={"current": "bad", "new": "a-new-password"}).status_code == 403
    assert admin.put("/api/account/password", json={"current": "old-pass", "new": "short"}).status_code == 400
    assert admin.put("/api/account/password", json={"current": "old-pass", "new": "a-new-password"}).status_code == 200
    assert admin.get("/api/state").status_code == 200
    assert other.get("/api/state").status_code == 401


def test_there_is_always_an_admin(admin):
    own = admin.get("/api/account").json["user"]["id"]
    assert admin.delete(f"/api/users/{own}").status_code == 409
    for change in ({"active": False}, {"role": "viewer"}):
        try:
            auth.update_user(own, change)
        except auth.AuthError as e:
            assert e.key == "err.last_admin"
        else:
            raise AssertionError("the last admin was lost")


def test_users_only_revoke_their_own_access(admin, viewer):
    admin.post("/api/account/tokens", json={"name": "mine", "days": 0})
    grant = admin.get("/api/account").json["access"][0]["id"]
    assert viewer.get("/api/account").json["access"] == []
    assert viewer.delete(f"/api/account/access/{grant}").status_code == 404
    assert admin.delete(f"/api/account/access/{grant}").status_code == 200
