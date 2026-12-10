import type { GuidedScanSettings, SweepStatus } from '@app/shared';

/** Scripted simulated sweeps, to try each tier on a laptop. */
export const SIM_SWEEPS = ['steady', 'recover', 'too_fast', 'tilted', 'no_sensors'] as const;
export type SimSweep = (typeof SIM_SWEEPS)[number];

/**
 * A scripted camper for the simulated camera. It follows the on-screen arrow like a person would,
 * and each script adds one kind of mistake so every tier can be seen on a laptop.
 */
export function simulatedUser(
  sweep: SimSweep,
  s: GuidedScanSettings,
  turn: { deg: number; at: number; seen: boolean },
  pitch: { deg: number | null },
  t0: number,
) {
  let last = t0;
  let firstLap = true;
  return (now: number, st: SweepStatus | null) => {
    const dt = (now - last) / 1000;
    last = now;
    const sec = (now - t0) / 1000;
    // Aim: start level, tilt down to the target over the first second.
    const aimed = s.targetPitchDeg * Math.min(1, sec);
    pitch.deg = sweep === 'tilted' && sec > 3 ? 8 : aimed;
    turn.seen = true;
    turn.at = now;
    if (!st || st.phase !== 'sweep') return;

    const progress = st.progressDeg;
    if (st.missed.length > 0 || progress > 100) firstLap = false;
    let rate = st.arrow === 'back' ? -25 : 25;
    if (sweep === 'too_fast') rate = 75;
    // Rush past the 60° target once (too fast for a sharp frame, too short to restart), then come back for it when the arrow says so.
    if (sweep === 'recover' && firstLap && progress > 35 && progress < 75) rate = 90;
    turn.deg += rate * dt;
  };
}
