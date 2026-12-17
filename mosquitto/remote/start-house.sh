#!/bin/sh
# Broker of the house: receives the sensors locally and forwards them to the server, encrypted with the shared key.
# It only sends. Nothing on the server can reach the Zigbee network.
set -eu
: "${SERVER_HOST:?}" "${HOUSE_ID:?}" "${HOUSE_KEY:?}"
conf=/mosquitto/house.conf
cat > "$conf" <<EOF
persistence true
persistence_location /mosquitto/data/
autosave_interval 300
log_dest stdout

listener 1883
allow_anonymous true

# While the server can't be reached, the messages wait here, also across restarts
queue_qos0_messages true
upgrade_outgoing_qos true
max_queued_messages 100000

connection $HOUSE_ID
address $SERVER_HOST:${SERVER_MQTT_PORT:-8883}
bridge_identity $HOUSE_ID
bridge_psk $HOUSE_KEY
bridge_tls_version tlsv1.2
remote_clientid house-$HOUSE_ID
local_clientid bridge-$HOUSE_ID
bridge_protocol_version mqttv311
cleansession false
notifications false
try_private false
restart_timeout 5 60
topic zigbee2mqtt/+ out 1
topic zigbee2mqtt/+/availability out 1
topic zigbee2mqtt/bridge/devices out 1
topic home/TheengsGateway/BTtoMQTT/+ out 1
EOF
chown mosquitto:mosquitto "$conf" && chmod 600 "$conf"
exec /usr/sbin/mosquitto -c "$conf"
