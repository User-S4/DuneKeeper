import type {
  SiteRating,
  FrameResult,
  LitterCategory,
  LitterEstimate,
  ProfileSettings,
  VerificationCheck,
  VerificationResult,
} from '@app/shared';

/** At or above this estimated item count a site is rated "not safe" rather than "almost". */
export const NOT_SAFE_THRESHOLD = 3;

type Decision = Pick<VerificationResult, 'status' | 'rating' | 'reasons' | 'litter' | 'usableFrames' | 'agreement'>;

/**
 * Combine per-frame model output and rule checks into one decision.
 *
 * Frames of a 360° pan overlap, so litter counts are not summed across frames: for each
 * category the highest single-frame count is used as a conservative estimate.
 * Precedence: rejected > needs_cleanup > needs_review > verified.
 */
export function aggregate(frames: FrameResult[], checks: VerificationCheck[], profile: ProfileSettings): Decision {
  const minAgreement = profile.verification.minFrameAgreement;
  const reasons: string[] = [];
  const reviewChecks = checks.filter((c) => !c.passed && c.onFail === 'review').map((c) => c.id);

  const analyzed = frames.filter((f) => f.analysis !== null).map((f) => f.analysis!);
  const judged = analyzed.filter((a) => a.imageQuality !== 'unusable');
  const usable = judged.filter((a) => a.isCampsiteScene);

  const litterMax = new Map<LitterCategory, number>();
  for (const a of usable) {
    for (const item of a.litter) litterMax.set(item.category, Math.max(litterMax.get(item.category) ?? 0, item.count));
  }
  const litter: LitterEstimate[] = [...litterMax.entries()].filter(([, n]) => n > 0).map(([category, count]) => ({ category, count }));
  const total = litter.reduce((s, l) => s + l.count, 0);

  const agreement = judged.length ? usable.length / judged.length : null;
  const base = { litter, usableFrames: usable.length, agreement };

  // Most good-quality frames show something other than a desert campsite.
  if (judged.length >= Math.ceil(profile.verification.minFrames / 2) && agreement !== null && agreement < 0.5) {
    return { ...base, status: 'rejected', rating: null, reasons: ['not_a_campsite'] };
  }

  // Litter seen in usable frames always means the camper has cleaning to do, whatever else is uncertain.
  if (total > 0) {
    const rating: SiteRating = total >= NOT_SAFE_THRESHOLD ? 'not_safe' : 'almost';
    return { ...base, status: 'needs_cleanup', rating, reasons: ['litter_found'] };
  }

  if (judged.length === 0) reasons.push('no_judgeable_frames');
  else if (agreement !== null && agreement < minAgreement) reasons.push('scene_inconsistent');
  if (frames.length > 0 && usable.length / frames.length < minAgreement) reasons.push('too_few_usable_frames');
  const failedFrames = frames.filter((f) => f.analysis === null).length;
  if (failedFrames > 0 && failedFrames * 2 >= frames.length) reasons.push('vision_output_invalid');
  reasons.push(...reviewChecks.map((id) => `check:${id}`));

  if (reasons.length > 0) return { ...base, status: 'needs_review', rating: null, reasons };
  return { ...base, status: 'verified', rating: 'camel_safe', reasons: ['clean'] };
}
