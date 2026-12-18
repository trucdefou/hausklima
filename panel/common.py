"""Small tools shared by every part of the dashboard: dates, requests, texts and files."""
import json
import os
import urllib.request
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta

from flask import abort, request

DATA_DIR = os.environ.get("DATA_DIR", "/data")
LANGS = ("es", "en", "de")


# ---------- dates (local time of the house, ISO format) ----------

def iso(moment):
    return moment.isoformat(timespec="seconds")


def now():
    return iso(datetime.now())


def minutes_ago(minutes, moment=None):
    return iso((moment or datetime.now()) - timedelta(minutes=minutes))


def without_zone(value):
    return iso(datetime.fromisoformat(value).replace(tzinfo=None, microsecond=0))


def normalize_date(value):
    if not value:
        return ""
    try:
        return without_zone(str(value))
    except ValueError:
        abort(400, "err.invalid_date")


def valid_day(value):
    """YYYY-MM-DD, or error 400."""
    try:
        return datetime.strptime(str(value or ""), "%Y-%m-%d").date().isoformat()
    except ValueError:
        abort(400, "err.invalid_date")


# ---------- requests ----------

def request_json():
    return request.get_json(silent=True) or {}


def requested_lang():
    """Request language: ?lang=, 'lang' cookie or Accept-Language header."""
    for value in (request.args.get("lang"), request.cookies.get("lang")):
        if value in LANGS:
            return value
    return request.accept_languages.best_match(LANGS) or "es"


def requested_range():
    return normalize_date(request.args.get("since", "")), normalize_date(request.args.get("until", ""))


def requested_set(name):
    """Values of a parameter that accepts several, separated by commas."""
    return {v for v in request.args.get(name, "").split(",") if v}


# ---------- values ----------

def new_id(prefix=""):
    return prefix + uuid.uuid4().hex[:8 if prefix else 12]


def clean_text(value, max_length):
    return str(value or "").strip()[:max_length]


def required_name(value, max_length):
    return clean_text(value, max_length) or abort(400, "err.missing_name")


def to_number(value, kind=float):
    try:
        return kind(value) if value not in ("", None) else None
    except (TypeError, ValueError):
        return None


# ---------- files and internet ----------

def write_atomic(path, content):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="") as f:
        f.write(content)
    os.replace(tmp, path)


def fetch_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": "panel-temperatures/1.0"})
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.load(r)


@contextmanager
def reporting(problem, errors=Exception):
    """Prints an error instead of raising it, where it must not stop a loop, the MQTT thread or a finished request."""
    try:
        yield
    except errors as e:
        print(f"{problem}: {e}", flush=True)
