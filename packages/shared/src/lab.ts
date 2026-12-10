import { z } from 'zod';
import type { FrameResult, VerificationResult } from './activity';
import { MAX_FRAME_BASE64_CHARS } from './activity';
import { VISION_PROVIDER_IDS, type VisionProviderId } from './vision';

/**
 * Photo testing: staff run real photos (or frames pulled from a video) through the vision model
 * and the same aggregation the live pipeline uses, without location, compass or timing rules.
 * Nothing here creates a submission, earns rewards or appears in statistics.
 */

export const LAB_MAX_FRAMES = 12;

export const LabFrameSchema = z.object({
  imageBase64: z.string().min(100).max(MAX_FRAME_BASE64_CHARS),
  mimeType: z.enum(['image/jpeg', 'image/webp', 'image/png']),
  /** File name or "video 0:12", shown back in the results. */
  label: z.string().max(200).optional(),
});
export type LabFrame = z.infer<typeof LabFrameSchema>;

export const LabAnalyzeInputSchema = z.object({
  frames: z.array(LabFrameSchema).min(1).max(LAB_MAX_FRAMES),
  /** Defaults to the server's configured provider. */
  provider: z.enum(VISION_PROVIDER_IDS).optional(),
});
export type LabAnalyzeInput = z.infer<typeof LabAnalyzeInputSchema>;

export interface LabProviderOption {
  id: VisionProviderId;
  model: string;
  isDefault: boolean;
}

export interface LabResult {
  provider: VisionProviderId;
  model: string;
  elapsedMs: number;
  decision: Pick<VerificationResult, 'status' | 'rating' | 'reasons' | 'litter' | 'usableFrames' | 'agreement'>;
  frames: Array<FrameResult & { label?: string }>;
}

/* ------------------------------------------------------------------ */
/* Evaluation labels                                                    */
/* ------------------------------------------------------------------ */

/**
 * Folder names used to label evaluation photos, and the outcome each one should produce.
 * "unusable" photos are expected to be sent to staff review rather than judged.
 */
export const EVAL_LABELS = ['clean', 'light_litter', 'heavy_litter', 'not_campsite', 'unusable'] as const;
export type EvalLabel = (typeof EVAL_LABELS)[number];

export function isEvalLabel(v: string): v is EvalLabel {
  return (EVAL_LABELS as readonly string[]).includes(v);
}

/** Map a pipeline decision back onto the label vocabulary, so expected and actual can be compared. */
export function outcomeLabel(d: Pick<VerificationResult, 'status' | 'rating'>): EvalLabel {
  switch (d.status) {
    case 'verified':
      return 'clean';
    case 'needs_cleanup':
      return d.rating === 'not_safe' ? 'heavy_litter' : 'light_litter';
    case 'rejected':
      return 'not_campsite';
    default:
      return 'unusable';
  }
}
