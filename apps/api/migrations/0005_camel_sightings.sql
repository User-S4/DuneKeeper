-- Camels campers (or staff) have seen. `seen_at` is the phone's time, `received_at` the server's.
CREATE TABLE IF NOT EXISTS camel_sightings (
  id TEXT PRIMARY KEY,
  region_id TEXT NOT NULL,
  herd TEXT NOT NULL,
  near_litter TEXT,
  lng REAL NOT NULL,
  lat REAL NOT NULL,
  accuracy REAL,
  device_id TEXT,
  seen_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  tester INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS camel_sightings_seen ON camel_sightings(seen_at);
CREATE INDEX IF NOT EXISTS camel_sightings_device ON camel_sightings(device_id, seen_at);
