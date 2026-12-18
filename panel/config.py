"""Settings of the house, stored in data/config.json, and the names that depend on them."""
import json
import os
from copy import deepcopy

from common import DATA_DIR, write_atomic

CONFIG_PATH = os.path.join(DATA_DIR, "config.json")
OUTDOOR = "outdoor"
OUTDOOR_NAME = {"es": "Afuera", "en": "Outdoors", "de": "Außen"}
DEFAULT_CONFIG = {
    "place": {"name": "Wiesbaden, Hessen, Deutschland", "lat": 50.0826, "lon": 8.24,
                  "names": {"es": "Wiesbaden, Hessen, Alemania", "en": "Wiesbaden, Hesse, Germany",
                              "de": "Wiesbaden, Hessen, Deutschland"}},
    "rooms": {},
    "include_monthly_fee": False,   # adds the fixed fee of the tariff to the electricity costs of Periods
    "plug_names": {},   # IEEE address of a smart plug -> name given in the dashboard (otherwise the one in Zigbee2MQTT)
    "plug_rooms": {},   # IEEE address of a smart plug -> the room it is in (the id of that room's climate sensor)
    "interval_minutes": 5,
    "live_seconds": 10,    # how often the browser checks for new data (does not affect what is stored)
    "manual_sensors": [],   # ids of sensors whose records are entered by hand (e.g. "manual_1a2b3c4d")
    # recommended ranges, drawn as a reference on the chart of each metric
    "humidity_ref": {"min": 40, "max": 60},
    "temp_ref": {"min": 18, "max": 22},
    "move_in_date": "",    # YYYY-MM-DD: consumption before this date belonged to the previous tenant
    # m2_meters: floor area per heating meter; m2_building is only used if is_apartment
    "home": {"is_apartment": False, "m2_total": None, "m2_building": None, "m2_meters": {}, "people": None, "energy": None},
    # Warmwasserspiegel (co2online) per year: limit in m³/year for categories A, B and C, from 1 to 5 people. Above that, D.
    "water_benchmarks": {"2024": {
        "house": [[10, 13, 18], [17, 26, 36], [29.7, 40, 53], [40, 56, 85], [50, 70, 100]],
        "apartment": [[7.3, 11, 17], [15, 23, 33.6], [21.6, 32.7, 47.2], [26, 40, 59], [32.9, 50, 74.5]],
    }},
    # Heizspiegel (co2online) per billing year: limits A, B and C in kWh and € per m² and year, by building floor-area band
    "heizspiegels": {
        "2023": {"edition": 2024, "min_m2": 100, "bands": [
            {"until": 250, "rows": {
                "Erdgas": {"kwh": [78, 143, 230], "cost": [13.1, 21.3, 31.9]},
                "Heizöl": {"kwh": [95, 148, 230], "cost": [13.0, 18.3, 26.1]},
                "Fernwärme": {"kwh": [66, 123, 197], "cost": [10.3, 16.7, 24.5]},
                "Wärmepumpe": {"kwh": [19, 39, 101], "cost": [8.0, 15.2, 29.9]},
                "Holzpellets": {"kwh": [71, 130, 219], "cost": [8.9, 13.3, 19.6]},
            }},
            {"until": 500, "rows": {
                "Erdgas": {"kwh": [76, 137, 218], "cost": [12.5, 20.1, 29.6]},
                "Heizöl": {"kwh": [89, 141, 217], "cost": [12.1, 17.2, 24.3]},
                "Fernwärme": {"kwh": [63, 117, 191], "cost": [9.9, 16.2, 23.9]},
                "Wärmepumpe": {"kwh": [18, 37, 97], "cost": [7.7, 14.0, 29.0]},
                "Holzpellets": {"kwh": [67, 119, 205], "cost": [8.2, 12.0, 18.0]},
            }},
            {"until": 1000, "rows": {
                "Erdgas": {"kwh": [73, 131, 205], "cost": [11.9, 19.0, 27.6]},
                "Heizöl": {"kwh": [84, 135, 205], "cost": [11.2, 16.3, 22.7]},
                "Fernwärme": {"kwh": [60, 113, 186], "cost": [9.6, 15.7, 23.5]},
                "Wärmepumpe": {"kwh": [18, 36, 93], "cost": [7.5, 13.0, 28.2]},
            }},
            {"until": None, "rows": {
                "Erdgas": {"kwh": [72, 128, 197], "cost": [11.6, 18.4, 26.4]},
                "Heizöl": {"kwh": [80, 132, 197], "cost": [10.7, 15.7, 21.7]},
                "Fernwärme": {"kwh": [58, 110, 183], "cost": [9.4, 15.4, 23.2]},
                "Wärmepumpe": {"kwh": [17, 35, 90], "cost": [7.3, 12.4, 27.7]},
            }},
        ]},
        "2024": {"edition": 2025, "min_m2": 80, "bands": [
            {"until": 150, "rows": {
                "Erdgas": {"kwh": [62, 121, 207], "cost": [6.9, 13.6, 23.2]},
                "Heizöl": {"kwh": [100, 165, 263], "cost": [9.9, 16.4, 26.1]},
                "Fernwärme": {"kwh": [38, 89, 191], "cost": [6.4, 15.2, 32.5]},
                "Wärmepumpe": {"kwh": [20, 36, 82], "cost": [5.1, 9.2, 21.1]},
                "Holzpellets": {"kwh": [74, 148, 249], "cost": [4.4, 8.8, 14.8]},
            }},
            {"until": 250, "rows": {
                "Erdgas": {"kwh": [64, 116, 187], "cost": [7.2, 13.0, 21.0]},
                "Heizöl": {"kwh": [92, 142, 220], "cost": [9.1, 14.1, 21.8]},
                "Fernwärme": {"kwh": [41, 94, 169], "cost": [7.0, 16.1, 28.7]},
                "Wärmepumpe": {"kwh": [18, 33, 77], "cost": [4.6, 8.5, 19.8]},
                "Holzpellets": {"kwh": [72, 126, 219], "cost": [4.3, 7.5, 13.0]},
            }},
            {"until": 500, "rows": {
                "Erdgas": {"kwh": [61, 114, 185], "cost": [9.0, 14.7, 22.3]},
                "Heizöl": {"kwh": [78, 123, 197], "cost": [10.3, 14.7, 22.0]},
                "Fernwärme": {"kwh": [36, 112, 203], "cost": [7.8, 17.5, 29.5]},
                "Wärmepumpe": {"kwh": [17, 30, 69], "cost": [6.3, 9.7, 19.7]},
                "Holzpellets": {"kwh": [60, 113, 196], "cost": [5.8, 8.8, 13.3]},
            }},
            {"until": None, "rows": {
                "Erdgas": {"kwh": [59, 115, 177], "cost": [8.7, 14.8, 21.5]},
                "Heizöl": {"kwh": [68, 127, 198], "cost": [9.3, 15.1, 22.2]},
                "Fernwärme": {"kwh": [46, 87, 144], "cost": [9.7, 16.3, 25.7]},
            }},
        ]},
    },
}
HEIZ_SOURCES = ("Erdgas", "Heizöl", "Fernwärme", "Wärmepumpe", "Holzpellets")


def read_config():
    try:
        with open(CONFIG_PATH, encoding="utf-8") as f:
            cfg = json.load(f)
    except (OSError, ValueError):
        cfg = {}
    if "water_benchmark" in cfg:   # previous format: a single table, the 2024 one
        cfg.setdefault("water_benchmarks", {"2024": cfg.pop("water_benchmark")})
    for key, value in DEFAULT_CONFIG.items():
        cfg.setdefault(key, deepcopy(value))
    return cfg


def name_of(sensor, cfg, lang="es"):
    if sensor == OUTDOOR:
        return OUTDOOR_NAME.get(lang, "Outdoor")
    return cfg["rooms"].get(sensor) or f"Sensor {sensor[-4:]}"


def save_config(cfg):
    write_atomic(CONFIG_PATH, json.dumps(cfg, ensure_ascii=False, indent=2))
