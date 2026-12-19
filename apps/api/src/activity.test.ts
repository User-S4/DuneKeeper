import { rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEVICE, DEVICE_2, REFILL_A, checkIn, get, json, makePrivatePackDir, makeTestApp, post } from './test-helpers';

const privDir = makePrivatePackDir();
afterAll(() => rmSync(dirname(privDir), { recursive: true, force: true }));

const refill = (qrToken: string, extra: Record<string, unknown> = {}) => ({
  clientId: crypto.randomUUID(),
  qrToken,
  scannedAt: new Date().toISOString(),
  ...extra,
});

describe('refills', () => {
  it('accepts a valid scan and counts a bottle saved', async () => {
    const t = makeTestApp('sim');
    const res = await json(await post(t, '/api/regions/demo-dunes/refills', refill('demo-refill-a')));
    expect(res).toMatchObject({ accepted: true, poiId: 'refill-a' });
    const me = await json(await get(t, '/api/regions/demo-dunes/me'));
    expect(me.bottlesSaved).toBe(1);
    expect(me.badges.map((b: any) => b.rewardId)).toContain('badge-first-refill');
  });

  it('is idempotent per clientId', async () => {
    const t = makeTestApp('sim');
    const body = refill('demo-refill-a');
    await post(t, '/api/regions/demo-dunes/refills', body);
    const again = await json(await post(t, '/api/regions/demo-dunes/refills', body));
    expect(again.duplicate).toBe(true);
    expect((await json(await get(t, '/api/regions/demo-dunes/me'))).bottlesSaved).toBe(1);
  });

  it('rejects unknown tokens, cooldown repeats and scans past the daily cap', async () => {
    const t = makeTestApp('sim');
    expect((await json(await post(t, '/api/regions/demo-dunes/refills', refill('nope')))).reason).toBe('unknown_station');
    await post(t, '/api/regions/demo-dunes/refills', refill('demo-refill-a'));
    expect((await json(await post(t, '/api/regions/demo-dunes/refills', refill('demo-refill-a')))).reason).toBe('cooldown');

    // Spread scans over stations and time to hit the cap of 8 without tripping the cooldown.
    const tokens = ['demo-refill-b', 'demo-refill-c', 'demo-refill-d'];
    let accepted = 1;
    for (let i = 0; accepted < 8; i++) {
      const at = new Date(Date.now() - (i + 1) * 31 * 60_000).toISOString();
      const r = await json(await post(t, '/api/regions/demo-dunes/refills', refill(tokens[i % 3]!, { scannedAt: at })));
      if (r.accepted) accepted++;
    }
    const capped = await json(await post(t, '/api/regions/demo-dunes/refills', refill('demo-refill-b', { scannedAt: new Date(Date.now() + 60_000).toISOString() })));
    expect(capped.reason).toBe('daily_cap');
  });

  it('enforces the station geofence outside sim', async () => {
    const t = makeTestApp('field', { privDir });
    expect((await json(await post(t, '/api/regions/test-live/refills', refill('secret')))).reason).toBe('location_required');
    expect((await json(await post(t, '/api/regions/test-live/refills', refill('secret', { location: [10.01, 10.01] })))).reason).toBe(
      'outside_station_geofence',
    );
    expect((await json(await post(t, '/api/regions/test-live/refills', refill('secret', { location: [10.0002, 10.0002], accuracy: 8 })))).accepted).toBe(true);
  });

  it('keeps ledgers separate per device', async () => {
    const t = makeTestApp('sim');
    await post(t, '/api/regions/demo-dunes/refills', refill('demo-refill-a'));
    expect((await json(await get(t, '/api/regions/demo-dunes/me', DEVICE_2))).bottlesSaved).toBe(0);
  });

  it('accepts a community refill point id as its token in field mode', async () => {
    const t = makeTestApp('field', { privDir });
    const created = await json(
      await post(t, '/api/regions/test-live/pois', {
        clientId: crypto.randomUUID(),
        type: 'refill_station',
        name: 'Tanker',
        location: [10.05, 10.05],
        createdAt: new Date().toISOString(),
      }),
    );
    const r = await json(await post(t, '/api/regions/test-live/refills', refill(created.id, { location: [10.05, 10.05] })));
    expect(r.accepted).toBe(true);
  });

  it('prints a three-digit code for each refill station, which can be typed instead of scanning', async () => {
    const t = makeTestApp('field', { privDir });
    const created = await json(
      await post(t, '/api/regions/test-live/pois', {
        clientId: crypto.randomUUID(),
        type: 'refill_station',
        name: 'Tanker',
        location: [10.05, 10.05],
        createdAt: new Date().toISOString(),
      }),
    );
    const codes = (await json(await get(t, '/api/staff/test-live/station-codes'))).items as Array<{ poiId: string; token: string; shortCode: string }>;
    expect(codes).toHaveLength(2);
    for (const c of codes) expect(c.shortCode).toMatch(/^[1-9]\d{2}$/);
    expect(new Set(codes.map((c) => c.shortCode)).size).toBe(2);
    const mine = codes.find((c) => c.poiId === created.id)!;
    expect(mine.token).toBe(created.id);
    // Typing the short code logs a refill like the QR does, and the location check still applies.
    expect((await json(await post(t, '/api/regions/test-live/refills', refill(mine.shortCode, { location: [10.2, 10.2] })))).reason).toBe('outside_station_geofence');
    expect((await json(await post(t, '/api/regions/test-live/refills', refill(mine.shortCode, { location: [10.05, 10.05] })))).accepted).toBe(true);
    // Adding another station doesn't change existing codes.
    await post(t, '/api/regions/test-live/pois', { clientId: crypto.randomUUID(), type: 'refill_station', name: 'Second', location: [10.06, 10.06], createdAt: new Date().toISOString() });
    const after = (await json(await get(t, '/api/staff/test-live/station-codes'))).items as Array<{ poiId: string; shortCode: string }>;
    expect(after.find((c) => c.poiId === created.id)!.shortCode).toBe(mine.shortCode);
  });
});

