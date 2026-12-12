import { describe, expect, it } from 'vitest';
import { cameraHeading, headingDelta } from './orientation';

/** Adds up heading changes along a sequence of orientation readings, like watchTurn does. */
function totalTurn(readings: Array<[number, number, number]>): number {
  let turn = 0;
  let last: number | null = null;
  for (const [a, b, g] of readings) {
    const h = cameraHeading(a, b, g);
    if (h === null) continue;
    if (last !== null) turn += headingDelta(last, h);
    last = h;
  }
  return turn;
}

/** A camper turning right: alpha falls steadily (it grows anticlockwise). */
function turnRight(degrees: number, beta: number, gamma: number, step = 5): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = [];
  for (let d = 0; d <= degrees; d += step) out.push([(((-d) % 360) + 360) % 360, beta, gamma]);
  return out;
}

describe('camera heading from orientation angles', () => {
  it('upright phone: heading is minus alpha', () => {
    expect(cameraHeading(0, 90, 0)).toBeCloseTo(0);
    expect(cameraHeading(270, 90, 0)).toBeCloseTo(90);
    expect(cameraHeading(90, 90, 0)).toBeCloseTo(270);
  });

  it('phone tilted down for the scan gives the same heading', () => {
    expect(cameraHeading(300, 65, 0)).toBeCloseTo(60);
  });

  it('is undefined with the camera pointing straight down', () => {
    expect(cameraHeading(123, 0, 0)).toBeNull();
  });

  it('one full right turn adds up to 360°, two to 720°', () => {
    expect(totalTurn(turnRight(360, 65, 0))).toBeCloseTo(360, 0);
    expect(totalTurn(turnRight(720, 65, 0))).toBeCloseTo(720, 0);
  });

  it('still reads a full turn when the phone is a little rolled or tilted', () => {
    expect(totalTurn(turnRight(360, 65, 8))).toBeCloseTo(360, 0);
    expect(totalTurn(turnRight(360, 80, -6))).toBeCloseTo(360, 0);
  });

  it('turning left counts down', () => {
    const left = turnRight(180, 65, 0).map(([a, b, g]) => [(360 - a) % 360, b, g] as [number, number, number]);
    expect(totalTurn(left)).toBeCloseTo(-180, 0);
  });

  it('headingDelta takes the short way round', () => {
    expect(headingDelta(350, 10)).toBeCloseTo(20);
    expect(headingDelta(10, 350)).toBeCloseTo(-20);
    expect(headingDelta(90, 90)).toBeCloseTo(0);
  });
});
