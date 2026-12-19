import type { LngLat } from '@app/shared';

/**
 * A link that opens the phone's own maps app with directions from where it is now to a point:
 * Apple Maps on iPhone, iPad and Mac, Google Maps everywhere else (the app on Android, the website
 * on a computer). Only the point's position goes in the link, never the phone's.
 */
export function directionsUrl([lng, lat]: LngLat, userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
  // The stored position exactly as it is, without rounding.
  const to = `${lat},${lng}`;
  if (/iPhone|iPad|iPod|Macintosh/.test(userAgent)) return `https://maps.apple.com/?daddr=${to}&dirflg=d`;
  return `https://www.google.com/maps/dir/?api=1&destination=${to}&travelmode=driving`;
}
