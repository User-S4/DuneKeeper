import { z } from 'zod';
import { FrameAnalysisSchema, LITTER_CATEGORIES, type FrameAnalysis, type SimScenario, type VisionProviderId } from '@app/shared';

export interface FrameInput {
  /** Base64 image bytes, no data-URL prefix. */
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/webp' | 'image/png';
  /** Only honoured by the mock provider, and only when the profile allows simulated input. */
  simScenario?: SimScenario;
  /** Replaces the standard instructions (dev mode: another scene, or extra text). */
  instructions?: string;
}

export interface AnalyzeOptions {
  signal?: AbortSignal;
}

export interface VisionProvider {
  readonly id: VisionProviderId;
  readonly model: string;
  analyzeFrame(frame: FrameInput, opts?: AnalyzeOptions): Promise<FrameAnalysis>;
}

/** Raised when a provider answers but its output fails validation. The pipeline counts it as an unusable frame. */
export class VisionOutputError extends Error {
  constructor(
    message: string,
    readonly provider: VisionProviderId,
    readonly raw?: unknown,
  ) {
    super(message);
    this.name = 'VisionOutputError';
  }
}

/**
 * Schema sent to remote providers. Strict structured-output modes reject optional
 * fields and some numeric constraints, so everything is required here and the
 * result is re-validated against the canonical FrameAnalysisSchema afterwards.
 */
export const WireFrameSchema = z.object({
  isCampsiteScene: z.boolean(),
  imageQuality: z.enum(['good', 'fair', 'unusable']),
  litter: z.array(
    z.object({
      category: z.enum(LITTER_CATEGORIES),
      count: z.number().int(),
      description: z.string(),
    }),
  ),
  notes: z.string(),
});
export type WireFrame = z.infer<typeof WireFrameSchema>;

/** Normalise provider output into the canonical shape, or throw VisionOutputError. */
export function toFrameAnalysis(raw: unknown, provider: VisionProviderId): FrameAnalysis {
  const wire = WireFrameSchema.safeParse(raw);
  if (!wire.success) throw new VisionOutputError(`Output failed wire schema: ${wire.error.message}`, provider, raw);
  const candidate = {
    ...wire.data,
    litter: wire.data.litter
      .filter((l) => l.count > 0)
      .map((l) => ({ category: l.category, count: l.count, description: l.description.slice(0, 120) || undefined })),
    notes: wire.data.notes.slice(0, 300),
  };
  const parsed = FrameAnalysisSchema.safeParse(candidate);
  if (!parsed.success) throw new VisionOutputError(`Output failed validation: ${parsed.error.message}`, provider, raw);
  return parsed.data;
}
