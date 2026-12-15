import type { LngLat } from '@app/shared';

export interface Fix {
  position: LngLat;
  /** Metres, 68% confidence. */
  accuracy: number;
  /** Compass heading in degrees from north, when known. */
  heading: number | null;
  timestamp: number;
  simulated: boolean;
  /** Not where the phone is now, but the last position it knew. */
  old?: boolean;
}

export type LocationError = 'denied' | 'unavailable' | 'timeout' | 'unsupported';

export interface LocationSource {
  readonly kind: 'simulated' | 'device';
  start(onFix: (fix: Fix) => void, onError: (err: LocationError) => void): void;
  stop(): void;
}

/** A position older than this is shown as the last known one. */
const OLD_MS = 2 * 60_000;

/** Real GPS via the browser Geolocation API. */
export class DeviceLocationSource implements LocationSource {
  readonly kind = 'device' as const;
  private watchId: number | null = null;
  private retry: number | null = null;

  start(onFix: (fix: Fix) => void, onError: (err: LocationError) => void): void {
    if (!('geolocation' in navigator)) {
      onError('unsupported');
      return;
    }
    const toFix = (pos: GeolocationPosition): Fix => ({
      position: [pos.coords.longitude, pos.coords.latitude],
      accuracy: pos.coords.accuracy,
      heading: pos.coords.heading ?? null,
      timestamp: pos.timestamp,
      simulated: false,
      ...(Date.now() - pos.timestamp > OLD_MS ? { old: true } : {}),
    });
    let got = false;
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        got = true;
        onFix(toFix(pos));
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) return onError('denied');
        onError(err.code === err.TIMEOUT ? 'timeout' : 'unavailable');
        // Some phones stop watching after an error. Without signal the first position can take a minute, so keep asking.
        if (this.watchId === null || this.retry !== null) return;
        this.retry = window.setTimeout(() => {
          this.stop();
          this.start(onFix, onError);
        }, 5_000);
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 60_000 },
    );
    // The phone itself often remembers a recent position long before the GPS has a new one.
    navigator.geolocation.getCurrentPosition((pos) => !got && this.watchId !== null && onFix(toFix(pos)), () => {}, { enableHighAccuracy: false, maximumAge: 12 * 3_600_000, timeout: 10_000 });
  }

  stop(): void {
    if (this.retry !== null) window.clearTimeout(this.retry);
    this.retry = null;
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
  }
}

/**
 * Simulated position for the sim profile. Starts wherever it is told (usually the demo
 * region centre) and moves when the tester taps the map or calls `moveTo`.
 */
export class SimulatedLocationSource implements LocationSource {
  readonly kind = 'simulated' as const;
  private onFix: ((fix: Fix) => void) | null = null;
  private position: LngLat | null = null;

  start(onFix: (fix: Fix) => void): void {
    this.onFix = onFix;
    if (this.position) this.emit();
  }

  stop(): void {
    this.onFix = null;
  }

  moveTo(position: LngLat): void {
    this.position = position;
    this.emit();
  }

  private emit(): void {
    if (!this.position || !this.onFix) return;
    this.onFix({ position: this.position, accuracy: 5, heading: null, timestamp: Date.now(), simulated: true });
  }
}
