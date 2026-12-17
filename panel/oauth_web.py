"""OAuth 2.1 authorization server of the MCP server (metadata, client registration, consent and tokens).

Only public clients with PKCE (S256). The single resource is <PUBLIC_URL>/mcp. Without PUBLIC_URL it is turned off
and the MCP server only accepts personal tokens.
"""
import hmac
import os
import re
import secrets
from html import escape
from urllib.parse import urlencode, urlsplit

from flask import Blueprint, Response, abort, g, jsonify, redirect, request, session

import auth

PUBLIC_URL = os.environ.get("PUBLIC_URL", "").strip().rstrip("/")
RESOURCE = PUBLIC_URL + "/mcp"
CHALLENGE_RE = re.compile(r"[A-Za-z0-9_-]{43}")
VERIFIER_RE = re.compile(r"[A-Za-z0-9._~-]{43,128}")
PARAMS = ("response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "scope",
          "resource")
# Paths that a client calls without a session
PUBLIC_PATHS = ("/oauth/register", "/oauth/token", "/oauth/revoke")

blueprint = Blueprint("oauth", __name__)
registrations = auth.Throttle(30, 3600)

CONSENT_PAGE = """<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<link rel="icon" type="image/svg+xml" href="/static/favicon.svg">
<script>(()=>{{let t='auto';try{{t=localStorage.getItem('theme')||'auto'}}catch(e){{}}
document.documentElement.setAttribute('data-coreui-theme',t==='auto'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):t)}})()</script>
<link rel="stylesheet" href="/static/vendor/coreui/coreui.min.css">
<link rel="stylesheet" href="/static/vendor/icons/css/free.min.css">
</head><body>
<div class="bg-body-tertiary min-vh-100 d-flex flex-row align-items-center">
  <div class="container"><div class="row justify-content-center"><div class="col-md-8 col-lg-5">
    <div class="card p-4"><div class="card-body">
      <h1 class="h4"><i class="cil-lock-locked me-2"></i>{title}</h1>
      <p>{question}</p>
      <ul><li>{can_read}</li><li>{cannot_write}</li></ul>
      <p class="mb-1">{destination}</p>
      <p class="fw-semibold text-break">{host}</p>
      <p class="small text-body-secondary">{warning}</p>
      <form method="post" action="/oauth/authorize">
        {fields}
        <div class="d-flex gap-2">
          <button class="btn btn-primary flex-fill" name="decision" value="allow">{allow}</button>
          <button class="btn btn-outline-secondary flex-fill" name="decision" value="deny">{deny}</button>
        </div>
      </form>
      <p class="small text-body-secondary mt-3 mb-0">{signed_in}</p>
    </div></div>
  </div></div></div>
</div></body></html>"""

CONSENT_TEXTS = {
    "es": {"title": "Autorizar acceso", "question": "<strong>{client}</strong> quiere consultar los datos de la casa.",
           "can_read": "Podrá leer temperaturas, ventanas, plantas, electricidad, consumos y facturas.",
           "cannot_write": "No podrá cambiar nada ni ver contraseñas.", "destination": "Al autorizar, el acceso se envía a:",
           "warning": "Autorizá solo si acabás de iniciar esta conexión. El nombre lo elige la propia aplicación.",
           "allow": "Autorizar", "deny": "Rechazar", "signed_in": "Sesión iniciada como {user}."},
    "en": {"title": "Authorize access", "question": "<strong>{client}</strong> wants to query the data of the house.",
           "can_read": "It will be able to read temperatures, windows, plants, electricity, consumption and bills.",
           "cannot_write": "It will not be able to change anything or see passwords.",
           "destination": "When you authorize, access is sent to:",
           "warning": "Only authorize if you have just started this connection. The application chooses its own name.",
           "allow": "Authorize", "deny": "Deny", "signed_in": "Signed in as {user}."},
    "de": {"title": "Zugriff erlauben", "question": "<strong>{client}</strong> möchte die Daten des Hauses abfragen.",
           "can_read": "Lesen von Temperaturen, Fenstern, Pflanzen, Strom, Verbrauch und Abrechnungen ist möglich.",
           "cannot_write": "Ändern von Daten oder Einsehen von Passwörtern ist nicht möglich.",
           "destination": "Beim Erlauben wird der Zugriff gesendet an:",
           "warning": "Nur erlauben, wenn du diese Verbindung gerade selbst gestartet hast. Den Namen wählt die Anwendung.",
           "allow": "Erlauben", "deny": "Ablehnen", "signed_in": "Angemeldet als {user}."},
}


def client_address():
    """Address of the visitor. Through the tunnel every request comes from cloudflared, which adds this header."""
    return (request.headers.get("CF-Connecting-IP") if request.is_secure else None) or request.remote_addr or ""


def no_store(response):
    response.headers["Cache-Control"] = "no-store"
    return response


def protect_page(response):
    """The sign-in and consent pages must not be framed by another site."""
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Content-Security-Policy"] = "frame-ancestors 'none'"
    response.headers["Referrer-Policy"] = "no-referrer"
    return no_store(response)


@blueprint.before_request
def require_public_url():
    if not PUBLIC_URL:
        abort(404)


