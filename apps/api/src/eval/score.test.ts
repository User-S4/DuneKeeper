import { describe, expect, it } from 'vitest';
import type { LabResult } from '@app/shared';
import { renderReport, scoreEval, type EvalCase } from './score';

function result(status: LabResult['decision']['status'], rating: LabResult['decision']['rating'] = null): LabResult {
  return {
    provider: 'mock',
    model: 'stub',
    elapsedMs: 2000,
    decision: { status, rating, reasons: [], litter: [], usableFrames: 1, agreement: 1 },
    frames: [{ index: 0, heading: null, analysis: { isCampsiteScene: true, imageQuality: 'good', litter: [], notes: '' } }],
  };
}

const cases: EvalCase[] = [
  { id: 'clean/a.jpg', expected: 'clean', result: result('verified', 'camel_safe') },
  { id: 'clean/b.jpg', expected: 'clean', result: result('needs_cleanup', 'almost') },
  { id: 'light/a.jpg', expected: 'light_litter', result: result('needs_cleanup', 'almost') },
  { id: 'heavy/a.jpg', expected: 'heavy_litter', result: result('verified', 'camel_safe') },
  { id: 'heavy/b', expected: 'heavy_litter', result: result('needs_cleanup', 'not_safe') },
  { id: 'other/a.jpg', expected: 'not_campsite', result: result('rejected') },
  { id: 'dark/a.jpg', expected: 'unusable', result: null, error: 'unreadable' },
];

describe('evaluation scoring', () => {
  const s = scoreEval(cases);

  it('counts accuracy over the cases that ran', () => {
    expect(s.total).toBe(7);
    expect(s.ran).toBe(6);
    expect(s.errors).toBe(1);
    expect(s.correct).toBe(4);
    expect(s.accuracy).toBeCloseTo(4 / 6);
    expect(s.confusion.heavy_litter.clean).toBe(1);
  });

  it('separates missed litter from false alarms', () => {
    expect(s.litter.missedLitter).toBe(1);
    expect(s.litter.falseAlarms).toBe(1);
    expect(s.litter.recall).toBeCloseTo(2 / 3);
    expect(s.litter.precision).toBeCloseTo(2 / 3);
  });

  it('lists mistakes and failures in the report', () => {
    const md = renderReport({ provider: 'mock', model: 'stub', dataset: 'eval-data', startedAt: 'now', cases, score: s });
    expect(md).toContain('Outcome accuracy: 67%');
    expect(md).toContain('`heavy/a.jpg`');
    expect(md).toContain('`dark/a.jpg`: unreadable');
    expect(md).not.toContain('`clean/a.jpg`');
  });
});
