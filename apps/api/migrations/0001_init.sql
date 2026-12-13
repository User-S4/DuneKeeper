-- DuneKeeper D1 schema. Generated from apps/api/src/db/schema.ts (DDL); keep the two in step.
-- Applied by the deploy command: wrangler d1 migrations apply dunekeeper --remote
CREATE TABLE IF NOT EXISTS community_pois (
  id TEXT PRIMARY KEY,
  region_id TEXT NOT NULL,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  lng REAL NOT NULL,
  lat REAL NOT NULL,
  device_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS community_pois_region ON community_pois(region_id);

CREATE TABLE IF NOT EXISTS poi_reports (
  client_id TEXT PRIMARY KEY,
  region_id TEXT NOT NULL,
  poi_id TEXT NOT NULL,
  water TEXT,
  temperature TEXT,
  queue TEXT,
  bin_fill TEXT,
  lng REAL,
  lat REAL,
  device_id TEXT NOT NULL,
  reported_at TEXT NOT NULL,
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS poi_reports_poi ON poi_reports(region_id, poi_id, reported_at);

CREATE TABLE IF NOT EXISTS refills (
  client_id TEXT PRIMARY KEY,
  region_id TEXT NOT NULL,
  poi_id TEXT,
  device_id TEXT NOT NULL,
  lng REAL,
  lat REAL,
  scanned_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  accepted INTEGER NOT NULL,
  reason TEXT
);
CREATE INDEX IF NOT EXISTS refills_device ON refills(region_id, device_id, scanned_at);

CREATE TABLE IF NOT EXISTS checkins (
  client_id TEXT PRIMARY KEY,
  region_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  lng REAL NOT NULL,
  lat REAL NOT NULL,
  accuracy REAL,
  checked_in_at TEXT NOT NULL,
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS checkins_device ON checkins(region_id, device_id, checked_in_at);

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  region_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  checkin_client_id TEXT NOT NULL,
  camera_source TEXT NOT NULL,
  status TEXT NOT NULL,
  rating TEXT,
  reasons TEXT NOT NULL DEFAULT '[]',
  result TEXT,
  litter_total INTEGER,
  lng REAL,
  lat REAL,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  capture_mode TEXT,
  scan TEXT,
  frame_count INTEGER,
  decided_at TEXT,
  decided_by TEXT,
  reviewer_note TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS submissions_client ON submissions(client_id);
CREATE INDEX IF NOT EXISTS submissions_region_status ON submissions(region_id, status);
CREATE INDEX IF NOT EXISTS submissions_device ON submissions(region_id, device_id);
CREATE INDEX IF NOT EXISTS submissions_status ON submissions(status, received_at);

CREATE TABLE IF NOT EXISTS submission_frames (
  submission_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  mime_type TEXT NOT NULL,
  data BLOB NOT NULL,
  captured_at TEXT NOT NULL,
  heading REAL,
  lng REAL,
  lat REAL,
  accuracy REAL,
  sim_scenario TEXT,
  turn_deg REAL,
  pitch_deg REAL,
  sharpness REAL,
  bright INTEGER,
  slot INTEGER,
  bytes INTEGER,
  sha256 TEXT,
  analysis TEXT,
  analysis_error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TEXT,
  analyzed_at TEXT,
  PRIMARY KEY (submission_id, idx)
);

CREATE TABLE IF NOT EXISTS frame_hashes (
  sha256 TEXT NOT NULL,
  submission_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  PRIMARY KEY (sha256, submission_id)
);
CREATE INDEX IF NOT EXISTS frame_hashes_sha ON frame_hashes(sha256);

CREATE TABLE IF NOT EXISTS claims (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  region_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  reward_id TEXT NOT NULL,
  code TEXT NOT NULL,
  cost_bottles INTEGER NOT NULL,
  cost_campsites INTEGER NOT NULL,
  claimed_at TEXT NOT NULL,
  redeemed_at TEXT,
  test INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS claims_client ON claims(client_id);
CREATE UNIQUE INDEX IF NOT EXISTS claims_code ON claims(code);
CREATE INDEX IF NOT EXISTS claims_device ON claims(region_id, device_id);
