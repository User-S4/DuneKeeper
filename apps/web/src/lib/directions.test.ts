import { describe, expect, it } from 'vitest';
import { directionsUrl } from './directions';

describe('directions link', () => {
  it('opens Apple Maps on Apple devices', () => {
    expect(directionsUrl([53.69159123, 23.48301], 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('https://maps.apple.com/?daddr=23.48301,53.69159123&dirflg=d');
  });
  it('opens Google Maps elsewhere', () => {
    expect(directionsUrl([53.7, 23.65], 'Mozilla/5.0 (Linux; Android 15)')).toBe('https://www.google.com/maps/dir/?api=1&destination=23.65,53.7&travelmode=driving');
  });
});
