"""Sign-in, permissions, account and users."""
import time

from flask import Blueprint, Response, abort, g, jsonify, redirect, request, session

import auth
import internal_api
import oauth_web
from common import LANGS, request_json, requested_lang

LOGIN_PAGE = """<!doctype html>
<html lang="__LANG__"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>__TITLE__ · __SIGN_IN__</title>
<link rel="icon" type="image/svg+xml" href="/static/favicon.svg">
<link rel="icon" type="image/png" sizes="32x32" href="/static/icon-32.png">
<link rel="apple-touch-icon" sizes="180x180" href="/static/icon-180.png">
<meta name="theme-color" content="#2a2d35">
<script>(()=>{let t='auto';try{t=localStorage.getItem('theme')||'auto'}catch(e){}
document.documentElement.setAttribute('data-coreui-theme',t==='auto'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):t)})()</script>
<link rel="stylesheet" href="/static/vendor/coreui/coreui.min.css">
<link rel="stylesheet" href="/static/vendor/icons/css/free.min.css">
</head><body>
<div class="bg-body-tertiary min-vh-100 d-flex flex-row align-items-center">
  <div class="container"><div class="row justify-content-center"><div class="col-md-6 col-lg-4">
    <div class="card p-4"><div class="card-body">
      <form method="post" action="/login">
        <h1 class="h3"><i class="cil-home me-2"></i>__TITLE__</h1>
        <p class="text-body-secondary">__SUB__</p>
        <div class="input-group mb-3">
          <span class="input-group-text"><i class="cil-user"></i></span>
          <input class="form-control" name="username" placeholder="__USER__" aria-label="__USER__" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="40" autofocus required>
        </div>
        <div class="input-group mb-3">
          <span class="input-group-text"><i class="cil-lock-locked"></i></span>
          <input class="form-control" type="password" name="password" placeholder="__PH__" aria-label="__PH__" autocomplete="current-password" required>
        </div>
        __ERROR__
        <button class="btn btn-primary px-4 w-100" type="submit">__SIGN_IN__</button>
      </form>
      <div class="text-center small mt-3">__LANGS__</div>
    </div></div>
  </div></div></div>
</div></body></html>"""
LOGIN_TEXTS = {
    "es": {"TITLE": "Clima de casa", "SIGN_IN": "Entrar", "SUB": "Ingresá tu usuario y contraseña",
           "USER": "Usuario", "BLOCKED": "Demasiados intentos. Probá de nuevo en 15 minutos",
           "PH": "Contraseña", "ERROR": "Usuario o contraseña incorrectos"},
    "en": {"TITLE": "Home climate", "SIGN_IN": "Sign in", "SUB": "Enter your username and password",
           "USER": "Username", "BLOCKED": "Too many attempts. Try again in 15 minutes",
           "PH": "Password", "ERROR": "Wrong username or password"},
    "de": {"TITLE": "Raumklima", "SIGN_IN": "Anmelden", "SUB": "Benutzername und Passwort eingeben",
           "USER": "Benutzername", "BLOCKED": "Zu viele Versuche. Bitte in 15 Minuten erneut versuchen",
           "PH": "Passwort", "ERROR": "Benutzername oder Passwort falsch"},
}

blueprint = Blueprint("access", __name__)


def login_page(error=None):
    """error: key of LOGIN_TEXTS to show."""
    lang = requested_lang()
    txt = LOGIN_TEXTS[lang]
    html = LOGIN_PAGE.replace("__ERROR__", f'<div class="alert alert-danger py-2">{txt[error]}</div>' if error else "")
    html = html.replace("__LANGS__", " · ".join(
        f'<strong>{i.upper()}</strong>' if i == lang else f'<a href="/login?lang={i}">{i.upper()}</a>' for i in LANGS))
    html = html.replace("__LANG__", lang)
    for key, text in txt.items():
        html = html.replace(f"__{key}__", text)
    resp = Response(html, mimetype="text/html")
    if request.args.get("lang") in LANGS:
        resp.set_cookie("lang", lang, max_age=365 * 24 * 3600, samesite="Lax")
    return oauth_web.protect_page(resp)


# Failed sign-ins in 15 minutes: per address, and per user for attempts spread over many addresses
failures_by_address = auth.Throttle(10, 15 * 60)
failures_by_user = auth.Throttle(100, 15 * 60)
ADMIN_PATHS = ("/api/users", "/api/telegram")
PUBLIC_PATHS = ("/login", "/logout", "/favicon.ico") + oauth_web.PUBLIC_PATHS


