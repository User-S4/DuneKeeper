import type { SubmissionSummary } from '@app/shared';

/** The phone's clock may differ a little from the server's. */
const CLOCK_SLACK_MS = 5 * 60_000;

/**
 * Splits a camper's scans into the one that matters now and the earlier ones, so each scan is shown
 * once. A scan still being sent comes first; a result from before this check-in is an earlier one.
 */
export function splitScans(submissions: SubmissionSummary[], sending: string[], checkedInAt: string | null): { current: SubmissionSummary | null; earlier: SubmissionSummary[] } {
  const known = submissions.filter((s) => !sending.includes(s.clientId));
  const latest = known[0];
  const thisVisit = !!latest && (!checkedInAt || new Date(latest.receivedAt).getTime() >= new Date(checkedInAt).getTime() - CLOCK_SLACK_MS);
  const current = latest && thisVisit && sending.length === 0 ? latest : null;
  return { current, earlier: known.filter((s) => s !== current).slice(0, 5) };
}
