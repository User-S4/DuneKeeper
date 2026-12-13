import { describe, expect, it } from 'vitest';
import { blurRegion } from './blur';

const W = 768;
const H = 1024;

describe('blurRegion', () => {
  it('blurs only the head and shoulders of a person close by', () => {
    const r = blurRegion({ x: 300, y: 200, w: 160, h: 600 }, W, H);
    expect(r.y).toBeLessThanOrEqual(200);
    // Top part only: well short of the feet, so litter on the ground stays visible.
    expect(r.y + r.h).toBeLessThan(200 + 600 * 0.6);
    expect(r.x).toBeLessThan(300);
    expect(r.x + r.w).toBeGreaterThan(460);
  });

  it('blurs a distant person whole', () => {
    const r = blurRegion({ x: 100, y: 400, w: 30, h: 90 }, W, H);
    expect(r.y).toBeLessThanOrEqual(400);
    expect(r.y + r.h).toBeGreaterThanOrEqual(490);
  });

  it('covers a sitting or bending person whose box is wide', () => {
    const r = blurRegion({ x: 200, y: 500, w: 400, h: 300 }, W, H);
    expect(r.h).toBeGreaterThanOrEqual(300 * 0.9);
  });

  it('stays inside the photo', () => {
    const r = blurRegion({ x: -20, y: -10, w: 800, h: 1100 }, W, H);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.x + r.w).toBeLessThanOrEqual(W);
    expect(r.y + r.h).toBeLessThanOrEqual(H);
  });
});
