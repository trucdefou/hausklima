import base64
import hashlib
import re
from urllib.parse import parse_qs, urlsplit

import pytest

import auth

CALLBACK = "https://agent.example/api/mcp/auth_callback"
VERIFIER = "v" * 50
CHALLENGE = base64.urlsafe_b64encode(hashlib.sha256(VERIFIER.encode()).digest()).rstrip(b"=").decode()


def register(client, uris=(CALLBACK,)):
    return client.post("/oauth/register", json={"client_name": "Test agent", "redirect_uris": list(uris)})


def params(client_id, **changes):
    return {"response_type": "code", "client_id": client_id, "redirect_uri": CALLBACK, "code_challenge": CHALLENGE,
            "code_challenge_method": "S256", "state": "s1", "resource": "https://house.example/mcp", **changes}


def query(response):
    return {k: v[0] for k, v in parse_qs(urlsplit(response.location).query).items()}


def authorize(browser, p, decision="allow"):
    page = browser.get("/oauth/authorize", query_string=p)
    assert page.status_code == 200
    csrf = re.search(r'name="csrf" value="([^"]+)"', page.text).group(1)
    return browser.post("/oauth/authorize", data={**p, "csrf": csrf, "decision": decision})


def exchange(client, client_id, code, **changes):
    return client.post("/oauth/token", data={"grant_type": "authorization_code", "client_id": client_id, "code": code,
                                             "redirect_uri": CALLBACK, "code_verifier": VERIFIER, **changes})


@pytest.fixture
def granted(admin, anonymous):
    client_id = register(anonymous).json["client_id"]
    code = query(authorize(admin, params(client_id)))["code"]
    return client_id, code


def test_full_flow_and_refresh(anonymous, granted):
    client_id, code = granted
    tokens = exchange(anonymous, client_id, code).json
    assert auth.introspect(tokens["access_token"])["username"] == "admin"
    assert auth.introspect(tokens["refresh_token"]) is None
    renewed = anonymous.post("/oauth/token", data={"grant_type": "refresh_token", "client_id": client_id,
                                                   "refresh_token": tokens["refresh_token"]}).json
    assert auth.introspect(renewed["access_token"])
    anonymous.post("/oauth/revoke", data={"token": renewed["refresh_token"], "client_id": client_id})
    assert auth.introspect(renewed["access_token"]) is None


def test_sign_in_returns_to_the_consent_page(anonymous):
    p = params(register(anonymous).json["client_id"])
    assert anonymous.get("/oauth/authorize", query_string=p).location == "/login"
    response = anonymous.post("/login", data={"username": "admin", "password": "old-pass"})
    assert response.location.startswith("/oauth/authorize?")
    assert "Test agent" in anonymous.get(response.location).text


def test_pkce_and_reused_code(anonymous, granted):
    client_id, code = granted
    assert exchange(anonymous, client_id, code, code_verifier="w" * 50).json["error"] == "invalid_grant"
    tokens = exchange(anonymous, client_id, code).json
    assert exchange(anonymous, client_id, code).status_code == 400
    assert auth.introspect(tokens["access_token"]) is None


def test_stolen_refresh_token_revokes_the_grant(anonymous, granted, monkeypatch):
    client_id, code = granted
    tokens = exchange(anonymous, client_id, code).json
    refresh = {"grant_type": "refresh_token", "client_id": client_id, "refresh_token": tokens["refresh_token"]}
    renewed = anonymous.post("/oauth/token", data=refresh).json
    now = auth.timestamp()
    monkeypatch.setattr(auth, "timestamp", lambda: now + 120)
    assert anonymous.post("/oauth/token", data=refresh).status_code == 400
    assert auth.introspect(renewed["access_token"]) is None


def test_expired_tokens(anonymous, granted, monkeypatch):
    client_id, code = granted
    tokens = exchange(anonymous, client_id, code).json
    now = auth.timestamp()
    monkeypatch.setattr(auth, "timestamp", lambda: now + auth.ACCESS_SECONDS + 1)
    assert auth.introspect(tokens["access_token"]) is None


def test_expired_code(anonymous, granted, monkeypatch):
    now = auth.timestamp()
    monkeypatch.setattr(auth, "timestamp", lambda: now + auth.CODE_SECONDS + 1)
    assert exchange(anonymous, *granted).json["error"] == "invalid_grant"


def test_denied_and_invalid_requests(admin, anonymous):
    client_id = register(anonymous).json["client_id"]
    assert query(authorize(admin, params(client_id), "deny"))["error"] == "access_denied"
    for change, error in (({"code_challenge_method": "plain"}, "invalid_request"),
                          ({"resource": "https://other.example/mcp"}, "invalid_target")):
        answer = query(admin.get("/oauth/authorize", query_string=params(client_id, **change)))
        assert (answer["error"], answer["state"]) == (error, "s1")
    # Never redirects to an address that is not registered
    bad = admin.get("/oauth/authorize", query_string=params(client_id, redirect_uri="https://evil.example/"))
    assert bad.status_code == 400 and not bad.location
    assert admin.post("/oauth/authorize", data={**params(client_id), "decision": "allow"}).status_code == 400   # no csrf


def test_redirect_uris(anonymous):
    for uri in ("http://evil.example/cb", "javascript:alert(1)", "https://a@evil.example/", "https://x.example/#f", 5):
        assert register(anonymous, [uri]).status_code == 400, uri
    assert auth.redirect_uri_matches("http://localhost:5000/callback", ["http://localhost:3118/callback"])
    assert not auth.redirect_uri_matches("http://localhost:5000/other", ["http://localhost:3118/callback"])
    assert not auth.redirect_uri_matches("https://agent.example:444/api/mcp/auth_callback", [CALLBACK])


def test_client_name_is_escaped(admin, anonymous):
    client_id = anonymous.post("/oauth/register", json={"client_name": "<script>{x}", "redirect_uris": [CALLBACK]}).json["client_id"]
    page = admin.get("/oauth/authorize", query_string=params(client_id)).text
    assert "&lt;script&gt;{x}" in page and "<script>{x}" not in page


def test_metadata(anonymous):
    data = anonymous.get("/.well-known/oauth-authorization-server").json
    assert data["issuer"] == "https://house.example" and data["code_challenge_methods_supported"] == ["S256"]
    assert anonymous.get("/.well-known/openid-configuration").status_code == 404
