import { describe, expect, it } from 'vitest';
import { CAMEL_SPOT_M, camelDays, camelOpacity, camelsSince, haversineMeters, publicSpot, type LngLat } from './index';

const NOW = Date.parse('2026-12-17T12:00:00Z');
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

describe('fading with age', () => {
  it('keeps full colour for two days, then fades evenly to 30% on the last day', () => {
    expect([0, 1, 2].map((d) => camelOpacity(ago(d), 14, NOW))).toEqual([1, 1, 1]);
    expect(camelOpacity(ago(8), 14, NOW)).toBeCloseTo(0.65);
    expect(camelOpacity(ago(14), 14, NOW)).toBeCloseTo(0.3);
    expect(camelOpacity(ago(40), 14, NOW)).toBeCloseTo(0.3);
  });

  it('follows the number of days shown', () => {
    expect(camelOpacity(ago(5), 5, NOW)).toBeCloseTo(0.3);
    expect(camelOpacity(ago(1), 1, NOW)).toBe(1);
    expect(camelDays({})).toBe(14);
    expect(camelDays({ camelDays: 5 })).toBe(5);
    expect(camelsSince(5, NOW)).toBe(ago(5));
  });
});

describe('the position campers see', () => {
  const at: LngLat = [54.3712, 24.4539];

  it('is near the real one but never gives it away', () => {
    for (const p of [at, [-4.012, 31.135], [10, -33.9], [0.0001, 0.0001]] as LngLat[]) expect(haversineMeters(p, publicSpot(p))).toBeLessThan(CAMEL_SPOT_M * 0.72);
    expect(publicSpot([at[0] + 0.0001, at[1] + 0.0001])).toEqual(publicSpot(at));
  });

  it('does not move when rounded again', () => {
    expect(publicSpot(publicSpot(at))).toEqual(publicSpot(at));
  });
});
