type OrientationEventWithCompass = DeviceOrientationEvent & { webkitCompassHeading?: number };
type PermissionCapable = { requestPermission?: () => Promise<'granted' | 'denied'> };

async function ask(api: PermissionCapable | undefined): Promise<boolean> {
  if (!api) return false;
  if (typeof api.requestPermission !== 'function') return true;
  try {
    return (await api.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}

/**
 * iOS only asks for motion/orientation access from a user gesture. Call this from a button
 * handler, before any other `await`, so both prompts still count as part of the tap.
 */
export async function requestSensorPermissions(): Promise<{ orientation: boolean; motion: boolean }> {
  const w = typeof window !== 'undefined' ? window : undefined;
  const [orientation, motion] = await Promise.all([
    ask(w?.DeviceOrientationEvent as unknown as PermissionCapable | undefined),
    ask(w?.DeviceMotionEvent as unknown as PermissionCapable | undefined),
  ]);
  return { orientation, motion };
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

const RAD = Math.PI / 180;

/**
 * Camera tilt from the orientation event. With the phone upright in portrait, `beta` is 90° when
 * the rear camera looks at the horizon and falls towards 0° as it tilts down to the ground, so
 * camera pitch = beta − 90 (negative = below the horizon). Null when the device gives no angles.
 */
export function watchPitch(cb: (pitchDeg: number, betaDeg: number, gammaDeg: number) => void): () => void {
  const on = (e: DeviceOrientationEvent) => {
    if (e.beta === null) return;
    cb(Math.max(-90, Math.min(90, e.beta - 90)), e.beta, e.gamma ?? 0);
  };
  window.addEventListener('deviceorientation', on);
  return () => window.removeEventListener('deviceorientation', on);
}

/**
 * Integrates the gyroscope into a total turn angle about the vertical axis, whichever way the
 * phone is held: the rotation rate is projected onto the "up" direction worked out from the
 * phone's tilt. Positive = turning right (clockwise seen from above).
 *
 * `cb` receives the running total and the time of the reading. Returns an unsubscribe function.
 */
export function watchTurn(cb: (turnDeg: number, at: number) => void): () => void {
  let beta = 90;
  let gamma = 0;
  let turn = 0;
  let lastAt: number | null = null;

  const onOrient = (e: DeviceOrientationEvent) => {
    if (e.beta !== null) beta = e.beta;
    if (e.gamma !== null) gamma = e.gamma;
  };
  const onMotion = (e: DeviceMotionEvent) => {
    const r = e.rotationRate;
    if (!r || r.alpha === null || r.beta === null || r.gamma === null) return;
    // Event timestamps rather than `e.interval`, whose unit differs between browsers.
    const now = e.timeStamp || performance.now();
    const dt = lastAt === null ? 0 : Math.max(0, Math.min(0.2, (now - lastAt) / 1000));
    lastAt = now;
    // World "up" in device coordinates for W3C Z-X'-Y'' angles.
    const b = beta * RAD;
    const g = gamma * RAD;
    const up = [-Math.cos(b) * Math.sin(g), Math.sin(b), Math.cos(b) * Math.cos(g)] as const;
    // rotationRate: alpha about z, beta about x, gamma about y (deg/s).
    const yaw = r.beta * up[0] + r.gamma * up[1] + r.alpha * up[2];
    // Right-hand rotation about "up" is anticlockwise from above (turning left), so flip it.
    turn -= yaw * dt;
    cb(turn, performance.now());
  };
  window.addEventListener('deviceorientation', onOrient);
  window.addEventListener('devicemotion', onMotion);
  return () => {
    window.removeEventListener('deviceorientation', onOrient);
    window.removeEventListener('devicemotion', onMotion);
  };
}

/** True when the screen is upright. */
export function isPortrait(): boolean {
  if (typeof window === 'undefined') return true;
  const type = screen.orientation?.type;
  if (type) return type.startsWith('portrait');
  return window.matchMedia?.('(orientation: portrait)').matches ?? true;
}
