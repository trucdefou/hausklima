"""Telegram notifications: settings, message texts and delivery.

Only the HTTP Bot API is used. The settings live in their own file, because config.json is sent whole to the
browser and the bot token must never leave the server."""
import html
import json
import os
import queue
import re
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime

API = os.environ.get("TELEGRAM_API", "https://api.telegram.org")
DATA_DIR = os.environ.get("DATA_DIR", "/data")
PATH = os.path.join(DATA_DIR, "telegram.json")
ALERTS_PATH = os.path.join(DATA_DIR, "climate_alerts.json")
SENSOR_ALERTS_PATH = os.path.join(DATA_DIR, "sensor_alerts.json")
WINDOW_EVENTS = ("window_opened", "window_closed")
CLIMATE_EVENTS = ("humidity_range", "temperature_range")
SENSOR_EVENTS = ("sensor_disconnected", "sensor_no_data")   # rooms
PLANT_EVENTS = ("plant_no_data",)
BACKUP_EVENTS = ("backup_failed",)
EVENTS = WINDOW_EVENTS + CLIMATE_EVENTS + SENSOR_EVENTS + PLANT_EVENTS + BACKUP_EVENTS
DEFAULTS = {"enabled": False, "token": "", "chats": [], "lang": "es", "events": list(WINDOW_EVENTS)}
TOKEN_RE = re.compile(r"\d{5,}:[A-Za-z0-9_-]{30,}")
CHAT_RE = re.compile(r"-?\d{1,20}|@[A-Za-z]\w{3,31}", re.ASCII)
MAX_CHATS = 10
ATTEMPTS, RETRY_SECONDS = 3, 10
# A room must stay out of range this long before it is notified, so a shower or airing the room does not count
OUT_OF_RANGE_SECONDS = 15 * 60
# How far back inside the range it must return before it can be notified again
RETURN_MARGIN = {"humidity": 2, "temperature": 0.5}
# Extra wait before notifying a sensor problem: ignores brief drops and lets Zigbee2MQTT report the sensor as offline
# first, because its availability timeout can be the same as the "no data" limit
SENSOR_PROBLEM_SECONDS = 5 * 60

TEXTS = {
    "es": {"window_opened": "🪟 Ventana <b>abierta</b>: {room} ({time})",
           "window_closed": "✅ Ventana <b>cerrada</b>: {room} ({time})\nDuración: {duration}",
           "test": "👋 Las notificaciones de hausklima funcionan.", "under_minute": "menos de 1 min",
           "minutes": "{m} min", "hours": "{h} h {m} min", "decimal": ",",
           "humidity_high": "💧 Humedad <b>alta</b>: {room}, {value} % (recomendado {min}–{max} %)",
           "humidity_low": "🏜️ Humedad <b>baja</b>: {room}, {value} % (recomendado {min}–{max} %)",
           "temperature_high": "🔥 Temperatura <b>alta</b>: {room}, {value} °C (recomendado {min}–{max} °C)",
           "temperature_low": "❄️ Temperatura <b>baja</b>: {room}, {value} °C (recomendado {min}–{max} °C)",
           "sensor_disconnected": "🔌 Sensor <b>desconectado</b>: {room}. Último dato: {time}",
           "sensor_no_data": "📡 Sensor <b>sin enviar datos</b>: {room}. Último dato: {time}",
           "plant_no_data": "🪴 Planta <b>sin datos</b>: {room}. Último dato: {time}",
           "backup_failed": "💾 <b>Falló</b> la copia de seguridad: {reason}. Última copia: {time}", "backup_never": "ninguna",
           "backup_disk_missing": "no se encuentra el disco", "backup_mount_failed": "no se pudo abrir el disco",
           "backup_disk_full": "el disco está lleno", "backup_error": "error al copiar", "backup_stopped": "el servicio de copias no responde",
           "date_format": "%d/%m %H:%M"},
    "en": {"window_opened": "🪟 Window <b>opened</b>: {room} ({time})",
           "window_closed": "✅ Window <b>closed</b>: {room} ({time})\nDuration: {duration}",
           "test": "👋 hausklima notifications are working.", "under_minute": "less than 1 min",
           "minutes": "{m} min", "hours": "{h} h {m} min", "decimal": ".",
           "humidity_high": "💧 Humidity <b>high</b>: {room}, {value} % (recommended {min}–{max} %)",
           "humidity_low": "🏜️ Humidity <b>low</b>: {room}, {value} % (recommended {min}–{max} %)",
           "temperature_high": "🔥 Temperature <b>high</b>: {room}, {value} °C (recommended {min}–{max} °C)",
           "temperature_low": "❄️ Temperature <b>low</b>: {room}, {value} °C (recommended {min}–{max} °C)",
           "sensor_disconnected": "🔌 Sensor <b>disconnected</b>: {room}. Last data: {time}",
           "sensor_no_data": "📡 Sensor <b>not sending data</b>: {room}. Last data: {time}",
           "plant_no_data": "🪴 Plant <b>without data</b>: {room}. Last data: {time}",
           "backup_failed": "💾 Backup <b>failed</b>: {reason}. Last backup: {time}", "backup_never": "none",
           "backup_disk_missing": "the disk is missing", "backup_mount_failed": "the disk could not be opened",
           "backup_disk_full": "the disk is full", "backup_error": "error while copying", "backup_stopped": "the backup service is not responding",
           "date_format": "%d %b %H:%M"},
    "de": {"window_opened": "🪟 Fenster <b>geöffnet</b>: {room} ({time})",
           "window_closed": "✅ Fenster <b>geschlossen</b>: {room} ({time})\nDauer: {duration}",
           "test": "👋 Die Benachrichtigungen von hausklima funktionieren.", "under_minute": "weniger als 1 Min.",
           "minutes": "{m} Min.", "hours": "{h} Std. {m} Min.", "decimal": ",",
           "humidity_high": "💧 Luftfeuchte <b>zu hoch</b>: {room}, {value} % (empfohlen {min}–{max} %)",
           "humidity_low": "🏜️ Luftfeuchte <b>zu niedrig</b>: {room}, {value} % (empfohlen {min}–{max} %)",
           "temperature_high": "🔥 Temperatur <b>zu hoch</b>: {room}, {value} °C (empfohlen {min}–{max} °C)",
           "temperature_low": "❄️ Temperatur <b>zu niedrig</b>: {room}, {value} °C (empfohlen {min}–{max} °C)",
           "sensor_disconnected": "🔌 Sensor <b>getrennt</b>: {room}. Letzte Daten: {time}",
           "sensor_no_data": "📡 Sensor <b>sendet keine Daten</b>: {room}. Letzte Daten: {time}",
           "plant_no_data": "🪴 Pflanze <b>ohne Daten</b>: {room}. Letzte Daten: {time}",
           "backup_failed": "💾 Sicherung <b>fehlgeschlagen</b>: {reason}. Letzte Sicherung: {time}", "backup_never": "keine",
           "backup_disk_missing": "die Festplatte fehlt", "backup_mount_failed": "die Festplatte konnte nicht geöffnet werden",
           "backup_disk_full": "die Festplatte ist voll", "backup_error": "Fehler beim Kopieren", "backup_stopped": "der Sicherungsdienst antwortet nicht",
           "date_format": "%d.%m. %H:%M"},
}

