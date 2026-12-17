#!/bin/sh
# Broker of the server. Port 8883 is open to the internet: only the house gets in, with its key, and it can only write
# its sensors. Port 1883 is for the panel, inside the Docker network; it must never be published.
set -eu
: "${HOUSE_ID:?}" "${HOUSE_KEY:?}"
conf=/mosquitto/server.conf psk=/mosquitto/server.psk acl=/mosquitto/server.acl
echo "$HOUSE_ID:$HOUSE_KEY" > "$psk"
cat > "$acl" <<EOF
user $HOUSE_ID
topic write zigbee2mqtt/#
topic write home/plants/timed
EOF
cat > "$conf" <<EOF
per_listener_settings true
persistence true
persistence_location /mosquitto/data/
autosave_interval 300
# What arrives while the panel is stopped waits here
queue_qos0_messages true
max_queued_messages 100000
log_dest stdout

listener 1883
allow_anonymous true

listener 8883
allow_anonymous false
psk_hint hausklima
psk_file $psk
use_identity_as_username true
tls_version tlsv1.2
acl_file $acl
EOF
chown mosquitto:mosquitto "$conf" "$psk" "$acl" && chmod 600 "$conf" "$psk" "$acl"
exec /usr/sbin/mosquitto -c "$conf"
