import { describe, expect, it } from 'vitest';
import { DEFAULT_GUIDED_SCAN, SweepEngine, type FrameQuality, type SweepEvent, type SweepTick, type TickResult } from './scan';

const FPS = 30;
const DT = 1000 / FPS;
const GOOD: FrameQuality = { sharpness: 100, meanLuma: 120, clipped: 0, motion: 3 };

interface Step {
  /** Seconds this step lasts. */
  sec: number;
  /** Turning speed, degrees per second. */
  rate?: number;
  pitch?: number | null;
  portrait?: boolean;
  quality?: (turn: number) => FrameQuality | null;
  /** Freeze the sensor clock (simulates a sensor that stopped reporting). */
  sensorDead?: boolean;
}

interface Driver {
  engine: SweepEngine;
  t: number;
  turn: number;
  turnAt: number;
}
const driver = (): Driver => ({ engine: new SweepEngine(), t: 0, turn: 0, turnAt: 0 });

/** Drive an engine through a scripted trace and collect everything it emitted. Pass the same driver to continue a trace. */
function run(steps: Step[], d: Driver = driver()) {
  const { engine } = d;
  let { t, turn, turnAt } = d;
  const save = () => Object.assign(d, { t, turn, turnAt });
  const events: SweepEvent[] = [];
  let last: TickResult | null = null;
  let keeps = 0;
  for (const step of steps) {
    const n = Math.round(step.sec * FPS);
    for (let i = 0; i < n; i++) {
      t += DT;
      turn += ((step.rate ?? 0) * DT) / 1000;
      if (!step.sensorDead) turnAt = t;
      const tick: SweepTick = {
        t,
        turnDeg: turn,
        turnAt,
        pitchDeg: step.pitch === undefined ? -25 : step.pitch,
        portrait: step.portrait ?? true,
        quality: step.quality ? step.quality(turn) : GOOD,
      };
      last = engine.tick(tick);
      if (last.keep) keeps++;
      events.push(...last.events);
      if (last.status.phase === 'complete' || last.status.phase === 'failed') {
        save();
        return { events, status: last.status, keeps };
      }
    }
  }
  save();
  return { events, status: last!.status, keeps };
}

const commits = (events: SweepEvent[]) => events.filter((e) => e.type === 'commit').map((e) => (e.type === 'commit' ? e.frame : null)!);
const restart = (events: SweepEvent[]) => events.find((e) => e.type === 'restart');