def session_user():
    """User of the session cookie, None if it was closed (password changed or user deactivated)."""
    user = auth.get_user(session["uid"]) if session.get("uid") else None
    return user if user and user["active"] and user["session_version"] == session.get("version") else None


def start_session(user):
    session.clear()
    session.permanent = True
    session["uid"], session["version"] = user["id"], user["session_version"]


@blueprint.before_app_request
def require_login():
    g.lang = requested_lang()
    path = request.path
    if path in PUBLIC_PATHS or path.startswith(("/static/", "/.well-known/")):
        return None
    if internal_api.has_key():
        return None if internal_api.allowed() else (jsonify(error="err.forbidden"), 403)
    if path.startswith("/internal/"):
        abort(404)
    g.user = session_user()
    if g.user is None:
        if path.startswith("/api/"):
            return jsonify(error="err.session"), 401
        session.pop("next", None)
        if path == "/oauth/authorize" and request.method == "GET":
            session["next"] = request.full_path   # continues there after signing in
        return redirect("/login")
    if g.user["role"] != "admin":
        # A viewer only reads, apart from their own account and the consent page
        own = path.startswith("/api/account") or path == "/oauth/authorize"
        if path.startswith(ADMIN_PATHS) or (request.method not in ("GET", "HEAD") and not own):
            return jsonify(error="err.forbidden"), 403
    return None


@blueprint.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        username, address = request.form.get("username", "")[:100], oauth_web.client_address()
        if failures_by_address.blocked(address) or failures_by_user.blocked(username.strip().lower()):
            return login_page("BLOCKED"), 429
        user = auth.verify_login(username, request.form.get("password", ""))
        if user:
            failures_by_address.clear(address)
            following = session.get("next", "/")
            start_session(user)
            return redirect(following)
        failures_by_address.add(address)
        failures_by_user.add(username.strip().lower())
        time.sleep(1)  # slows down brute-force attempts
        return login_page("ERROR"), 401
    if session_user():
        return redirect("/")
    return login_page()


@blueprint.app_errorhandler(auth.AuthError)
def auth_error(e):
    return jsonify(error=e.key), e.status


@blueprint.get("/api/account")
def api_account():
    """The signed-in user and what can read the data in their name: personal tokens and connected agents."""
    return jsonify(user=auth.public_user(g.user), access=auth.list_access(g.user["id"]),
                   mcp_url=oauth_web.RESOURCE if oauth_web.PUBLIC_URL else None)


@blueprint.put("/api/account/password")
def api_change_password():
    data = request_json()
    if failures_by_user.blocked(g.user["username"].lower()):
        abort(429, "err.too_many_attempts")
    try:
        start_session(auth.change_own_password(g.user["id"], data.get("current"), data.get("new")))
    except auth.AuthError as e:
        if e.key == "err.current_password":
            failures_by_user.add(g.user["username"].lower())
            time.sleep(1)
        raise
    return jsonify(ok=True)


@blueprint.post("/api/account/tokens")
def api_create_token():
    """The token is only returned here: afterwards just its hash is known."""
    data = request_json()
    return jsonify(auth.create_personal_token(g.user["id"], data.get("name"), data.get("days"))), 201


@blueprint.delete("/api/account/access/<id_>")
def api_revoke_own_access(id_):
    auth.revoke_access(id_, g.user["id"])
    return jsonify(ok=True)


@blueprint.get("/api/users")
def api_users():
    return jsonify(users=auth.list_users(), access=auth.list_access())


@blueprint.get("/api/users/agent_log")
def api_agent_log():
    return jsonify(auth.list_agent_log())


@blueprint.post("/api/users")
def api_create_user():
    data = request_json()
    return jsonify(auth.create_user(data.get("username"), data.get("password"), data.get("role"))), 201


@blueprint.put("/api/users/<id_>")
def api_edit_user(id_):
    if id_ == g.user["id"]:
        abort(409, "err.own_user")   # the own password is changed in the account, which asks for the current one
    return jsonify(auth.update_user(id_, request_json()))


@blueprint.delete("/api/users/<id_>")
def api_delete_user(id_):
    if id_ == g.user["id"]:
        abort(409, "err.own_user")
    auth.delete_user(id_)
    return jsonify(ok=True)


@blueprint.delete("/api/users/access/<id_>")
def api_revoke_access(id_):
    auth.revoke_access(id_)
    return jsonify(ok=True)


@blueprint.get("/logout")
def logout():
    session.clear()
    return redirect("/login")
