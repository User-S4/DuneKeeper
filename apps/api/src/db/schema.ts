import { blob, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

/** Points added on the spot by testers (field profile) or staff. Pack points stay in region.json. */
export const communityPois = sqliteTable(
  'community_pois',
  {
    id: text('id').primaryKey(),
    regionId: text('region_id').notNull(),
    type: text('type').notNull(),
    name: text('name').notNull(),
    lng: real('lng').notNull(),
    lat: real('lat').notNull(),
    deviceId: text('device_id').notNull(),
    createdAt: text('created_at').notNull(),
    hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
    /** Added in dev mode: only testers and staff see it. */
    tester: integer('tester', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [index('community_pois_region').on(t.regionId)],
);

export const poiReports = sqliteTable(
  'poi_reports',
  {
    /** Client-generated id, so a report replayed from the offline queue is stored once. */
    clientId: text('client_id').primaryKey(),
    regionId: text('region_id').notNull(),
    poiId: text('poi_id').notNull(),
    water: text('water'),
    temperature: text('temperature'),
    queue: text('queue'),
    binFill: text('bin_fill'),
    lng: real('lng'),
    lat: real('lat'),
    deviceId: text('device_id').notNull(),
    reportedAt: text('reported_at').notNull(),
    receivedAt: text('received_at').notNull(),
    /** Sent from dev mode: only testers and staff see it. */
    tester: integer('tester', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [index('poi_reports_poi').on(t.regionId, t.poiId, t.reportedAt)],
);

export const refills = sqliteTable(
  'refills',
  {
    clientId: text('client_id').primaryKey(),
    regionId: text('region_id').notNull(),
    poiId: text('poi_id'),
    deviceId: text('device_id').notNull(),
    lng: real('lng'),
    lat: real('lat'),
    scannedAt: text('scanned_at').notNull(),
    receivedAt: text('received_at').notNull(),
    accepted: integer('accepted', { mode: 'boolean' }).notNull(),
    reason: text('reason'),
  },
  (t) => [index('refills_device').on(t.regionId, t.deviceId, t.scannedAt)],
);

export const checkins = sqliteTable(
  'checkins',
  {
    clientId: text('client_id').primaryKey(),
    regionId: text('region_id').notNull(),
    deviceId: text('device_id').notNull(),
    lng: real('lng').notNull(),
    lat: real('lat').notNull(),
    accuracy: real('accuracy'),
    checkedInAt: text('checked_in_at').notNull(),
    receivedAt: text('received_at').notNull(),
  },
  (t) => [index('checkins_device').on(t.regionId, t.deviceId, t.checkedInAt)],
);

export const submissions = sqliteTable(
  'submissions',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id').notNull(),
    regionId: text('region_id').notNull(),
    deviceId: text('device_id').notNull(),
    checkinClientId: text('checkin_client_id').notNull(),
    cameraSource: text('camera_source').notNull(),
    status: text('status').notNull(),
    rating: text('rating'),
    /** JSON string[] */
    reasons: text('reasons').notNull().default('[]'),
    /** JSON VerificationResult (no image data) */
    result: text('result'),
    litterTotal: integer('litter_total'),
    /** Check-in location, used for the hotspot map. */
    lng: real('lng'),
    lat: real('lat'),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at').notNull(),
    receivedAt: text('received_at').notNull(),
    /** guided | compass | timed; null for scans from older app versions. */
    captureMode: text('capture_mode'),
    /** JSON ScanMeta: how the scan went (turn, restarts, recoveries, start point). */
    scan: text('scan'),
    /** Photos the phone said it will upload. Photos arrive one request each. */
    frameCount: integer('frame_count'),
    decidedAt: text('decided_at'),
    decidedBy: text('decided_by'),
    reviewerNote: text('reviewer_note'),
    /** JSON DevSettings: test servers only, the dev-mode settings the scan was taken with. */
    devSettings: text('dev_settings'),
  },
  (t) => [
    uniqueIndex('submissions_client').on(t.clientId),
    index('submissions_region_status').on(t.regionId, t.status),
    index('submissions_device').on(t.regionId, t.deviceId),
    index('submissions_status').on(t.status, t.receivedAt),
  ],
);

/** Image bytes are held only until verification (or staff review) finishes, then deleted. */
export const submissionFrames = sqliteTable(
  'submission_frames',
  {
    submissionId: text('submission_id').notNull(),
    idx: integer('idx').notNull(),
    mimeType: text('mime_type').notNull(),
    data: blob('data', { mode: 'buffer' }).notNull(),
    capturedAt: text('captured_at').notNull(),
    heading: real('heading'),
    lng: real('lng'),
    lat: real('lat'),
    accuracy: real('accuracy'),
    simScenario: text('sim_scenario'),
    /** Guided scan: turn from the start of the sweep, tilt, sharpness, sun flag and target slot. */
    turnDeg: real('turn_deg'),
    pitchDeg: real('pitch_deg'),
    sharpness: real('sharpness'),
    bright: integer('bright', { mode: 'boolean' }),
    slot: integer('slot'),
    /** Size and hash of the image, kept so the rules don't have to re-read the bytes. */
    bytes: integer('bytes'),
    sha256: text('sha256'),
    /** JSON FrameAnalysis from the vision model; null until analysed or when analysis failed. */
    analysis: text('analysis'),
    analysisError: text('analysis_error'),
    attempts: integer('attempts').notNull().default(0),
    lastAttemptAt: text('last_attempt_at'),
    /** Set once the frame is done: analysed, or given up on after repeated failures. */
    analyzedAt: text('analyzed_at'),
  },
  (t) => [primaryKey({ columns: [t.submissionId, t.idx] })],
);

/** Hashes of every frame ever submitted (no image data), to catch re-used photos. */
export const frameHashes = sqliteTable(
  'frame_hashes',
  {
    sha256: text('sha256').notNull(),
    submissionId: text('submission_id').notNull(),
    deviceId: text('device_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.sha256, t.submissionId] }), index('frame_hashes_sha').on(t.sha256)],
);

export const claims = sqliteTable(
  'claims',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id').notNull(),
    regionId: text('region_id').notNull(),
    deviceId: text('device_id').notNull(),
    rewardId: text('reward_id').notNull(),
    code: text('code').notNull(),
    costBottles: integer('cost_bottles').notNull(),
    costCampsites: integer('cost_campsites').notNull(),
    claimedAt: text('claimed_at').notNull(),
    redeemedAt: text('redeemed_at'),
    test: integer('test', { mode: 'boolean' }).notNull(),
  },
  (t) => [uniqueIndex('claims_client').on(t.clientId), uniqueIndex('claims_code').on(t.code), index('claims_device').on(t.regionId, t.deviceId)],
);

/** Dashboard settings: one JSON document per key (see AdminSettingsSchema). */
export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
});

/** Service areas made in the dashboard. `data` is JSON (see StoredArea in admin/store.ts). */
export const areas = sqliteTable('areas', {
  id: text('id').primaryKey(),
  data: text('data').notNull(),
  active: integer('active', { mode: 'boolean' }).notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

/** Points managed in the dashboard. They may belong to any area, including built-in and test areas. */
export const areaPoints = sqliteTable(
  'area_points',
  {
    id: text('id').primaryKey(),
    regionId: text('region_id').notNull(),
    type: text('type').notNull(),
    /** JSON LocalizedText */
    name: text('name').notNull(),
    lng: real('lng').notNull(),
    lat: real('lat').notNull(),
    operator: text('operator'),
    active: integer('active', { mode: 'boolean' }).notNull(),
    /** JSON StationCode[]: the codes that log a refill here. */
    codes: text('codes').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('area_points_region').on(t.regionId)],
);

/** Camels campers have seen, or staff added. Campers get them with rounded positions. */
export const camelSightings = sqliteTable(
  'camel_sightings',
  {
    /** `s-` and the client id, so a sighting replayed from the offline queue is stored once. */
    id: text('id').primaryKey(),
    regionId: text('region_id').notNull(),
    herd: text('herd').notNull(),
    nearLitter: text('near_litter'),
    lng: real('lng').notNull(),
    lat: real('lat').notNull(),
    accuracy: real('accuracy'),
    /** Null: added in the dashboard. */
    deviceId: text('device_id'),
    /** When they were seen, by the phone's clock. */
    seenAt: text('seen_at').notNull(),
    receivedAt: text('received_at').notNull(),
    /** Reported in dev mode: only testers and staff see it. */
    tester: integer('tester', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [index('camel_sightings_seen').on(t.seenAt), index('camel_sightings_device').on(t.deviceId, t.seenAt)],
);

export const DDL = `
CREATE TABLE IF NOT EXISTS community_pois (
  id TEXT PRIMARY KEY,
  region_id TEXT NOT NULL,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  lng REAL NOT NULL,
  lat REAL NOT NULL,
  device_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  tester INTEGER NOT NULL DEFAULT 1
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
  received_at TEXT NOT NULL,
  tester INTEGER NOT NULL DEFAULT 0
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
  reviewer_note TEXT,
  dev_settings TEXT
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

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS areas (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  active INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS area_points (
  id TEXT PRIMARY KEY,
  region_id TEXT NOT NULL,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  lng REAL NOT NULL,
  lat REAL NOT NULL,
  operator TEXT,
  active INTEGER NOT NULL,
  codes TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS area_points_region ON area_points(region_id);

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
`;

/**
 * Columns added after the first release. `CREATE TABLE IF NOT EXISTS` leaves existing tables
 * alone, so databases created earlier get these added on start-up.
 */
export const ADDED_COLUMNS: Array<{ table: string; column: string; type: string }> = [
  { table: 'community_pois', column: 'tester', type: 'INTEGER NOT NULL DEFAULT 1' },
  { table: 'poi_reports', column: 'tester', type: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'submissions', column: 'capture_mode', type: 'TEXT' },
  { table: 'submissions', column: 'scan', type: 'TEXT' },
  { table: 'submission_frames', column: 'turn_deg', type: 'REAL' },
  { table: 'submission_frames', column: 'pitch_deg', type: 'REAL' },
  { table: 'submission_frames', column: 'sharpness', type: 'REAL' },
  { table: 'submission_frames', column: 'bright', type: 'INTEGER' },
  { table: 'submission_frames', column: 'slot', type: 'INTEGER' },
  { table: 'submissions', column: 'frame_count', type: 'INTEGER' },
  { table: 'submission_frames', column: 'bytes', type: 'INTEGER' },
  { table: 'submission_frames', column: 'sha256', type: 'TEXT' },
  { table: 'submission_frames', column: 'analysis', type: 'TEXT' },
  { table: 'submission_frames', column: 'analysis_error', type: 'TEXT' },
  { table: 'submission_frames', column: 'attempts', type: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'submission_frames', column: 'last_attempt_at', type: 'TEXT' },
  { table: 'submission_frames', column: 'analyzed_at', type: 'TEXT' },
  { table: 'submissions', column: 'dev_settings', type: 'TEXT' },
];
