"""Users, access tokens and OAuth grants, stored in data/auth.db.

It is a separate database from climate.db so that the free SQL queries of the MCP server can never reach it.
Passwords are stored with scrypt and tokens as SHA-256 hashes: neither can be recovered from the file.
"""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from urllib.parse import urlsplit

from werkzeug.security import check_password_hash, generate_password_hash

ROLES = ("admin", "viewer")
SCOPE = "read"
MIN_PASSWORD = 10
MAX_PASSWORD = 200
USERNAME_RE = re.compile(r"[A-Za-z0-9._-]{2,40}")

CODE_SECONDS = 5 * 60
ACCESS_SECONDS = 3600
REFRESH_SECONDS = 60 * 24 * 3600        # renewed on every use, so only an unused connection expires
REFRESH_GRACE_SECONDS = 60              # a client that lost the answer may repeat the request; later it counts as theft
UNUSED_CLIENT_SECONDS = 24 * 3600
MAX_CLIENTS = 200
MAX_PERSONAL_TOKENS = 20
AGENT_LOG_DAYS = 90
AGENT_LOG_SHOWN = 500
MAX_ARGUMENTS = 1000
PERSONAL_TOKEN_DAYS = (30, 90, 365, 0)  # 0 = does not expire

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id              TEXT PRIMARY KEY,
    username        TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash   TEXT NOT NULL,
    role            TEXT NOT NULL,
    active          INTEGER NOT NULL DEFAULT 1,
    session_version INTEGER NOT NULL DEFAULT 1,   -- increases to close the open sessions of the user
    created_at      INTEGER NOT NULL,
    last_login      INTEGER
);
CREATE TABLE IF NOT EXISTS oauth_clients (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    redirect_uris TEXT NOT NULL,                  -- JSON list
    created_at    INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_codes (
    hash         TEXT PRIMARY KEY,
    client       TEXT NOT NULL REFERENCES oauth_clients (id) ON DELETE CASCADE,
    user         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    redirect_uri TEXT NOT NULL,
    challenge    TEXT NOT NULL,
    grant_id     TEXT NOT NULL,
    expires_at   INTEGER NOT NULL,
    used_at      INTEGER
);
-- kind: 'access' and 'refresh' (OAuth, sharing the grant_id of their authorization) or 'personal' (created by the user)
CREATE TABLE IF NOT EXISTS tokens (
    id         TEXT PRIMARY KEY,
    hash       TEXT NOT NULL UNIQUE,
    kind       TEXT NOT NULL,
    user       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    client     TEXT REFERENCES oauth_clients (id) ON DELETE CASCADE,
    grant_id   TEXT NOT NULL,
    name       TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    expires_at INTEGER,                           -- NULL = does not expire
    last_used  INTEGER,
    used_at    INTEGER                            -- refresh tokens: when it was exchanged for a new one
);
CREATE INDEX IF NOT EXISTS tokens_by_grant ON tokens (grant_id);
-- What each agent asked the MCP server. The names are copied: the rows outlive the user and the access
CREATE TABLE IF NOT EXISTS agent_log (
    id         INTEGER PRIMARY KEY,
    timestamp  INTEGER NOT NULL,
    username   TEXT NOT NULL,
    agent      TEXT NOT NULL,                     -- name given by the agent itself, or the one of the personal token
    tool       TEXT NOT NULL,
    arguments  TEXT NOT NULL DEFAULT '',          -- JSON, shortened
    ok         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_log_by_time ON agent_log (timestamp);
"""

db_path = None                # set in init()
_dummy_hash = None            # checked for unknown users, so that the answer takes the same time


class AuthError(Exception):
    """Invalid request; the message is a translation key of the dashboard."""

    def __init__(self, key, status=400):
        super().__init__(key)
        self.key, self.status = key, status


class OAuthError(Exception):
    def __init__(self, code, description="", status=400):
        super().__init__(description or code)
        self.code, self.description, self.status = code, description, status


def timestamp():
    return int(time.time())


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


@contextmanager
def connection(write=False):
    """write=True takes the write lock first, so that checking a row and changing it is a single step."""
    conn = sqlite3.connect(db_path, timeout=10, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        conn.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        try:
            yield conn
        except BaseException:
            conn.execute("ROLLBACK")
            raise
        conn.execute("COMMIT")
    finally:
        conn.close()


def init(data_dir, initial_password):
    """Opens the database; the first time it creates the user 'admin' with the password from the .env file."""
    global db_path, _dummy_hash
    os.makedirs(data_dir, exist_ok=True)
    db_path = os.path.join(data_dir, "auth.db")
    os.close(os.open(db_path, os.O_CREAT | os.O_RDWR, 0o600))
    os.chmod(db_path, 0o600)
    conn = sqlite3.connect(db_path)
    conn.executescript(SCHEMA)
    empty = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0
    conn.close()
    _dummy_hash = generate_password_hash(secrets.token_hex(16))
    if empty:
        if not initial_password:
            raise SystemExit("Missing PANEL_PASSWORD variable (set it in the .env file): password of the first user, 'admin'")
        with connection(write=True) as conn:
            insert_user(conn, "admin", initial_password, "admin")


# ---------- users ----------

def public_user(row):
    return {"id": row["id"], "username": row["username"], "role": row["role"], "active": bool(row["active"]),
            "created_at": row["created_at"], "last_login": row["last_login"]}


def insert_user(conn, username, password, role):
    id_ = "usr_" + uuid.uuid4().hex[:12]
    conn.execute("INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)",
                 (id_, username, generate_password_hash(password), role, timestamp()))
    return id_


def check_new_password(password):
    if not isinstance(password, str) or not MIN_PASSWORD <= len(password) <= MAX_PASSWORD:
        raise AuthError("err.password_length")
    return password


def get_user(id_):
    with connection() as conn:
        return conn.execute("SELECT * FROM users WHERE id = ?", (id_,)).fetchone()


def list_users():
    with connection() as conn:
        return [public_user(r) for r in conn.execute("SELECT * FROM users ORDER BY username")]


def create_user(username, password, role):
    username = str(username or "").strip()
    if not USERNAME_RE.fullmatch(username):
        raise AuthError("err.username")
    if role not in ROLES:
        raise AuthError("err.role")
    check_new_password(password)
    with connection(write=True) as conn:
        if conn.execute("SELECT 1 FROM users WHERE username = ?", (username,)).fetchone():
            raise AuthError("err.username_taken", 409)
        id_ = insert_user(conn, username, password, role)
        return public_user(conn.execute("SELECT * FROM users WHERE id = ?", (id_,)).fetchone())


def require_other_admin(conn, id_):
    if not conn.execute("SELECT 1 FROM users WHERE role = 'admin' AND active = 1 AND id != ?", (id_,)).fetchone():
        raise AuthError("err.last_admin", 409)


def close_access(conn, id_):
    """Closes the sessions of a user and revokes every token, including the personal ones."""
    conn.execute("UPDATE users SET session_version = session_version + 1 WHERE id = ?", (id_,))
    conn.execute("DELETE FROM tokens WHERE user = ?", (id_,))
    conn.execute("DELETE FROM oauth_codes WHERE user = ?", (id_,))


def update_user(id_, data):
    """Changes role, active and/or password. Deactivating or setting a password closes every access of the user."""
    with connection(write=True) as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (id_,)).fetchone()
        if row is None:
            raise AuthError("err.not_found", 404)
        role, active = data.get("role", row["role"]), data.get("active", bool(row["active"]))
        if role not in ROLES:
            raise AuthError("err.role")
        if not isinstance(active, bool):
            raise AuthError("err.invalid_data")
        if row["role"] == "admin" and row["active"] and (role != "admin" or not active):
            require_other_admin(conn, id_)
        conn.execute("UPDATE users SET role = ?, active = ? WHERE id = ?", (role, int(active), id_))
        if data.get("password"):
            conn.execute("UPDATE users SET password_hash = ? WHERE id = ?",
                         (generate_password_hash(check_new_password(data["password"])), id_))
        if data.get("password") or not active:
            close_access(conn, id_)
        return public_user(conn.execute("SELECT * FROM users WHERE id = ?", (id_,)).fetchone())


def delete_user(id_):
    with connection(write=True) as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (id_,)).fetchone()
        if row is None:
            raise AuthError("err.not_found", 404)
        if row["role"] == "admin" and row["active"]:
            require_other_admin(conn, id_)
        conn.execute("DELETE FROM users WHERE id = ?", (id_,))


def change_own_password(id_, current, new):
    row = get_user(id_)
    if row is None or not check_password_hash(row["password_hash"], str(current or "")[:MAX_PASSWORD]):
        raise AuthError("err.current_password", 403)
    update_user(id_, {"password": check_new_password(new)})
    return get_user(id_)


def verify_login(username, password):
    """The user if the password is right and the account is active, otherwise None."""
    with connection() as conn:
        row = conn.execute("SELECT * FROM users WHERE username = ?", (username.strip(),)).fetchone()
    valid = check_password_hash(row["password_hash"] if row else _dummy_hash, password[:MAX_PASSWORD])
    if not row or not valid or not row["active"]:
        return None
    with connection(write=True) as conn:
        conn.execute("UPDATE users SET last_login = ? WHERE id = ?", (timestamp(), row["id"]))
    return row


class Throttle:
    """Counts events per key in a sliding window, in memory."""

    def __init__(self, limit, seconds):
        self.limit, self.seconds = limit, seconds
        self.events, self.lock = {}, threading.Lock()

    def recent(self, key):
        limit = time.monotonic() - self.seconds
        return [t for t in self.events.get(key, []) if t > limit]

    def blocked(self, key):
        with self.lock:
            return len(self.recent(key)) >= self.limit

    def add(self, key):
        with self.lock:
            if len(self.events) > 5000:
                self.events = {k: v for k in list(self.events) if (v := self.recent(k))}
            self.events[key] = self.recent(key) + [time.monotonic()]

    def clear(self, key):
        with self.lock:
            self.events.pop(key, None)


# ---------- tokens ----------

def insert_token(conn, kind, user, grant_id, seconds, client=None, name=""):
    token = f"hk_{kind}_{secrets.token_urlsafe(32)}"
    created = timestamp()
    id_ = "tok_" + uuid.uuid4().hex[:12]
    conn.execute("INSERT INTO tokens (id, hash, kind, user, client, grant_id, name, created_at, expires_at) "
                 "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                 (id_, digest(token), kind, user, client, grant_id, name, created, created + seconds if seconds else None))
    return id_, token


def create_personal_token(user, name, days):
    name = str(name or "").strip()[:60]
    if not name:
        raise AuthError("err.token_name")
    if isinstance(days, bool) or days not in PERSONAL_TOKEN_DAYS:
        raise AuthError("err.invalid_data")
    with connection(write=True) as conn:
        count = conn.execute("SELECT COUNT(*) FROM tokens WHERE user = ? AND kind = 'personal'", (user,)).fetchone()[0]
        if count >= MAX_PERSONAL_TOKENS:
            raise AuthError("err.too_many_tokens", 409)
        id_, token = insert_token(conn, "personal", user, "grt_" + uuid.uuid4().hex, days * 24 * 3600, name=name)
    return {"id": id_, "token": token}


def list_access(user=None):
    """Personal tokens and connected agents, of one user or of all. An agent is one OAuth authorization."""
    where, params = ("AND t.user = ?", (user,)) if user else ("", ())
    with connection() as conn:
        rows = conn.execute(f"""
            SELECT t.grant_id AS id, CASE WHEN t.kind = 'personal' THEN 'personal' ELSE 'oauth' END AS kind,
                   COALESCE(c.name, MAX(t.name)) AS name, u.username, MIN(t.created_at) AS created_at,
                   MAX(t.last_used) AS last_used, MAX(t.expires_at) AS expires_at
            FROM tokens t JOIN users u ON u.id = t.user LEFT JOIN oauth_clients c ON c.id = t.client
            WHERE 1 = 1 {where} GROUP BY t.grant_id ORDER BY created_at DESC""", params)
        return [dict(r) for r in rows]


def revoke_access(grant_id, user=None):
    """Revokes a personal token or a connected agent; with a user, only if it is their own."""
    with connection(write=True) as conn:
        cur = conn.execute("DELETE FROM tokens WHERE grant_id = ? AND (? IS NULL OR user = ?)", (grant_id, user, user))
        if not cur.rowcount:
            raise AuthError("err.not_found", 404)


def introspect(token):
    """Data of a valid token for the MCP server, None if it is unknown, expired or of an inactive user."""
    now = timestamp()
    with connection() as conn:
        row = conn.execute("SELECT t.*, u.username, u.role FROM tokens t JOIN users u ON u.id = t.user WHERE t.hash = ? "
                           "AND t.kind IN ('access', 'personal') AND u.active = 1 "
                           "AND (t.expires_at IS NULL OR t.expires_at > ?)", (digest(token), now)).fetchone()
    if row is None:
        return None
    if not row["last_used"] or now - row["last_used"] >= 60:
        with connection(write=True) as conn:
            conn.execute("UPDATE tokens SET last_used = ? WHERE id = ?", (now, row["id"]))
    return {"user": row["user"], "username": row["username"], "role": row["role"], "scope": SCOPE,
            "client_id": row["client"] or "personal-token", "expires_at": row["expires_at"]}


def log_agent(token, tool, arguments, ok):
    """Records a call to the MCP server. The token was checked when the call began: it may have been revoked since."""
    now = timestamp()
    with connection(write=True) as conn:
        row = conn.execute("SELECT u.username, COALESCE(c.name, t.name) AS agent FROM tokens t JOIN users u ON u.id = t.user "
                           "LEFT JOIN oauth_clients c ON c.id = t.client WHERE t.hash = ?", (digest(token),)).fetchone()
        if row is None:
            return
        arguments = json.dumps(arguments, ensure_ascii=False) if arguments else ""
        if len(arguments) > MAX_ARGUMENTS:
            arguments = arguments[:MAX_ARGUMENTS] + "…"
        conn.execute("INSERT INTO agent_log (timestamp, username, agent, tool, arguments, ok) VALUES (?, ?, ?, ?, ?, ?)",
                     (now, row["username"], row["agent"], str(tool)[:100], arguments, int(bool(ok))))
        conn.execute("DELETE FROM agent_log WHERE timestamp < ?", (now - AGENT_LOG_DAYS * 24 * 3600,))


def list_agent_log():
    with connection() as conn:
        return [dict(r) for r in conn.execute("SELECT * FROM agent_log ORDER BY id DESC LIMIT ?", (AGENT_LOG_SHOWN,))]


def purge():
    """Deletes what has expired, and the registered clients that nobody ended up authorizing."""
    now = timestamp()
    with connection(write=True) as conn:
        conn.execute("DELETE FROM oauth_codes WHERE expires_at < ?", (now - 3600,))
        conn.execute("DELETE FROM tokens WHERE kind != 'personal' AND expires_at < ?", (now,))
        conn.execute("DELETE FROM oauth_clients WHERE created_at < ? AND id NOT IN "
                     "(SELECT client FROM tokens WHERE client IS NOT NULL) AND id NOT IN (SELECT client FROM oauth_codes)",
                     (now - UNUSED_CLIENT_SECONDS,))


# ---------- OAuth ----------

LOOPBACK = ("localhost", "127.0.0.1", "::1")


def valid_redirect_uri(uri):
    """HTTPS, or plain HTTP only towards the user's own computer."""
    if not isinstance(uri, str) or len(uri) > 500 or re.search(r"[\s\x00-\x1f\\]", uri):
        return False
    try:
        parts = urlsplit(uri)
        parts.port
    except ValueError:
        return False
    if parts.fragment or "#" in uri or parts.username is not None or not parts.hostname:
        return False
    return parts.scheme == "https" or (parts.scheme == "http" and parts.hostname in LOOPBACK)


def redirect_uri_matches(uri, registered):
    """Exact match, except for the port of the user's own computer, which changes every time (RFC 8252)."""
    if uri in registered:
        return True
    if not valid_redirect_uri(uri):
        return False
    a = urlsplit(uri)
    if a.scheme != "http":
        return False
    return any((b.scheme, b.hostname, b.path, b.query) == (a.scheme, a.hostname, a.path, a.query)
               for b in map(urlsplit, registered))


def register_client(data):
    uris = data.get("redirect_uris")
    if not isinstance(uris, list) or not 1 <= len(uris) <= 10 or not all(valid_redirect_uri(u) for u in uris):
        raise OAuthError("invalid_redirect_uri", "redirect_uris must use https, or http on localhost")
    name = data.get("client_name")
    name = " ".join(name.split())[:60] if isinstance(name, str) else ""
    client = {"id": "cli_" + uuid.uuid4().hex, "name": name or urlsplit(uris[0]).hostname, "created_at": timestamp()}
    purge()
    with connection(write=True) as conn:
        if conn.execute("SELECT COUNT(*) FROM oauth_clients").fetchone()[0] >= MAX_CLIENTS:
            raise OAuthError("temporarily_unavailable", "Too many registered clients", 503)
        conn.execute("INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)",
                     (client["id"], client["name"], json.dumps(uris), client["created_at"]))
    return {"client_id": client["id"], "client_id_issued_at": client["created_at"], "client_name": client["name"],
            "redirect_uris": uris, "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"],
            "token_endpoint_auth_method": "none", "scope": SCOPE}


def get_client(id_):
    with connection() as conn:
        row = conn.execute("SELECT * FROM oauth_clients WHERE id = ?", (id_,)).fetchone()
    return row and {"id": row["id"], "name": row["name"], "redirect_uris": json.loads(row["redirect_uris"])}


def create_code(client, user, redirect_uri, challenge):
    code = secrets.token_urlsafe(32)
    with connection(write=True) as conn:
        conn.execute("INSERT INTO oauth_codes (hash, client, user, redirect_uri, challenge, grant_id, expires_at) "
                     "VALUES (?, ?, ?, ?, ?, ?, ?)", (digest(code), client, user, redirect_uri, challenge,
                                                      "grt_" + uuid.uuid4().hex, timestamp() + CODE_SECONDS))
    return code


def issue_pair(conn, user, client, grant_id):
    _, access = insert_token(conn, "access", user, grant_id, ACCESS_SECONDS, client)
    _, refresh = insert_token(conn, "refresh", user, grant_id, REFRESH_SECONDS, client)
    return {"access_token": access, "token_type": "Bearer", "expires_in": ACCESS_SECONDS, "refresh_token": refresh,
            "scope": SCOPE}


def exchange_code(code, client, redirect_uri, verifier):
    """A code works once; repeating it revokes the tokens it gave, because someone may have copied it."""
    with connection(write=True) as conn:
        row = conn.execute("SELECT * FROM oauth_codes WHERE hash = ?", (digest(code),)).fetchone()
        reused = row is not None and row["client"] == client and row["used_at"] is not None
        if reused:
            conn.execute("DELETE FROM tokens WHERE grant_id = ?", (row["grant_id"],))
        elif row is not None and row["client"] == client and row["expires_at"] > timestamp():
            computed = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
            active = conn.execute("SELECT active FROM users WHERE id = ?", (row["user"],)).fetchone()[0]
            if active and redirect_uri == row["redirect_uri"] and hmac.compare_digest(computed, row["challenge"]):
                conn.execute("UPDATE oauth_codes SET used_at = ? WHERE hash = ?", (timestamp(), row["hash"]))
                return issue_pair(conn, row["user"], client, row["grant_id"])
    raise OAuthError("invalid_grant", "The authorization code is not valid")


def exchange_refresh(token, client):
    now = timestamp()
    with connection(write=True) as conn:
        row = conn.execute("SELECT t.*, u.active FROM tokens t JOIN users u ON u.id = t.user WHERE t.hash = ? "
                           "AND t.kind = 'refresh' AND t.client = ?", (digest(token), client)).fetchone()
        if row is not None and row["active"] and row["expires_at"] > now:
            if row["used_at"] is None or now - row["used_at"] <= REFRESH_GRACE_SECONDS:
                conn.execute("UPDATE tokens SET used_at = COALESCE(used_at, ?) WHERE id = ?", (now, row["id"]))
                return issue_pair(conn, row["user"], client, row["grant_id"])
            conn.execute("DELETE FROM tokens WHERE grant_id = ?", (row["grant_id"],))
    raise OAuthError("invalid_grant", "The refresh token is not valid")


def revoke_token(token, client):
    """RFC 7009: revokes the whole authorization of an OAuth token; an unknown one is not an error."""
    with connection(write=True) as conn:
        row = conn.execute("SELECT grant_id FROM tokens WHERE hash = ? AND client = ?", (digest(token), client)).fetchone()
        if row:
            conn.execute("DELETE FROM tokens WHERE grant_id = ?", (row["grant_id"],))
