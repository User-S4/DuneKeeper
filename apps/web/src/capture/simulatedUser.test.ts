import { describe, expect, it } from 'vitest';
import { DEFAULT_GUIDED_SCAN, SweepEngine, type FrameQuality, type SweepEvent, type SweepStatus } from '@app/shared';
import { simulatedUser, type SimSweep } from './simulatedUser';

const GOOD: FrameQuality = { sharpness: 100, meanLuma: 140, clipped: 0, motion: 3 };

/** Run the scripted camper against the real engine at 60 fps, as the simulated camera does in the app. */
function play(sweep: SimSweep) {
  const engine = new SweepEngine(DEFAULT_GUIDED_SCAN);
  const turn = { deg: 0, at: 0, seen: false };
  const pitch = { deg: null as number | null };
  const user = simulatedUser(sweep, DEFAULT_GUIDED_SCAN, turn, pitch, 0);
  const events: SweepEvent[] = [];
  let status: SweepStatus | null = null;
  for (let t = 16; t < 90_000; t += 1000 / 60) {
    user(t, status);
    const res = engine.tick({ t, turnDeg: turn.deg, turnAt: turn.at, pitchDeg: pitch.deg, portrait: true, quality: GOOD });
    events.push(...res.events);
    status = res.status;
    if (status.phase === 'complete' || status.phase === 'failed') break;
  }
  return { events, status: status! };
}

describe('simulated camper scripts', () => {
  it('steady: completes with 12 frames and no warnings', () => {
    const { status, events } = play('steady');
    expect(status.phase).toBe('complete');
    expect(events.filter((e) => e.type === 'commit')).toHaveLength(12);
    expect(status.stats.warnings).toBe(0);
  });

  it('recover: misses the 60° photo, turns back for it, then completes', () => {
    const { status, events } = play('recover');
    expect(events).toContainEqual({ type: 'missed', slot: 2 });
    expect(status.phase).toBe('complete');
    expect(status.stats.recoveries).toBe(1);
  });

  it('too_fast: restarts for speed', () => {
    expect(play('too_fast').status.failReason).toBe('too_fast');
  });

  it('tilted: restarts for tilt', () => {
    expect(play('tilted').status.failReason).toBe('tilt');
  });
});
