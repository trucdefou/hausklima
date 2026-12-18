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

Web dashboard that records the temperature and humidity of each room in a house. Zigbee sensors supply the readings.

The sensors send their readings to Zigbee2MQTT. The dashboard receives them over MQTT and stores them in SQLite. It shows them in charts together with the outdoor temperature from [Open-Meteo](https://open-meteo.com/).

## Features

**Rooms and climate**

- Shows the current temperature and humidity of each sensor. It also shows the outdoor weather from Open-Meteo for the location in the settings.
- Stores the readings at an interval that you set in the dashboard. It shows them in charts for a date range, with zoom.
- Records when a window opens and closes, and each change of a thermostat. A change log shows which user made each change.
- Opens and closes the window of a room automatically with a Zigbee contact sensor, for example the SONOFF SNZB-04P. You link the sensor to its room in Settings → Sensors.
- Accepts manual sensors for rooms that have no Zigbee sensor.
- Shows house metrics: loss and recovery of humidity, cooling, and energy per m² from the annual heating bill. It works for a house or for an apartment.
- Records the readings of the heating, hot water and cold water meters, with billing periods and the consumption of each period. It compares hot water with the Warmwasserspiegel. It only counts cold water.

**Alerts**

- Sends Telegram messages through your own bot. A message can tell you that a window opened or closed. It can tell you that the humidity or temperature of a room is out of the recommended range. It can also tell you that a sensor is disconnected or sends no data. You turn each message on or off in Settings → Notifications.
- Shows a warning in the top bar when a sensor stops reporting. Settings shows the signal status and a log of outages.

**Plants and electricity**

- Records Xiaomi Mi Flora plant sensors over Bluetooth: soil moisture, light, fertility and soil temperature.
- Plants have a separate space. You select it next to the title in the sidebar. It has its own dashboard, history and encyclopedia. The encyclopedia has preloaded species and your own species, with care notes and ideal ranges.
- Each plant has a name, a species, a Mi Flora sensor and a location (a room or outdoors). The warnings and tooltips compare the soil readings and the air of that room with the ranges of its species. A warning shows when a plant needs water or fertiliser.
- Electricity has a separate space for Zigbee smart plugs that measure consumption. It shows the current power, voltage and current, the kWh of today, yesterday and this month, and the history of power and daily consumption.
- Each price per kWh, with its fixed monthly fee, applies from its date until the next price (Settings → Tariff). Thus a new price does not change the cost of the past. Periods adds the energy and the cost of each tariff. The total includes the fixed fee only if you turn it on in the same section.
- Each space (home climate, plants, electricity) has its own settings and list of sensors. Only the General section is shared.

**Interface**

- Works on a phone and on a computer. On a phone, a bar at the bottom of the screen gives the main sections. You swipe a row of the window table to the left to edit or delete it.
- Has themes with different colours, and a light and a dark mode.
- Charts have period presets, a name at the end of each line, and one Controls button for the other settings. When you change the metric, the lines and the axes move to the new values.
- You hold a button to delete an entry or to open a window by hand. This prevents accidental clicks.
- Is available in Spanish, English and German. At first the dashboard uses the language of the browser. You can change it in the top bar.

**Data and access**

- Makes backups on an external disk. A backup does not store again the data that did not change. The top bar shows the date of the last backup. You set the frequency in Settings → General.
- Exports temperatures, windows, thermostats, consumption and electricity to CSV.
- Uses users: administrators, and read-only users who see all the data but cannot change it.
- Includes an MCP server that lets AI agents read all the data. The agents sign in with the users of the dashboard.

## Screenshots

**Dashboard**: current conditions in each room, the window indicator and the thermostat levels. The window of Bad is open.

![Dashboard](docs/screenshots/dashboard-desktop.png)

**Temperatures**: history for a date range, with the window openings and the thermostat levels (dark mode).

![Temperatures](docs/screenshots/temperatures-dark.png)

**Windows**: openings with their duration and their effect on the temperature of the room.

![Windows](docs/screenshots/windows.png)

**Phone**: the dashboard, and the window table with a row swiped to show its edit and delete buttons.

![Phone](docs/screenshots/mobile.png)

## Architecture

```
Zigbee sensors ──► USB dongle ──► zigbee2mqtt ──► mosquitto ──► panel ──► browser
                                     :8081          :1883        :8082
                                                                   │
                                                          data/climate.db (SQLite)
```

Plant sensors use a different path. The `theengs` service reads them with the Bluetooth adapter of the host. It sends the readings to the same mosquitto broker.

| Service       | Image                        | Host port | Role                                      |
|---------------|------------------------------|-----------|-------------------------------------------|
| `mosquitto`   | `eclipse-mosquitto:2.0.20`   | 1883      | MQTT broker                               |
| `zigbee2mqtt` | `koenkk/zigbee2mqtt:2.6.2`   | 8081      | Zigbee → MQTT bridge, with web UI         |
| `theengs`     | `theengs/gateway:v1.8.0.2`   | (host network) | Bluetooth LE to MQTT bridge for plant sensors |
| `panel`       | local build (`panel/`)       | 8082      | Flask + Waitress, API and static frontend |

The frontend is static files with no build step: CoreUI, Chart.js, chartjs-plugin-zoom and flatpickr. The libraries are in `panel/static/vendor`, so the dashboard loads nothing from a CDN.

In `panel/`, `app.py` only connects the parts and starts them. Each subject (rooms, windows, metrics, plants…) has one Python module with its routes and its logic. The shared modules are `common.py`, `database.py`, `live.py` and `config.py`.

The page has the same structure. `static/index.html` holds the layout. `static/js/` holds one script for each section, and `common.js`, `ui.js` and `components.js` are shared. `static/js/i18n/` holds the texts in each language.

## Requirements

- Linux with Docker and the Docker Compose v2 plugin. We tested it on a Raspberry Pi with 64-bit Raspberry Pi OS.
- A USB Zigbee coordinator that Zigbee2MQTT supports. This project uses a **SONOFF Zigbee 3.0 USB Dongle Plus MG24** (`ember` adapter).
- Zigbee temperature and humidity sensors.
- Internet access from the host to Open-Meteo. This is optional: without it, the dashboard works but does not show the outdoor temperature.

## Installation

1. Clone the repository:

   ```bash
   git clone git@github.com:trucdefou/hausklima.git
   cd hausklima
   ```

2. Make `.env` from the example:

   ```bash
   cp .env.example .env
   chmod 600 .env
   ```

   | Variable         | Description                                                  |
   |------------------|--------------------------------------------------------------|
   | `PANEL_PASSWORD` | Password of the first user, `admin` (see [Users](#users))     |
   | `MCP_INTERNAL_KEY` | Key that the dashboard and the MCP server share: `openssl rand -hex 32` |
   | `PUBLIC_URL`     | Optional: HTTPS address of the dashboard, to connect AI agents |
   | `ZIGBEE_DONGLE`  | Stable path to the dongle. Run `ls /dev/serial/by-id/` to find it |

3. Make the Zigbee2MQTT configuration at `zigbee2mqtt/data/configuration.yaml`. That folder is not in the repository because it holds the Zigbee network key:

   ```yaml
   homeassistant:
     enabled: false
   mqtt:
     base_topic: zigbee2mqtt
     server: mqtt://mosquitto:1883
   serial:
     port: /dev/ttyACM0   # path inside the container; do not change it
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

4. Make the data folder before the first start. If Docker makes it, root owns it. Then the dashboard, which runs as user 1000, cannot write to it:

   ```bash
   mkdir -p data
   ```

5. Start the services:

   ```bash
   docker compose up -d --build
   ```

6. Pair the sensors in the Zigbee2MQTT UI at `http://<host>:8081` (*Permit join*).

7. Open the dashboard at `http://<host>:8082` and give each sensor a room name. In the settings of the dashboard you also set the location (for the outdoor weather), the recording interval and the reference ranges for temperature and humidity.

## Sensors in the house, dashboard on a server

By default, all the services run on one machine. You can also keep the sensors in the house and run the dashboard on a server on the internet:

```
House                                                     Server
sensors ──► zigbee2mqtt / theengs ──► mosquitto ──TLS──► mosquitto ──► panel ──► caddy ──► browser
                                                 :8883                                :443
```

- Zigbee2MQTT does not change. It sends the readings to the broker of the house. That broker sends them to the server, encrypted with a key that the house and the server share.
- The house starts the connection, so its router needs no open ports. The data goes in one direction only: the server cannot control the Zigbee network.
- If the internet connection fails, the broker of the house keeps the messages and sends them later. The dashboard then stores them with their real time.
- Plant sensors send no time. For them, the `plant-times` service adds the time at which each message arrives.
- One server holds one house.

**Server** (a domain that points to it, and the ports 80, 443 and 8883 open):

```bash
git clone https://github.com/trucdefou/hausklima.git && cd hausklima
cp .env.server.example .env && chmod 600 .env   # fill it in
mkdir -p data                                   # must belong to the user 1000
docker compose up -d --build
```

**House** (the machine with the Zigbee dongle): do the steps of [Installation](#installation), but use `cp .env.house.example .env` in step 2 and skip steps 4 and 7. `HOUSE_ID` and `HOUSE_KEY` must be the same on the two sides. When the connection works, `docker compose logs mosquitto` on the server shows `New client connected ... as house-<HOUSE_ID>`.

The readings use the local time of the house. Thus `TZ` in the two compose files must be the time zone of the house.

**Move an installation to a server**:

1. Run `docker compose down` in the house.
2. Copy its `data/` folder to the server.
3. Replace `.env` on the two sides.
4. Start the server first.

You do not have to pair the sensors again, because `zigbee2mqtt/data/` stays in the house.

## Plant sensors (Mi Flora)

The Xiaomi Mi Flora / Flower Care sensor (HHCCJCY01, sold "for the Mijia app") uses Bluetooth LE, not Zigbee. The `theengs` service ([Theengs Gateway](https://gateway.theengs.io/)) receives its advertisements with the Bluetooth adapter of the Raspberry Pi. It sends them to mosquitto under `home/TheengsGateway/BTtoMQTT/<MAC>`. It does not pair or connect to the sensor, so the app and the battery are not affected.

1. Make sure that Bluetooth is on in the host:

   ```bash
   bluetoothctl show          # must show "Powered: yes"
   sudo rfkill unblock bluetooth
   sudo systemctl enable --now bluetooth
   ```

2. Put the sensor at a maximum of approximately 10 m from the Pi. Walls decrease the range much. Start the services with `docker compose up -d`.
3. Make sure that the data arrives. The sensor sends an advertisement approximately once a minute:

   ```bash
   docker run --rm --network host eclipse-mosquitto:2.0.20 mosquitto_sub -h 127.0.0.1 -t 'home/TheengsGateway/#' -v
   ```

   A Mi Flora shows `"model_id":"HHCCJCY01HHCC"` and the fields `moi` (soil moisture %), `lux`, `fer` (conductivity µS/cm) and `tempc`.
4. In the dashboard, select **Plants** next to the title in the sidebar. The home space shows only the rooms.
5. Push **Create plant** on the sensor card (or **New plant**). Give the plant a name, the room where it is (or outdoors) and its species from the **Encyclopedia**. The encyclopedia has common houseplants preloaded. To change the ranges of a species, duplicate it there.

A plant without a species uses general ranges. You can move a sensor to a different plant. Each plant keeps its own history.

If no data arrives, set `PUBLISH_ALL=true` and `LOG_LEVEL=DEBUG` for `theengs` in `docker-compose.yml`. The log then shows what it receives. The passive advertisements do not include the battery level, so the battery usually shows as empty.

## Telegram notifications

1. In Telegram, send `/newbot` to [@BotFather](https://t.me/BotFather) and copy the token that it gives you.
2. Send a message to your new bot. Telegram does not let a bot start a conversation.
3. In the dashboard, open **Settings → Notifications**. Paste the token and push **Detect chat**, or type the chat ID.
4. Push **Send test**. Select the events for notification, turn on the notifications and save.

Humidity and temperature use the recommended ranges of **Settings → Rooms and climate**. The dashboard sends a notification for a room after 15 minutes out of range. It sends the next one only after the room comes back into the range.

There are separate notifications for problems with the sensors of rooms and plants. They are all off by default:

- **Room sensor disconnected**: Zigbee2MQTT reports the sensor as offline. This needs `availability` on in Zigbee2MQTT.
- **Room sensor stops sending data**: 2 hours without data, but Zigbee2MQTT does not report the sensor as offline. A possible cause is that Zigbee2MQTT or the MQTT broker does not run.
- **Plant sensor stops sending data**: 24 hours without data from a Mi Flora that has a plant. The limit is longer because its reception is not regular.

The dashboard waits 5 more minutes to ignore short interruptions. It sends one notification for each problem. It sends the next one only after the sensor is back.

The dashboard stores the token in `data/telegram.json` and never sends it to the browser. Another program can receive messages with the same token. In that case, sending still works, but type the chat ID manually: the detection interferes with that program.

## Users

At the first start, the dashboard makes the user `admin` with the `PANEL_PASSWORD` of `.env`. After that, the dashboard does not use this variable.

You change passwords in **Settings → Users and access**. There, administrators also make users, deactivate them and remove their access.

When a password changes or an administrator deactivates a user, the dashboard immediately closes the sessions of that user. It also revokes the agents and tokens of that user.

If you lose the password of the only administrator:

1. Stop the dashboard.
2. Delete `data/auth.db`.
3. Start the dashboard. It makes `admin` again with `PANEL_PASSWORD`.

All the other users and tokens are lost.

## AI agents (MCP)

The `mcp` service lets an AI agent read the data: the current state, the history of rooms, plants and electricity, windows, thermostats, heating and water, house metrics and SQL queries. All the access is **read-only**. The agent never gets the Telegram token, the passwords or the coordinates of the house.

1. Set `MCP_INTERNAL_KEY` in `.env` (`openssl rand -hex 32`). The two containers share this key.
2. Set `PUBLIC_URL` to the HTTPS address of the dashboard, for example `https://house.example.com`.
3. Send `/mcp` and its metadata to the port 8093 of this machine, and all the other paths to the dashboard (8082). In a Cloudflare Tunnel, add a public hostname **above** the hostname of the dashboard, with the same hostname:

   | Field   | Value                                             |
   |---------|---------------------------------------------------|
   | Path    | `^/(mcp\|\.well-known/oauth-protected-resource)`   |
   | Service | `http://localhost:8093`                           |

   If Cloudflare Access or bot protection covers that hostname, it must allow `/mcp`, `/oauth/` and `/.well-known/`.
4. Run `docker compose up -d --build`.

Then connect the agent:

- **Agents that can sign in (OAuth)**: add a remote MCP server (Streamable HTTP) with the address `https://house.example.com/mcp`. Sign in with a user of the dashboard.
- **Agents that cannot sign in**: make a token in **Settings → Users and access**. Send it in the header `Authorization: Bearer <token>`. On this machine, the token also works without `PUBLIC_URL`, at `http://localhost:8093/mcp`.

The agent sends what it reads to its AI provider. The same section lists the connected agents and tokens, and you can revoke them there. Administrators also see there the questions of each agent during the last 90 days.

## Data

The dashboard keeps all its data in `data/`:

| File             | Contents                                                     |
|------------------|--------------------------------------------------------------|
| `climate.db`     | SQLite database with readings, windows, thermostats, meters, plant readings and smart plug readings |
| `auth.db`        | Users, and hashes of passwords and access tokens (keep it private) |
| `config.json`    | Location, room names, interval and ranges                    |
| `telegram.json`  | Telegram bot token, chats and events for notification (keep it private) |
| `climate_alerts.json` | Rooms that already have a notification for out of range  |
| `sensor_alerts.json` | Sensors that already have a notification for no connection or no data |
| `backup.json`    | Frequency of the backups                                     |
| `backup_status.json` | Result of the last backup and date of the next backup    |
| `.session_key`   | Key that signs the session cookies (made automatically)      |

The easiest way to keep the data safe is the [backup service](#backups).

To copy the data manually, stop the dashboard first (`docker compose stop panel`). The recent changes can still be in the `-wal` files next to each database. Copy `data/` and `zigbee2mqtt/data/`. Without `zigbee2mqtt/data/`, you must pair all the sensors again.

## Backups

The optional `backup` service stores the history, the settings, the users and the Zigbee network (`data/` and `zigbee2mqtt/data/`) on an external disk with [restic](https://restic.net). The service mounts the disk only while it copies. It reads each backup again to verify it. It keeps all the backups of the last 30 days, and one backup for each older month.

The backups have **no password**: a person who has the disk can read them. For this reason, the backups do not include `.env`, the Telegram settings and the session key. They include the location of the house, the hashes of the passwords and the key of the Zigbee network.

1. Connect a USB or SATA disk that has a label (`lsblk -o NAME,LABEL`). The service does not touch the data that is already on the disk.
2. Set these variables in `.env`:

   ```bash
   COMPOSE_PROFILES=backup
   BACKUP_DISK=<label of the disk>
   ```
3. Run `docker compose up -d --build`.

The backups go to the folder `hausklima/backup/restic` of the disk. `BACKUP_FOLDER` changes `hausklima/backup`.

The icon in the top bar shows the last backup and can start a new one. The service tries a failed backup again every hour. A Telegram notification can tell you about a failed backup (Settings → Notifications).

To restore, extract a backup into `restored/`. For a backup that is not the last one, add its ID from `docker compose run --rm backup list`:

```bash
docker compose run --rm -v "$PWD/restored:/restored" backup restore
docker compose stop
sudo cp -a restored/hausklima/. .
docker compose up -d
```

Before you copy, delete `data/climate.db-wal` and `data/climate.db-shm` if they exist. On a new machine, install the project with its `.env` first. After the restore, sign in again and configure Telegram.

On a different computer with restic, run `restic --insecure-no-password -r <disk>/hausklima/backup/restic restore latest --target restored`.

The service has no network. But it runs as root with permission to mount disks, so it is separate from the dashboard.

## Security

- Mosquitto accepts anonymous connections (`allow_anonymous true`). It is for a local network. Do not expose the port 1883 to the internet.
- The Zigbee2MQTT UI (8081) has no password.
- The MCP server listens only on this machine (port 8093). Publish it over HTTPS, never directly on the network.
- The dashboard uses HTTP without TLS. For access from outside your home, use a VPN (WireGuard, Tailscale) or a reverse proxy with HTTPS.

## License

[GNU AGPL v3](LICENSE)