describe('check-ins', () => {
  it('rejects check-ins outside the region and reports the latest one', async () => {
    const t = makeTestApp('sim');
    const out = await post(t, '/api/regions/demo-dunes/checkins', {
      clientId: crypto.randomUUID(),
      location: [0, 0],
      checkedInAt: new Date().toISOString(),
    });
    expect(out.status).toBe(422);
    const id = await checkIn(t);
    const me = await json(await get(t, '/api/regions/demo-dunes/me'));
    expect(me.checkin.clientId).toBe(id);
  });

  it('forgets a check-in after two days, so the next trip starts fresh', async () => {
    for (const [hours, kept] of [[47, true], [49, false]] as const) {
      const t = makeTestApp('sim');
      const at = new Date(Date.now() - hours * 3_600_000).toISOString();
      const res = await post(t, '/api/regions/demo-dunes/checkins', { clientId: crypto.randomUUID(), location: [53.7, 23.47], checkedInAt: at });
      expect(res.status).toBe(201);
      expect(!!(await json(await get(t, '/api/regions/demo-dunes/me'))).checkin).toBe(kept);
    }
  });
});

describe('claims', () => {
  it('spends balance and issues a code; refuses when the balance is short', async () => {
    const t = makeTestApp('field', { privDir });
    const short = await post(t, '/api/regions/test-live/claims', { clientId: crypto.randomUUID(), rewardId: 'v1' });
    expect(short.status).toBe(422);

    await post(t, '/api/regions/test-live/refills', refill('secret', { location: [10, 10] }));
    const claim = await json(await post(t, '/api/regions/test-live/claims', { clientId: crypto.randomUUID(), rewardId: 'v1' }));
    expect(claim.code).toMatch(/^[A-Z2-9]{8}$/);

    const me = await json(await get(t, '/api/regions/test-live/me'));
    expect(me.balance.bottlesSaved).toBe(0);
    expect(me.bottlesSaved).toBe(1);
    expect(me.claims[0]).toMatchObject({ code: claim.code, test: true });
  });

  it('does not let badges be claimed', async () => {
    const t = makeTestApp('sim');
    const res = await post(t, '/api/regions/demo-dunes/claims', { clientId: crypto.randomUUID(), rewardId: 'badge-first-refill' });
    expect(res.status).toBe(422);
  });
});