describe('guided sweep', () => {
  it('waits for the right tilt, then a steady full turn gives 12 frames, one per 30°', () => {
    const { events, status } = run([
      { sec: 1, pitch: 0 }, // phone held level: not started yet
      { sec: 1 }, //           tilted down: sweep starts
      { sec: 20, rate: 25 },
    ]);
    expect(events[0]).toEqual({ type: 'started' });
    expect(status.phase).toBe('complete');
    const frames = commits(events);
    expect(frames.map((f) => f.slot)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    for (const f of frames) expect(Math.abs(f.turnDeg - f.slot * 30)).toBeLessThanOrEqual(DEFAULT_GUIDED_SCAN.windowDeg);
    expect(status.progressDeg).toBeGreaterThanOrEqual(370);
    expect(status.stats).toMatchObject({ warnings: 0, recoveries: 0 });
  });

  it('keeps the sharpest image inside each window', () => {
    // Sharpness peaks exactly on each target angle.
    const peaked = (turn: number) => ({ ...GOOD, sharpness: 200 - Math.abs(((turn + 15) % 30) - 15) * 10 });
    const { events } = run([{ sec: 1 }, { sec: 20, rate: 20, quality: peaked }]);
    for (const f of commits(events)) expect(Math.abs(f.turnDeg - f.slot * 30)).toBeLessThan(1.5);
  });

  it('tier 1: a slightly fast turn warns but still completes', () => {
    const { events, status } = run([{ sec: 1 }, { sec: 12, rate: 42 }]);
    expect(status.phase).toBe('complete');
    expect(commits(events)).toHaveLength(12);
    expect(status.stats.warnings).toBe(1);
  });

  it('tier 1: tilt a little off warns but still completes', () => {
    const { status } = run([{ sec: 1 }, { sec: 20, rate: 25, pitch: -33 }]);
    expect(status.phase).toBe('complete');
    expect(status.stats.warnings).toBe(1);
  });

  it('tier 2: a blurred window is missed, the arrow points back, and turning back recovers it', () => {
    // Everything around 60° (slot 2) is blurred on the first pass.
    let firstPass = true;
    const blurAt60 = (turn: number) => {
      if (turn > 80) firstPass = false;
      return firstPass && turn > 50 && turn < 70 ? { ...GOOD, sharpness: 5 } : GOOD;
    };
    const d = driver();
    const a = run([{ sec: 1, quality: blurAt60 }, { sec: 3.6, rate: 25, quality: blurAt60 }], d); // to ~90°
    expect(a.events).toContainEqual({ type: 'missed', slot: 2 });
    expect(a.status.arrow).toBe('back');
    expect(a.status.hint).toBe('go_back');

    const b = run([{ sec: 1.2, rate: -25, quality: blurAt60 }, { sec: 16, rate: 25, quality: blurAt60 }], d);
    expect(b.status.phase).toBe('complete');
    expect(b.status.stats.recoveries).toBe(1);
    expect(new Set([...commits(a.events), ...commits(b.events)].map((f) => f.slot)).size).toBe(12);
  });

  it('tier 2: a missed frame can also be picked up by carrying on round the circle', () => {
    const blurOnce = (turn: number) => (turn > 50 && turn < 70 ? { ...GOOD, sharpness: 5 } : GOOD);
    const { status, events } = run([{ sec: 1, quality: blurOnce }, { sec: 40, rate: 25, quality: blurOnce }]);
    expect(status.phase).toBe('complete');
    expect(commits(events).map((f) => f.slot)).toContain(2);
    expect(status.progressDeg).toBeGreaterThan(400);
  });

  it('tier 2: landscape pauses capture without failing', () => {
    const { status, events } = run([{ sec: 1 }, { sec: 2, rate: 25 }, { sec: 1, portrait: false }, { sec: 1 }]);
    expect(status.phase).toBe('sweep');
    expect(restart(events)).toBeUndefined();
  });

  it('tier 3: turning far too fast restarts', () => {
    const { events, status } = run([{ sec: 1 }, { sec: 3, rate: 80 }]);
    expect(restart(events)).toEqual({ type: 'restart', reason: 'too_fast' });
    expect(status.phase).toBe('failed');
  });

  it('tier 3: turning back a long way restarts', () => {
    const { events } = run([{ sec: 1 }, { sec: 4, rate: 25 }, { sec: 4, rate: -25 }]);
    expect(restart(events)).toEqual({ type: 'restart', reason: 'reversed' });
  });

  it('tier 3: tilt far off for over 2 s restarts', () => {
    const { events } = run([{ sec: 1 }, { sec: 1, rate: 25 }, { sec: 3, rate: 25, pitch: 5 }]);
    expect(restart(events)).toEqual({ type: 'restart', reason: 'tilt' });
  });

  it('tier 3: a covered camera restarts', () => {
    const { events } = run([{ sec: 1 }, { sec: 1, rate: 25 }, { sec: 3, rate: 25, quality: () => ({ ...GOOD, meanLuma: 4 }) }]);
    expect(restart(events)).toEqual({ type: 'restart', reason: 'dark' });
  });

  it('tier 3: standing still restarts', () => {
    const { events } = run([{ sec: 1 }, { sec: 1, rate: 25 }, { sec: 11 }]);
    expect(restart(events)).toEqual({ type: 'restart', reason: 'stalled' });
  });

  it('tier 3: a sensor that stops reporting restarts', () => {
    const { events } = run([{ sec: 1 }, { sec: 1, rate: 25 }, { sec: 2, sensorDead: true }]);
    expect(restart(events)).toEqual({ type: 'restart', reason: 'sensor_lost' });
  });

  it('tier 3: a very slow turn times out', () => {
    const { events } = run([{ sec: 1 }, { sec: 70, rate: 4 }]);
    expect(restart(events)).toEqual({ type: 'restart', reason: 'timeout' });
  });

  it('accepts at most two frames facing the sun', () => {
    const sunny = () => ({ ...GOOD, clipped: 0.6 });
    const { events, status } = run([{ sec: 1 }, { sec: 40, rate: 25, quality: sunny }]);
    expect(commits(events).filter((f) => f.bright)).toHaveLength(2);
    expect(status.phase).not.toBe('complete');
  });

  it('works without tilt data (sensor-less pitch)', () => {
    const { status } = run([{ sec: 1, pitch: null }, { sec: 20, rate: 25, pitch: null }]);
    expect(status.phase).toBe('complete');
  });
  it('records why a photo spot was skipped, and clears it once the spot is filled', () => {
    const d = driver();
    // Aim, turn to just before spot 2 (30°), then pass it tilted too far up (but not long enough to restart).
    let r = run([{ sec: 1 }, { sec: 0.8, rate: 25 }, { sec: 0.9, rate: 25, pitch: -10 }], d);
    expect(r.status.missed).toContain(1);
    expect(r.status.skips[1]).toBe('tilt');
    expect(r.status.skips[0]).toBeNull();
    // Go back to fetch it with the phone held right: the reason is cleared.
    r = run([{ sec: 0.7, rate: -25 }, { sec: 0.7, rate: 25 }], d);
    expect(r.status.filled[1]).toBe(true);
    expect(r.status.skips[1]).toBeNull();
  });

  it('marks a spot passed with a blurry image as blurry', () => {
    const blurAt = (turn: number) => ({ ...GOOD, sharpness: turn > 50 && turn < 70 ? 10 : 100 });
    const { status } = run([{ sec: 1, quality: blurAt }, { sec: 3.2, rate: 25, quality: blurAt }]);
    expect(status.missed).toContain(2);
    expect(status.skips[2]).toBe('blurry');
  });
});
