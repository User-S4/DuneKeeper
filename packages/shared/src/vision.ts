import { z } from 'zod';

export const LITTER_CATEGORIES = [
  'plastic_bottle',
  'plastic_bag',
  'food_packaging',
  'can',
  'glass',
  'cigarette',
  'other',
] as const;
export type LitterCategory = (typeof LITTER_CATEGORIES)[number];

/** Structured output every vision provider must return for a single keyframe. */
export const FrameAnalysisSchema = z.object({
  /** Does the frame plausibly show an outdoor desert campsite area (sand, ground, camp gear, vehicle tracks)? */
  isCampsiteScene: z.boolean(),
  imageQuality: z.enum(['good', 'fair', 'unusable']),
  litter: z
    .array(
      z.object({
        category: z.enum(LITTER_CATEGORIES),
        count: z.number().int().min(0).max(500),
        description: z.string().max(120).optional(),
      }),
    )
    .max(20),
  notes: z.string().max(300),
});
export type FrameAnalysis = z.infer<typeof FrameAnalysisSchema>;

/** Scenario hint attached to simulated frames so mock runs are controllable in the sim profile. */
export const SIM_SCENARIOS = ['clean', 'light_litter', 'heavy_litter', 'not_campsite', 'unusable'] as const;
export type SimScenario = (typeof SIM_SCENARIOS)[number];

export const VISION_PROVIDER_IDS = ['mock', 'anthropic', 'openai', 'gemini'] as const;
export type VisionProviderId = (typeof VISION_PROVIDER_IDS)[number];
