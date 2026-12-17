# hausklima

![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![Flask](https://img.shields.io/badge/Flask-3.0-000000?logo=flask&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white)
![Docker Compose](https://img.shields.io/badge/Docker_Compose-2496ED?logo=docker&logoColor=white)
![Zigbee2MQTT](https://img.shields.io/badge/Zigbee2MQTT-2.6-FFC135?logo=zigbee&logoColor=black)
![Mosquitto](https://img.shields.io/badge/Mosquitto-2.0-3C5280?logo=eclipsemosquitto&logoColor=white)
![Chart.js](https://img.shields.io/badge/Chart.js-FF6384?logo=chartdotjs&logoColor=white)
![CoreUI](https://img.shields.io/badge/CoreUI-321FDB?logo=coreui&logoColor=white)
![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)

Web dashboard that logs the temperature and humidity of every room in a house using Zigbee sensors.

The sensors publish their readings to Zigbee2MQTT. The dashboard receives them over MQTT, stores them in SQLite and plots them alongside the outdoor temperature from [Open-Meteo](https://open-meteo.com/).

## Features

- Shows the current temperature and humidity of each sensor, plus outdoor conditions (Open-Meteo, based on the configured location).
- Stores readings every N minutes (configurable from the dashboard) and charts them by date range, with zoom.
- Logs when windows are opened and closed, and changes to thermostats, with a change log of which user made each one.
- Opens and closes the window of a room by itself with a Zigbee contact sensor (for example SONOFF SNZB-04P), linked in Settings → Sensors.
- Sends Telegram messages through your own bot when a window is opened or closed, when the humidity or temperature of a room leaves the recommended range, or when a sensor is disconnected or stops sending data. Each one can be turned on or off (Settings → Notifications).
- Warns in the top bar when a sensor stops reporting, with signal status and an outage log in Settings.
- Shows house metrics: humidity loss and recovery, cooling, and energy per m² from the annual heating bill, for a house or an apartment.
- Supports manual sensors for rooms without a Zigbee sensor.
- Logs Xiaomi Mi Flora plant sensors over Bluetooth (soil moisture, light, fertility, soil temperature) in a dashboard of their own, with an ideal range per plant and a warning when it needs water or fertiliser.
- Has a separate Plants space (picked next to the title in the sidebar) with its own dashboard, history and encyclopedia of preloaded and custom species (care notes and ideal ranges). Each plant has a name, a species, a Mi Flora sensor and a location (a room or outdoors); its warnings and tooltips compare the soil readings and the air of that room with the ranges of its species.
- Has a separate Electricity space for Zigbee smart plugs that measure consumption: current power, voltage and current, kWh of today, yesterday and this month and the history of power and daily consumption. Each price per kWh, with its fixed monthly fee (Settings → Tariff), holds from its date until the next one, so a price change doesn't alter past costs, and Periods adds up the energy and cost of each tariff. The fixed fee is left out unless it is turned on in the same section.
- Tracks heating, hot water and cold water meter readings, with billing periods and consumption calculation. Hot water is rated against the Warmwasserspiegel; cold water is only counted.
- Makes backups on an external disk, without storing twice what did not change. The top bar shows the date of the last one, and the frequency is set in Settings → General.
- Exports temperatures, windows, thermostats, consumption and electricity to CSV.
- Each space (home climate, plants, electricity) has its own settings and sensor list; only the General section is shared.
- Available in Spanish, English and German; the language is picked from the browser.
- Protected with users: administrators, and read-only users who see everything but can't change it.
- Includes an MCP server so that AI agents can query all the data, with sign-in through the users of the dashboard.

## Screenshots

**Dashboard**: current conditions per room, thermostat levels and the last 24 hours.

![Dashboard](docs/screenshots/dashboard.png)

**Temperatures**: history by date range, with window openings and thermostat levels (dark theme).

![Temperatures](docs/screenshots/temperatures.png)

**Consumption**: heating meter consumption per period and per month.

![Consumption](docs/screenshots/consumption.png)

## Architecture

```
Zigbee sensors ──► USB dongle ──► zigbee2mqtt ──► mosquitto ──► panel ──► browser
                                     :8081          :1883        :8082
                                                                   │
                                                          data/climate.db (SQLite)
```

Plant sensors take a separate path: the `theengs` service reads them over the Bluetooth adapter of the host and publishes them to the same mosquitto broker.

| Service       | Image                        | Host port | Role                                      |
|---------------|------------------------------|-----------|-------------------------------------------|
| `mosquitto`   | `eclipse-mosquitto:2.0.20`   | 1883      | MQTT broker                               |
| `zigbee2mqtt` | `koenkk/zigbee2mqtt:2.6.2`   | 8081      | Zigbee → MQTT bridge, with web UI         |
| `theengs`     | `theengs/gateway:v1.8.0.2`   | (host network) | Bluetooth LE to MQTT bridge for plant sensors |
| `panel`       | local build (`panel/`)       | 8082      | Flask + Waitress, API and static frontend |

The frontend is plain static files (CoreUI, Chart.js, chartjs-plugin-zoom, flatpickr) with no build step. The libraries are vendored in `panel/static/vendor`, so the dashboard loads nothing from a CDN.

In `panel/`, `app.py` only puts the parts together and starts them. There is one Python module per subject (rooms, windows, metrics, plants…), which holds its routes and its logic; `common.py`, `database.py`, `live.py` and `config.py` are what they share. The page follows the same split: `static/index.html` has the structure, `static/js/` one script per section (`common.js`, `ui.js` and `components.js` are the shared ones) and `static/js/i18n/` the texts in each language.

## Requirements

- Linux with Docker and the Docker Compose v2 plugin. Tested on a Raspberry Pi running 64-bit Raspberry Pi OS.
- A USB Zigbee coordinator supported by Zigbee2MQTT. This project uses a **SONOFF Zigbee 3.0 USB Dongle Plus MG24** (`ember` adapter).
- Zigbee temperature and humidity sensors.
- Internet access from the host to query Open-Meteo (optional: without it the dashboard still works, but doesn't show the outdoor temperature).

## Installation

1. Clone the repo:

   ```bash
   git clone git@github.com:trucdefou/hausklima.git
   cd hausklima
   ```

2. Create `.env` from the example:

   ```bash
   cp .env.example .env
   chmod 600 .env
   ```

   | Variable         | Description                                                  |
   |------------------|--------------------------------------------------------------|
   | `PANEL_PASSWORD` | Password of the first user, `admin` (see [Users](#users))     |
   | `MCP_INTERNAL_KEY` | Key shared with the MCP server: `openssl rand -hex 32`    |
   | `PUBLIC_URL`     | Optional: HTTPS address of the dashboard, to connect AI agents |
   | `ZIGBEE_DONGLE`  | Stable path to the dongle: run `ls /dev/serial/by-id/` to find it |

3. Create the Zigbee2MQTT configuration at `zigbee2mqtt/data/configuration.yaml`. That folder isn't in the repo because it holds the Zigbee network key:

   ```yaml
   homeassistant:
     enabled: false
   mqtt:
     base_topic: zigbee2mqtt
     server: mqtt://mosquitto:1883
   serial:
     port: /dev/ttyACM0   # path inside the container; don't change it
     adapter: ember       # depends on your dongle
   frontend:
     enabled: true
     port: 8080
   availability:
     enabled: true
     passive:
       timeout: 120   # minutes without data before a battery sensor counts as offline
   advanced:
     log_level: info
     last_seen: ISO_8601_local   # real time of each reading
     network_key: GENERATE
     pan_id: GENERATE
     ext_pan_id: GENERATE
   ```

4. Create the data folder before the first start. If Docker creates it, it ends up owned by root and the dashboard (which runs as user 1000) can't write to it:

   ```bash
   mkdir -p data
   ```

5. Start the services:

   ```bash
   docker compose up -d --build
   ```

6. Pair the sensors from the Zigbee2MQTT UI at `http://<host>:8081` (*Permit join*).

7. Open the dashboard at `http://<host>:8082` and give each sensor a room name. The dashboard settings also let you set the location (for outdoor weather), the logging interval and the reference ranges for temperature and humidity.

## Sensors in one place, dashboard on a server

By default everything runs on one machine. The sensors can also stay in the house and the dashboard run on a server on the internet:

```
House                                                     Server
sensors ──► zigbee2mqtt / theengs ──► mosquitto ──TLS──► mosquitto ──► panel ──► caddy ──► browser
                                                 :8883                                :443
```

- Zigbee2MQTT doesn't change: it publishes to the broker of the house, which forwards the readings encrypted with a key shared with the server.
- The connection goes out from the house, so its router needs no open ports. It only goes one way: the server can't control the Zigbee network.
- Without internet, the broker of the house keeps the messages and sends them later. They are then stored with their real time. Plant sensors send none, so the `plant-times` service adds the time at which each message arrives.
- One house per server.

**Server** (a domain pointing to it, and ports 80, 443 and 8883 open):

```bash
git clone https://github.com/trucdefou/hausklima.git && cd hausklima
cp .env.server.example .env && chmod 600 .env   # fill it in
mkdir -p data                                   # must belong to the user 1000
docker compose up -d --build
```

**House** (the machine with the Zigbee dongle): follow [Installation](#installation) with `cp .env.house.example .env` in step 2 and without steps 4 and 7. `HOUSE_ID` and `HOUSE_KEY` must be the same on both sides. `docker compose logs mosquitto` on the server shows `New client connected ... as house-<HOUSE_ID>` when it works.

The readings use the local time of the house: `TZ` in both compose files must be the one of the house.

**Moving an existing installation**: run `docker compose down` in the house, copy its `data/` folder to the server, replace `.env` on both sides and start the server first. The sensors don't have to be paired again, because `zigbee2mqtt/data/` stays in the house.

## Plant sensors (Mi Flora)

The Xiaomi Mi Flora / Flower Care sensor (HHCCJCY01, sold "for the Mijia app") uses Bluetooth LE, not Zigbee. The `theengs` service ([Theengs Gateway](https://gateway.theengs.io/)) listens to its advertisements with the Bluetooth adapter built into the Raspberry Pi and publishes them to mosquitto under `home/TheengsGateway/BTtoMQTT/<MAC>`. It doesn't pair or connect to the sensor, so the app and the battery are not affected.

1. Make sure Bluetooth is on in the host:

   ```bash
   bluetoothctl show          # must show "Powered: yes"
   sudo rfkill unblock bluetooth
   sudo systemctl enable --now bluetooth
   ```

2. Place the sensor within about 10 m of the Pi (walls reduce the range a lot) and start the services with `docker compose up -d`.
3. Check that the data arrives (the sensor advertises about once a minute):

   ```bash
   docker run --rm --network host eclipse-mosquitto:2.0.20 mosquitto_sub -h 127.0.0.1 -t 'home/TheengsGateway/#' -v
   ```

   A Mi Flora shows up with `"model_id":"HHCCJCY01HHCC"` and the fields `moi` (soil moisture %), `lux`, `fer` (conductivity µS/cm) and `tempc`.
4. In the dashboard, switch to **Plants** with the selector next to the title in the sidebar (the home space only shows the rooms). Press **Create plant** on the sensor card (or **New plant**), give it a name, the room where it stands (or outdoors) and its species from the **Encyclopedia**, which comes with common houseplants preloaded; duplicate one there to adjust its ranges. A plant without a species uses generic ranges. A sensor can move to another plant: each one keeps its own history.

If nothing arrives, set `PUBLISH_ALL=true` and `LOG_LEVEL=DEBUG` for `theengs` in `docker-compose.yml` to see what it receives. Battery level is not included in the passive advertisements, so it usually shows as empty.

## Telegram notifications

1. In Telegram, talk to [@BotFather](https://t.me/BotFather), send `/newbot` and copy the token it gives you.
2. Write any message to your new bot: Telegram does not let a bot start a conversation.
3. In the dashboard, open **Settings → Notifications**, paste the token and press **Detect chat** (or type the chat ID).
4. Press **Send test**, choose what to be notified about, turn the notifications on and save.

Humidity and temperature use the recommended ranges of **Settings → Rooms and climate**. A room is notified once, after 15 minutes out of range, and again only after it has returned to the range.

There are separate notifications for sensor problems in rooms and plants, all off by default:

- **Room sensor disconnected**: Zigbee2MQTT reports the sensor as offline (it needs `availability` enabled in Zigbee2MQTT).
- **Room sensor stops sending data**: 2 hours without data although Zigbee2MQTT does not report the sensor as offline, for example because Zigbee2MQTT or the MQTT broker is down.
- **Plant sensor stops sending data**: 24 hours without data from a Mi Flora assigned to a plant. The limit is longer because its reception is patchy.

They wait 5 extra minutes to ignore brief drops. Each problem is notified once, and again only after the sensor has come back.

The token is stored in `data/telegram.json` and is never sent back to the browser. If another program already receives messages with the same token, sending still works, but type the chat ID by hand: detecting it interferes with that program.

## Users

The first time it starts, the dashboard creates the user `admin` with the `PANEL_PASSWORD` of `.env`. After that the variable is no longer used: passwords are changed in **Settings → Users and access**, where administrators also create users, deactivate them and revoke their access.

Changing a password or deactivating a user closes their sessions and revokes their agents and tokens at once.

If you lose the password of the only administrator, stop the dashboard, delete `data/auth.db` and start it again: `admin` is created again with `PANEL_PASSWORD`. Every other user and token is lost.

## AI agents (MCP)

The `mcp` service lets an AI agent query the data: current state, history of rooms, plants and electricity, windows, thermostats, heating and water, house metrics and free SQL queries. Everything is **read-only**, and the Telegram token, the passwords and the coordinates of the house are never included.

1. Set `MCP_INTERNAL_KEY` in `.env` (`openssl rand -hex 32`). It is the key the two containers share.
2. Set `PUBLIC_URL` to the HTTPS address of the dashboard, e.g. `https://house.example.com`.
3. Send `/mcp` and its metadata to the port 8093 of this machine, and everything else to the dashboard (8082). In a Cloudflare Tunnel, add a public hostname **above** the one of the dashboard, with the same hostname:

   | Field   | Value                                             |
   |---------|---------------------------------------------------|
   | Path    | `^/(mcp\|\.well-known/oauth-protected-resource)`   |
   | Service | `http://localhost:8093`                           |

   If Cloudflare Access or bot protection covers that hostname, it has to let through `/mcp`, `/oauth/` and `/.well-known/`.
4. Run `docker compose up -d --build`.

Then connect the agent:

- **Agents that can sign in (OAuth)**: add a remote MCP server (Streamable HTTP) with the address `https://house.example.com/mcp`, and sign in with a user of the dashboard.
- **Agents that can't sign in**: create a token in **Settings → Users and access** and send it in the header `Authorization: Bearer <token>`. On this machine it also works without `PUBLIC_URL`, at `http://localhost:8093/mcp`.

What an agent reads is sent to its AI provider. Connected agents and tokens are listed, and can be revoked, in the same section. Administrators also see there what each agent asked during the last 90 days.

## Data

Everything the dashboard generates lives in `data/`:

| File             | Contents                                                     |
|------------------|--------------------------------------------------------------|
| `climate.db`     | SQLite database with readings, windows, thermostats, meters, plant readings and smart plug readings |
| `auth.db`        | Users, and hashes of passwords and access tokens (keep it private) |
| `config.json`    | Location, room names, interval and ranges                    |
| `telegram.json`  | Telegram bot token, chats and events to notify (keep it private) |
| `climate_alerts.json` | Rooms already notified as out of range                   |
| `sensor_alerts.json` | Sensors already notified as disconnected or without data  |
| `backup.json`    | Frequency of the backups                                     |
| `backup_status.json` | Result of the last backup and date of the next one       |
| `.session_key`   | Key used to sign session cookies (created automatically)     |

The easiest way to keep it safe is the [backup service](#backups). To copy it by hand, stop the dashboard (`docker compose stop panel`), because recent changes may still be in the `-wal` files next to each database, and copy `data/` and `zigbee2mqtt/data/`. Without the latter you'd have to pair all the sensors again.

## Backups

The optional `backup` service stores the history, the settings, the users and the Zigbee network (`data/` and `zigbee2mqtt/data/`) on an external disk with [restic](https://restic.net). The disk is mounted only while it copies, and every backup is verified by reading it back. All the backups of the last 30 days are kept, and one per month of the older ones.

The backups have **no password**: whoever has the disk can read them. That is why `.env`, the Telegram settings and the key of the sessions are left out. The location of the house, the hashes of the passwords and the key of the Zigbee network are included.

1. Connect a USB or SATA disk with a label (`lsblk -o NAME,LABEL`). What it already has is not touched.
2. Set these variables in `.env`:

   ```bash
   COMPOSE_PROFILES=backup
   BACKUP_DISK=<label of the disk>
   ```
3. Run `docker compose up -d --build`.

The backups go to the folder `hausklima/backup/restic` of the disk (`BACKUP_FOLDER` changes `hausklima/backup`). The icon in the top bar shows the last one and can start another; a failed one is retried every hour, and can be notified by Telegram (Settings → Notifications).

To restore, extract a backup into `restored/` (add its ID from `docker compose run --rm backup list` for one that is not the last):

```bash
docker compose run --rm -v "$PWD/restored:/restored" backup restore
docker compose stop
sudo cp -a restored/hausklima/. .
docker compose up -d
```

Before copying, delete `data/climate.db-wal` and `data/climate.db-shm` if they exist. On a new machine, install the project first, with its `.env`. Afterwards sign in again and set up Telegram. On any other computer with restic: `restic --insecure-no-password -r <disk>/hausklima/backup/restic restore latest --target restored`.

The service has no network, but it runs as root with permission to mount disks, so it is apart from the dashboard.

## Security

- Mosquitto accepts anonymous connections (`allow_anonymous true`). It's meant for a local network: don't expose port 1883 to the internet.
- The Zigbee2MQTT UI (8081) has no password.
- The MCP server only listens on this machine (port 8093). Publish it over HTTPS, never directly on the network.
- The dashboard uses plain HTTP without TLS. To access it from outside your home, use a VPN (WireGuard, Tailscale) or a reverse proxy with HTTPS.

## License

[GNU AGPL v3](LICENSE)
