"""Client of the dashboard, the only source of data of the MCP server."""
import json
import os
import urllib.error
import urllib.parse
import urllib.request

PANEL_URL = os.environ.get("PANEL_URL", "http://panel:8000").rstrip("/")
INTERNAL_KEY = os.environ.get("MCP_INTERNAL_KEY", "")
PRIVATE_KEYS = {"lat", "lon"}   # exact position of the house


class PanelError(Exception):
    pass


def without_private(value):
    if isinstance(value, dict):
        return {k: without_private(v) for k, v in value.items() if k not in PRIVATE_KEYS}
    return [without_private(v) for v in value] if isinstance(value, list) else value


def call(path, params=None, body=None):
    query = urllib.parse.urlencode({"lang": "en", **{k: v for k, v in (params or {}).items() if v}})
    req = urllib.request.Request(f"{PANEL_URL}{path}?{query}", headers={"X-Internal-Key": INTERNAL_KEY})
    if body is not None:
        req.data = json.dumps(body).encode()
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return without_private(json.load(resp))
    except urllib.error.HTTPError as e:
        try:
            message = json.load(e).get("error")
        except (ValueError, AttributeError):
            message = None
        raise PanelError(message or f"The dashboard answered with error {e.code}") from None
    except OSError:
        raise PanelError("The dashboard is not available") from None