pending = queue.Queue(maxsize=200)
file_lock = threading.Lock()


class TelegramError(Exception):
    """Its message is a translation key of the dashboard (err.*)."""


# ---------- settings ----------

def read_settings():
    try:
        with open(PATH, encoding="utf-8") as f:
            settings = {**DEFAULTS, **json.load(f)}
    except (OSError, ValueError):
        return dict(DEFAULTS)
    # Removed event: whoever had it keeps getting the humidity notifications
    settings["events"] = list(dict.fromkeys("humidity_range" if e == "humidity_high" else e
                                            for e in settings["events"]))
    return settings


def public_settings():
    """What the browser may see: everything but the token."""
    settings = read_settings()
    return {**{k: settings[k] for k in DEFAULTS if k != "token"}, "has_token": bool(settings["token"])}


def valid_token(value):
    token = str(value or "").strip()
    if not TOKEN_RE.fullmatch(token):
        raise TelegramError("err.telegram_token_format")
    return token


def valid_chats(value):
    if not isinstance(value, list):
        raise TelegramError("err.telegram_chat_format")
    chats = list(dict.fromkeys(str(c).strip() for c in value if str(c).strip()))
    if len(chats) > MAX_CHATS or not all(CHAT_RE.fullmatch(c) for c in chats):
        raise TelegramError("err.telegram_chat_format")
    return chats


def save_settings(data):
    """Only the keys present change. An empty token keeps the stored one; null deletes it."""
    with file_lock:
        settings = read_settings()
        if "token" in data:
            if data["token"] is None:
                settings.update(token="", enabled=False)
            elif str(data["token"]).strip():
                settings["token"] = valid_token(data["token"])
        if "chats" in data:
            settings["chats"] = valid_chats(data["chats"])
        if data.get("lang") in TEXTS:
            settings["lang"] = data["lang"]
        if isinstance(data.get("events"), list):
            settings["events"] = [e for e in EVENTS if e in data["events"]]
        if "enabled" in data:
            settings["enabled"] = data["enabled"] is True
        if settings["enabled"] and not settings["token"]:
            raise TelegramError("err.telegram_no_token")
        if settings["enabled"] and not settings["chats"]:
            raise TelegramError("err.telegram_no_chat")
        tmp = PATH + ".tmp"
        with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
            json.dump(settings, f, ensure_ascii=False, indent=2)
        os.replace(tmp, PATH)