@blueprint.errorhandler(auth.OAuthError)
def oauth_error(e):
    return no_store(jsonify(error=e.code, error_description=e.description)), e.status


@blueprint.get("/.well-known/oauth-authorization-server")
def metadata():
    return jsonify(issuer=PUBLIC_URL, authorization_endpoint=PUBLIC_URL + "/oauth/authorize",
                   token_endpoint=PUBLIC_URL + "/oauth/token", registration_endpoint=PUBLIC_URL + "/oauth/register",
                   revocation_endpoint=PUBLIC_URL + "/oauth/revoke", scopes_supported=[auth.SCOPE],
                   response_types_supported=["code"], grant_types_supported=["authorization_code", "refresh_token"],
                   token_endpoint_auth_methods_supported=["none"], revocation_endpoint_auth_methods_supported=["none"],
                   code_challenge_methods_supported=["S256"], authorization_response_iss_parameter_supported=True)


@blueprint.post("/oauth/register")
def register():
    address = client_address()
    if registrations.blocked(address):
        raise auth.OAuthError("temporarily_unavailable", "Too many registrations", 429)
    registrations.add(address)
    data = request.get_json(silent=True)
    if (request.content_length or 0) > 20000 or not isinstance(data, dict):
        raise auth.OAuthError("invalid_client_metadata", "A JSON object is expected")
    return no_store(jsonify(auth.register_client(data))), 201


def check_resource(value):
    if value and value.rstrip("/") != RESOURCE:
        raise auth.OAuthError("invalid_target", "Unknown resource")


def redirect_back(uri, **params):
    """Returns to the client; the parameters are added to the ones its address already has."""
    query = urlencode({k: v for k, v in {**params, "iss": PUBLIC_URL}.items() if v})
    return protect_page(redirect(uri + ("&" if urlsplit(uri).query else "?") + query, 303))


@blueprint.route("/oauth/authorize", methods=["GET", "POST"])
def authorize():
    """Consent page. It is only reached with a session: require_login sends to the sign-in page first."""
    source = request.form if request.method == "POST" else request.args
    p = {k: source.get(k, "") for k in PARAMS}
    client = auth.get_client(p["client_id"])
    # Until the client and its address are known to be right, errors can't be sent to that address
    if client is None:
        raise auth.OAuthError("invalid_client", "Unknown client: connect again from the application")
    if not auth.redirect_uri_matches(p["redirect_uri"], client["redirect_uris"]):
        raise auth.OAuthError("invalid_request", "redirect_uri is not registered")
    error = None
    if p["response_type"] != "code":
        error = "unsupported_response_type"
    elif p["code_challenge_method"] != "S256" or not CHALLENGE_RE.fullmatch(p["code_challenge"]):
        error = "invalid_request"
    elif p["resource"] and p["resource"].rstrip("/") != RESOURCE:
        error = "invalid_target"
    if error:
        return redirect_back(p["redirect_uri"], error=error, state=p["state"])
    if request.method == "POST":
        if not hmac.compare_digest(request.form.get("csrf", "").encode(), session.get("csrf", secrets.token_hex()).encode()):
            raise auth.OAuthError("invalid_request", "The page has expired: connect again from the application")
        if request.form.get("decision") != "allow":
            return redirect_back(p["redirect_uri"], error="access_denied", state=p["state"])
        code = auth.create_code(client["id"], g.user["id"], p["redirect_uri"], p["code_challenge"])
        return redirect_back(p["redirect_uri"], code=code, state=p["state"])
    session.setdefault("csrf", secrets.token_urlsafe(24))
    texts = {k: v.format(client=escape(client["name"]), user=escape(g.user["username"]))
             for k, v in CONSENT_TEXTS[g.lang].items()}
    fields = "".join(f'<input type="hidden" name="{k}" value="{escape(v)}">' for k, v in {**p, "csrf": session["csrf"]}.items())
    html = CONSENT_PAGE.format(lang=g.lang, host=escape(urlsplit(p["redirect_uri"]).netloc), fields=fields, **texts)
    return protect_page(Response(html, mimetype="text/html"))


@blueprint.post("/oauth/token")
def token():
    form = request.form
    client = auth.get_client(form.get("client_id", ""))
    if client is None:
        raise auth.OAuthError("invalid_client", "Unknown client", 401)
    check_resource(form.get("resource", ""))
    grant = form.get("grant_type")
    if grant == "authorization_code":
        if not VERIFIER_RE.fullmatch(form.get("code_verifier", "")):
            raise auth.OAuthError("invalid_request", "code_verifier is missing or not valid")
        return no_store(jsonify(auth.exchange_code(form.get("code", ""), client["id"], form.get("redirect_uri", ""),
                                                   form["code_verifier"])))
    if grant == "refresh_token":
        return no_store(jsonify(auth.exchange_refresh(form.get("refresh_token", ""), client["id"])))
    raise auth.OAuthError("unsupported_grant_type")


@blueprint.post("/oauth/revoke")
def revoke():
    auth.revoke_token(request.form.get("token", ""), request.form.get("client_id", ""))
    return no_store(jsonify(ok=True))
