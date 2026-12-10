import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { ScanMeta } from '@app/shared';
import { openDb } from './db';
import { DEMO_CENTER, checkIn, fakeFrameBase64, get, json, makeTestApp, post, type TestApp } from './test-helpers';

/** A guided scan as the app sends it: one frame per 30° slot, with gyro turn and tilt. */
function guidedSubmission(
  checkinClientId: string,
  opts: { slots?: number[]; pitch?: number; headings?: boolean; sweepDeg?: number; scan?: Partial<ScanMeta> } = {},
) {
  const slots = opts.slots ?? Array.from({ length: 12 }, (_, i) => i);
  const start = Date.now() - 30_000;
  return {
    clientId: crypto.randomUUID(),
    checkinClientId,
    startedAt: new Date(start).toISOString(),
    finishedAt: new Date(start + 16_000).toISOString(),
    cameraSource: 'simulated' as const,
    scan: {
      mode: 'guided' as const,
      sweepDeg: opts.sweepDeg ?? 372,
      durationSec: 16,
      warnings: 1,
      recoveries: 0,
      restartsBeforeSuccess: 2,
      startAnchor: 'tent' as const,
      stillWhileTurning: 0.02,
      ...opts.scan,
    },
    frames: slots.map((slot, i) => ({
      imageBase64: fakeFrameBase64(),
      mimeType: 'image/jpeg' as const,
      capturedAt: new Date(start + 500 + i * 1200).toISOString(),
      heading: opts.headings ? (slot * 30 + 15) % 360 : null,
      location: DEMO_CENTER,
      accuracy: 5,
      simScenario: 'clean' as const,
      turnDeg: slot * 30 + 1.5,
      pitchDeg: opts.pitch ?? -24,
      sharpness: 120,
      bright: false,
      slot,
    })),
  };
}

async function submitAndWait(t: TestApp, body: unknown) {
  const res = await post(t, '/api/regions/demo-dunes/submissions', body);
  expect(res.status).toBe(202);
  const { id } = await json(res);
  await t.runner.idle();
  return json(await get(t, `/api/regions/demo-dunes/submissions/${id}`));
}

describe('guided scan on the server', () => {
  it('accepts 12 frames and verifies a full guided turn without needing the compass', async () => {
    const t = makeTestApp('sim');
    const r = await submitAndWait(t, guidedSubmission(await checkIn(t)));
    expect(r).toMatchObject({ status: 'verified', rating: 'camel_safe' });
  });

  it('rejects a guided scan that turned too little', async () => {
    const t = makeTestApp('sim');
    const r = await submitAndWait(t, guidedSubmission(await checkIn(t), { sweepDeg: 200 }));
    expect(r.status).toBe('rejected');
    expect(r.reasons).toContain('check:turn_coverage');
  });

  it('rejects a guided scan with a gap of several targets', async () => {
    const t = makeTestApp('sim');
    const r = await submitAndWait(t, guidedSubmission(await checkIn(t), { slots: [0, 1, 2, 6, 7, 8, 9, 10, 11, 5] }));
    expect(r.status).toBe('rejected');
    expect(r.reasons).toContain('check:turn_coverage');
  });

  it('tolerates one missing target, but needs at least 10 frames', async () => {
    const t = makeTestApp('sim');
    const ci = await checkIn(t);
    const oneGap = await submitAndWait(t, guidedSubmission(ci, { slots: [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11] }));
    expect(oneGap.status).toBe('verified');
    const tooFew = await submitAndWait(t, guidedSubmission(ci, { slots: [0, 1, 2, 3, 4, 5, 6, 7, 8] }));
    expect(tooFew.reasons).toContain('check:frame_count');
  });

  it('sends a scan held level (not seeing the ground) to staff review', async () => {
    const t = makeTestApp('sim');
    const r = await submitAndWait(t, guidedSubmission(await checkIn(t), { pitch: 2 }));
    expect(r.status).toBe('needs_review');
    expect(r.reasons).toContain('check:tilt');
  });

  it('treats a disagreeing compass as a cross-check for review, not a rejection', async () => {
    const t = makeTestApp('sim');
    const body = guidedSubmission(await checkIn(t), { headings: true });
    body.frames.forEach((f) => (f.heading = 10 + (f.slot % 3) * 5)); // compass stuck near one bearing
    const r = await submitAndWait(t, body);
    expect(r.status).toBe('needs_review');
    expect(r.reasons).toContain('check:heading_coverage');
  });

  it('shows how the scan went in the staff review queue', async () => {
    const t = makeTestApp('sim');
    await submitAndWait(t, guidedSubmission(await checkIn(t), { pitch: 2 }));
    const queue = await json(await t.app.request('/api/staff/demo-dunes/review'));
    expect(queue.items[0].scan).toMatchObject({ mode: 'guided', restartsBeforeSuccess: 2, startAnchor: 'tent' });
    expect(queue.items[0].frames[3]).toMatchObject({ turnDeg: 91.5, bright: false });
  });

  it('keeps scans from older app versions on the compass rules', async () => {
    const t = makeTestApp('sim');
    const body = guidedSubmission(await checkIn(t), { headings: true });
    const { scan: _scan, ...legacy } = body;
    const r = await submitAndWait(t, { ...legacy, frames: legacy.frames.map(({ turnDeg: _t, pitchDeg: _p, slot: _s, sharpness: _h, bright: _b, ...f }) => f) });
    expect(r.status).toBe('verified');
  });
});

describe('database upgrade', () => {
  it('adds the guided-scan columns to a database created before them', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'db-')), 'old.sqlite');
    const old = new Database(path);
    old.exec(`CREATE TABLE submissions (id TEXT PRIMARY KEY, client_id TEXT NOT NULL, region_id TEXT NOT NULL, device_id TEXT NOT NULL,
      checkin_client_id TEXT NOT NULL, camera_source TEXT NOT NULL, status TEXT NOT NULL, rating TEXT, reasons TEXT NOT NULL DEFAULT '[]',
      result TEXT, litter_total INTEGER, lng REAL, lat REAL, started_at TEXT NOT NULL, finished_at TEXT NOT NULL, received_at TEXT NOT NULL,
      decided_at TEXT, decided_by TEXT, reviewer_note TEXT);
      CREATE TABLE submission_frames (submission_id TEXT NOT NULL, idx INTEGER NOT NULL, mime_type TEXT NOT NULL, data BLOB NOT NULL,
      captured_at TEXT NOT NULL, heading REAL, lng REAL, lat REAL, accuracy REAL, sim_scenario TEXT, PRIMARY KEY (submission_id, idx));`);
    old.close();

    openDb(path);
    const check = new Database(path);
    const cols = (table: string) => (check.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols('submissions')).toEqual(expect.arrayContaining(['capture_mode', 'scan']));
    expect(cols('submission_frames')).toEqual(expect.arrayContaining(['turn_deg', 'pitch_deg', 'sharpness', 'bright', 'slot']));
    check.close();
  });
});
