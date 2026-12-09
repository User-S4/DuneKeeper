type OrientationEventWithCompass = DeviceOrientationEvent & { webkitCompassHeading?: number };
type PermissionCapable = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<'granted' | 'denied'> };

/** iOS only asks for motion/orientation access from a user gesture. Call this from a button handler. */
export async function requestCompassPermission(): Promise<boolean> {
  const DOE = (typeof window !== 'undefined' ? window.DeviceOrientationEvent : undefined) as PermissionCapable | undefined;
  if (!DOE) return false;
  if (typeof DOE.requestPermission !== 'function') return true;
  try {
    return (await DOE.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}

function screenAngle(): number {
  return (typeof screen !== 'undefined' && screen.orientation?.angle) || 0;
}

/**
 * Report compass headings (degrees clockwise from north). Uses the absolute orientation
 * event on Android/Chrome and `webkitCompassHeading` on iOS. Returns an unsubscribe function.
 * If the device never reports a heading, the callback simply never fires.
 */
export function watchHeading(cb: (heading: number) => void): () => void {
  const normalise = (h: number) => (((h + screenAngle()) % 360) + 360) % 360;

  const hasAbsolute = 'ondeviceorientationabsolute' in (window as object);
  if (hasAbsolute) {
    const onAbs = (e: Event) => {
      const alpha = (e as DeviceOrientationEvent).alpha;
      if (alpha !== null) cb(normalise(360 - alpha));
    };
    window.addEventListener('deviceorientationabsolute', onAbs);
    return () => window.removeEventListener('deviceorientationabsolute', onAbs);
  }

  const onRel = (e: DeviceOrientationEvent) => {
    const ev = e as OrientationEventWithCompass;
    if (typeof ev.webkitCompassHeading === 'number') cb(normalise(ev.webkitCompassHeading));
    else if (ev.absolute && ev.alpha !== null) cb(normalise(360 - ev.alpha));
  };
  window.addEventListener('deviceorientation', onRel);
  return () => window.removeEventListener('deviceorientation', onRel);
}
