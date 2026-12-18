"""What the sensors sent last, shared by the MQTT thread, the loops and the web requests."""
import threading

# An older reading is not stored: the sensor is not transmitting. Same as availability.passive.timeout in Zigbee2MQTT.
VALID_READING_MINUTES = 120


class LiveState:
    """Every read or change of its dictionaries from more than one thread goes through 'lock'."""

    def __init__(self):
        self.lock = threading.RLock()
        self.latest = {}               # friendly_name -> latest reading
        self.plants_latest = {}        # Mi Flora id: {column: (value, time received)} (Theengs publishes partial advertisements)
        self.plugs_latest = {}         # friendly_name -> latest report of a smart plug
        self.plug_samples = {}         # friendly_name -> watts reported since the last stored row
        self.ieee_by_name = {}         # friendly_name -> ieee_address
        self.pending_late = []         # late readings received before the list of devices: arguments of store_late()
        self.pending_contacts = []     # states of window sensors received before the list of devices: (name, message)
        self.sensor_connection = {}    # ieee_address -> "online" / "offline" (Zigbee2MQTT availability)
        self.pending_connection = {}   # friendly_name -> state received before its IEEE address is known
        self.outdoor = {}              # current weather
        self.version = 0               # increases with every new datum; the browser polls it to know when to refresh
        self.interval_changed = threading.Event()

    def mark_changed(self):
        with self.lock:
            self.version += 1

    def _by_address(self, values):
        with self.lock:
            return {self.ieee_by_name.get(name, name): dict(v) for name, v in values.items()}

    def readings(self):
        """Latest readings keyed by IEEE address (stable even if renamed in Zigbee2MQTT)."""
        return self._by_address(self.latest)

    def plugs(self):
        """Latest report of each plug keyed by IEEE address."""
        return self._by_address(self.plugs_latest)

    def plants(self):
        with self.lock:
            return {plant: dict(fields) for plant, fields in self.plants_latest.items()}

    def connections(self):
        with self.lock:
            return dict(self.sensor_connection)

    def weather(self):
        with self.lock:
            return dict(self.outdoor)

    def addresses(self):
        """IEEE address of every paired device; empty until Zigbee2MQTT sends its list."""
        with self.lock:
            return set(self.ieee_by_name.values())

    def names(self):
        """IEEE address -> name given in Zigbee2MQTT, only of the devices that were given one."""
        with self.lock:
            return {ieee: name for name, ieee in self.ieee_by_name.items() if name != ieee}

    def is_removed(self, name):
        """A message from a renamed or removed device: an old one that the broker kept."""
        return bool(self.ieee_by_name) and name not in self.ieee_by_name

    def recent_readings(self, limit):
        """Readings received since a moment, without the sensors known to be offline."""
        states = self.connections()
        return {s: v for s, v in self.readings().items() if v["last_reading"] >= limit and states.get(s) != "offline"}


live = LiveState()
