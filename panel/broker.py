"""Messages that the dashboard publishes for other services."""
import json
import os

# The panel publishes the list of open windows here for other services, such as a Telegram bot
EVENT_TOPIC = os.environ.get("EVENT_TOPIC", "hausklima")

client = None   # MQTT client, set in main()


def publish(topic, data, retain=False):
    """Publishes to MQTT without ever failing the request that caused it: the window is already logged."""
    if client is None:
        return
    try:
        client.publish(f"{EVENT_TOPIC}/{topic}", json.dumps(data, ensure_ascii=False), qos=1, retain=retain)
    except Exception as e:  # noqa: BLE001
        print(f"Error publishing {topic}: {e}", flush=True)
