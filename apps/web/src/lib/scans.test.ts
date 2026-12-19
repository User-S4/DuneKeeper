import { describe, expect, it } from 'vitest';
import type { SubmissionSummary } from '@app/shared';
import { splitScans } from './scans';

const at = (min: number) => new Date(Date.UTC(2026, 0, 1, 12, min)).toISOString();
const scan = (id: string, min: number): SubmissionSummary => ({ id, clientId: `c-${id}`, status: 'verified', rating: 'camel_safe', reasons: [], litter: [], receivedAt: at(min), decidedAt: at(min) });
const ids = (r: ReturnType<typeof splitScans>) => [r.current?.id ?? null, r.earlier.map((s) => s.id)];

describe('which scan is shown as the current one', () => {
  it('shows the latest scan of this visit, and the others as earlier ones', () => {
    expect(ids(splitScans([scan('b', 40), scan('a', 30)], [], at(0)))).toEqual(['b', ['a']]);
    expect(ids(splitScans([scan('b', 40)], [], null))).toEqual([null, ['b']]);
    expect(ids(splitScans([], [], at(0)))).toEqual([null, []]);
  });

  it('does not keep a result from before this check-in, allowing for a clock that is a little off', () => {
    expect(ids(splitScans([scan('old', 10)], [], at(30)))).toEqual([null, ['old']]);
    expect(ids(splitScans([scan('new', 28)], [], at(30)))).toEqual(['new', []]);
  });

  it('never shows a scan twice while it is still being sent', () => {
    expect(ids(splitScans([scan('b', 40), scan('a', 30)], ['c-b'], at(0)))).toEqual(['a', []]);
  });
});