# ---------- Bot API ----------

def call(token, method, params):
    req = urllib.request.Request(f"{API}/bot{token}/{method}", json.dumps(params).encode(),
                                 {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.load(r)["result"]
    except urllib.error.HTTPError as e:
        key = {400: "err.telegram_chat", 401: "err.telegram_token", 403: "err.telegram_blocked",
               404: "err.telegram_token", 409: "err.telegram_conflict"}.get(e.code, "err.telegram_network")
        raise TelegramError(key) from None
    except (OSError, ValueError, KeyError):
        raise TelegramError("err.telegram_network") from None


def send(token, chat, text):
    call(token, "sendMessage", {"chat_id": chat, "text": text, "parse_mode": "HTML"})


def send_test(token, chats, lang):
    if not chats:
        raise TelegramError("err.telegram_no_chat")
    for chat in chats:
        send(token, chat, TEXTS.get(lang, TEXTS["es"])["test"])


def detect_chats(token):
    """Chats that wrote to the bot recently. No offset is sent, so the updates stay available to the bot."""
    found = {}
    for update in call(token, "getUpdates", {"timeout": 0}):
        chat = (update.get("message") or update.get("my_chat_member") or update.get("channel_post") or {}).get("chat")
        if chat:
            name = chat.get("title") or " ".join(filter(None, (chat.get("first_name"), chat.get("last_name"))))
            found[str(chat["id"])] = name or chat.get("username") or ""
    if not found:
        raise TelegramError("err.telegram_no_updates")
    return [{"id": i, "name": n} for i, n in found.items()]


# ---------- notifications ----------

def format_duration(start_at, end_at, texts):
    minutes = max(0, int((end_at - start_at).total_seconds() // 60))
    if minutes < 1:
        return texts["under_minute"]
    h, m = divmod(minutes, 60)
    return texts["hours"].format(h=h, m=m) if h else texts["minutes"].format(m=m)


def window_text(event, room, start_at, end_at, lang):
    texts = TEXTS[lang]
    start = datetime.fromisoformat(start_at)
    end = datetime.fromisoformat(end_at) if end_at else None
    return texts[event].format(room=html.escape(room), time=f"{end or start:%H:%M}",
                               duration=format_duration(start, end, texts) if end else "")


def notify_window(event, room_name, start_at, end_at):
    """Queues the notification and returns at once. room_name: function that gives the name in a language."""
    settings = read_settings()
    if not settings["enabled"] or event not in settings["events"]:
        return
    enqueue(settings, window_text(event, room_name(settings["lang"]), start_at, end_at, settings["lang"]))


def enqueue(settings, text):
    for chat in settings["chats"]:
        try:
            pending.put_nowait((settings["token"], chat, text))
        except queue.Full:
            print("Telegram queue is full, notification dropped", flush=True)


class StoredAlerts:
    """What was already notified, stored in a file so a restart does not repeat the message."""

    def __init__(self, path):
        self.path = path
        try:
            with open(path, encoding="utf-8") as f:
                self.notified = dict(json.load(f))
        except (OSError, ValueError, TypeError):
            self.notified = {}

    def save(self):
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.notified, f)
        os.replace(tmp, self.path)


class ClimateAlerts(StoredAlerts):
    """Notifies once when a room leaves its recommended range, and again only after it has returned to it.

    notified: "sensor:metric" -> "low" / "high"."""

    def __init__(self, path=ALERTS_PATH):
        super().__init__(path)
        self.out_since = {}   # "sensor:metric" -> (side, time it left the range)

    def check(self, readings, ranges, events, timestamp):
        """readings: {sensor: {humidity, temperature}}; ranges: {metric: {min, max}}.
        Returns the new alerts as [(sensor, metric, side, value)]."""
        before, alerts = dict(self.notified), []
        for sensor, reading in readings.items():
            for metric, limits in ranges.items():
                value, key = reading.get(metric), f"{sensor}:{metric}"
                if value is None:
                    continue
                side = "high" if value > limits["max"] else "low" if value < limits["min"] else None
                if side and f"{metric}_range" not in events:
                    side = None
                    self.notified.pop(key, None)
                notified = self.notified.get(key)
                if side is None:
                    self.out_since.pop(key, None)
                    # In a range narrower than both margins, the middle is enough
                    margin = min(RETURN_MARGIN[metric], (limits["max"] - limits["min"]) / 2)
                    if (notified == "high" and value <= limits["max"] - margin) or \
                            (notified == "low" and value >= limits["min"] + margin):
                        del self.notified[key]
                    continue
                if side == notified:
                    continue
                if self.out_since.get(key, (None,))[0] != side:
                    self.out_since[key] = (side, timestamp)
                if timestamp - self.out_since[key][1] >= OUT_OF_RANGE_SECONDS:
                    del self.out_since[key]
                    self.notified[key] = side
                    alerts.append((sensor, metric, side, value))
        if self.notified != before:
            self.save()
        return alerts


def climate_text(metric, side, room, value, limits, lang):
    texts = TEXTS[lang]
    shown = f"{value:.0f}" if metric == "humidity" else f"{value:.1f}".replace(".", texts["decimal"])
    low, high = (f"{limits[b]:g}".replace(".", texts["decimal"]) for b in ("min", "max"))
    return texts[f"{metric}_{side}"].format(room=html.escape(room), value=shown, min=low, max=high)


def notify_climate(alerts, readings, ranges, room_name):
    """Checks the rooms and sends every new alert in a single message. room_name(sensor, lang)."""
    settings = read_settings()
    if not settings["enabled"]:
        return
    lang = settings["lang"]
    found = alerts.check(readings, ranges, settings["events"], time.time())
    if found:
        enqueue(settings, "\n".join(climate_text(metric, side, room_name(sensor, lang), value, ranges[metric], lang)
                                    for sensor, metric, side, value in found))


class SensorAlerts(StoredAlerts):
    """Notifies once when a sensor is disconnected or stops sending data, and again only after it has come back.

    notified: sensor -> {last_reading, active}. active: its problem was notified, whichever it was, and continues. The
    reading that ended it is kept too: after a restart the database may not have it yet."""

    def __init__(self, path=SENSOR_ALERTS_PATH):
        super().__init__(path)

    def check(self, sensors, events, timestamp):
        """sensors: {sensor: {last_reading, online_since (end of its last outage or None), offline_since (None if not
        offline), limit (seconds without data), no_data_event (sensor_no_data or plant_no_data), downtime (seconds of the silence the dashboard was not running)}}.
        Returns the new alerts as [(sensor, event, last_reading)]."""
        before, alerts = dict(self.notified), []
        for sensor, s in sensors.items():
            previous, offline = self.notified.get(sensor, {"last_reading": "", "active": False}), s["offline_since"]
            last = max(s["last_reading"], previous["last_reading"])
            # Coming back online counts as a signal: the first reading can arrive several minutes later
            silence = timestamp - datetime.fromisoformat(max(last, s["online_since"] or "")).timestamp()
            if previous["active"]:
                if last == previous["last_reading"] and (offline or silence >= s["limit"]):
                    continue
                self.notified[sensor] = {"last_reading": last, "active": False}
            if offline:
                event = "sensor_disconnected"
                elapsed = timestamp - datetime.fromisoformat(max(offline, last)).timestamp()
            else:
                event, elapsed = s["no_data_event"], silence - s["downtime"] - s["limit"]
            if event in events and elapsed >= SENSOR_PROBLEM_SECONDS:
                self.notified[sensor] = {"last_reading": last, "active": True}
                alerts.append((sensor, event, last))
        if self.notified != before:
            self.save()
        return alerts


def sensor_text(event, name, last_reading, lang):
    texts, last = TEXTS[lang], datetime.fromisoformat(last_reading)
    today = last.date() == datetime.now().date()
    return texts[event].format(room=html.escape(name), time=last.strftime("%H:%M" if today else texts["date_format"]))


def notify_sensors(alerts, sensors, sensor_name):
    """Checks the sensors and sends every new problem in a single message. sensor_name(sensor, lang)."""
    settings = read_settings()
    if not settings["enabled"]:
        return
    lang = settings["lang"]
    found = alerts.check(sensors, settings["events"], time.time())
    if found:
        enqueue(settings, "\n".join(sensor_text(event, sensor_name(sensor, lang), last, lang)
                                    for sensor, event, last in found))


def notify_backup(problem, last_success):
    """True if it was queued."""
    settings = read_settings()
    if not settings["enabled"] or "backup_failed" not in settings["events"]:
        return False
    texts = TEXTS[settings["lang"]]
    last = datetime.fromisoformat(last_success).strftime(texts["date_format"]) if last_success else texts["backup_never"]
    enqueue(settings, texts["backup_failed"].format(reason=texts["backup_error" if problem == "failed" else "backup_" + problem], time=last))
    return True


def delivery_loop():
    while True:
        token, chat, text = pending.get()
        for attempt in range(1, ATTEMPTS + 1):
            try:
                send(token, chat, text)
                break
            except TelegramError as e:
                print(f"Telegram notification failed ({e}), attempt {attempt}", flush=True)
                if str(e) != "err.telegram_network":
                    break   # a wrong token or chat will not fix itself
                if attempt < ATTEMPTS:
                    time.sleep(RETRY_SECONDS)


def start():
    threading.Thread(target=delivery_loop, daemon=True).start()
