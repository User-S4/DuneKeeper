import { describe, expect, it } from 'vitest';
import { circlePolygon, haversineMeters, headingCoverageDegrees, pointInArea, pointInPolygon, type LngLat } from './geo';

describe('haversineMeters', () => {
  it('is ~111 km per degree of latitude', () => {
    expect(haversineMeters([0, 0], [0, 1])).toBeCloseTo(111_195, -2);
  });
  it('is zero for the same point', () => {
    expect(haversineMeters([10, 20], [10, 20])).toBe(0);
  });
});

describe('pointInPolygon', () => {
  const square = [
    [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [0, 0],
    ],
    [
      [4, 4],
      [6, 4],
      [6, 6],
      [4, 6],
      [4, 4],
    ],
  ];
  it('detects inside and outside', () => {
    expect(pointInPolygon([1, 1], square)).toBe(true);
    expect(pointInPolygon([11, 1], square)).toBe(false);
  });
  it('excludes holes', () => {
    expect(pointInPolygon([5, 5], square)).toBe(false);
  });
});

describe('circlePolygon', () => {
  it('contains its centre and excludes far points', () => {
    const c: LngLat = [55, 23];
    const poly = circlePolygon(c, 1000);
    expect(pointInArea(c, poly)).toBe(true);
    expect(pointInArea([55.05, 23], poly)).toBe(false);
  });
});

describe('headingCoverageDegrees', () => {
  it('is 0 for a single heading', () => {
    expect(headingCoverageDegrees([90])).toBe(0);
  });
  it('measures a full sweep', () => {
    expect(headingCoverageDegrees([0, 72, 144, 216, 288])).toBe(288);
  });
  it('handles wrap-around', () => {
    expect(headingCoverageDegrees([350, 10, 30])).toBe(40);
  });
});
