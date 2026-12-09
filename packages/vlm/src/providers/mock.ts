import type { FrameAnalysis, SimScenario } from '@app/shared';
import type { AnalyzeOptions, FrameInput, VisionProvider } from '../types';

/** FNV-1a over a sample of the base64 string: cheap, deterministic, good enough to spread scenarios. */
function hash(input: string): number {
  let h = 0x811c9dc5;
  const step = Math.max(1, Math.floor(input.length / 4096));
  for (let i = 0; i < input.length; i += step) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const SCENARIOS: Record<SimScenario, (seed: number) => FrameAnalysis> = {
  clean: () => ({ isCampsiteScene: true, imageQuality: 'good', litter: [], notes: 'Ground clearly visible, no litter seen.' }),
  light_litter: () => ({
    isCampsiteScene: true,
    imageQuality: 'good',
    litter: [{ category: 'plastic_bottle', count: 1 }],
    notes: 'One bottle left near the fire area.',
  }),
  heavy_litter: (seed) => ({
    isCampsiteScene: true,
    imageQuality: 'fair',
    litter: [
      { category: 'plastic_bottle', count: 3 + (seed % 4) },
      { category: 'plastic_bag', count: 2 + (seed % 3) },
      { category: 'can', count: 1 + (seed % 2) },
    ],
    notes: 'Multiple items scattered; low sun creates long shadows.',
  }),
  not_campsite: () => ({ isCampsiteScene: false, imageQuality: 'good', litter: [], notes: 'Frame does not show desert ground.' }),
  unusable: () => ({ isCampsiteScene: false, imageQuality: 'unusable', litter: [], notes: 'Image too dark or blurred to judge.' }),
};

export interface MockOptions {
  /** Artificial latency so the UI's pending states can be exercised. */
  latencyMs?: number;
  /** Honour simScenario hints on frames (only true in the sim profile). */
  honourHints?: boolean;
}

/**
 * Deterministic stand-in for a real VLM. With hints it plays back the requested scenario;
 * without hints the scenario is derived from the image bytes (~70% clean).
 */
export class MockVisionProvider implements VisionProvider {
  readonly id = 'mock' as const;
  readonly model = 'mock-v1';

  constructor(private readonly opts: MockOptions = {}) {}

  async analyzeFrame(frame: FrameInput, opts?: AnalyzeOptions): Promise<FrameAnalysis> {
    const seed = hash(frame.imageBase64);
    const latency = this.opts.latencyMs ?? 150;
    if (latency > 0) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, latency);
        opts?.signal?.addEventListener('abort', () => {
          clearTimeout(t);
          reject(opts.signal?.reason ?? new Error('aborted'));
        });
      });
    }
    if (this.opts.honourHints && frame.simScenario) return SCENARIOS[frame.simScenario](seed);
    const roll = seed % 100;
    const scenario: SimScenario = roll < 70 ? 'clean' : roll < 85 ? 'light_litter' : roll < 95 ? 'heavy_litter' : 'unusable';
    return SCENARIOS[scenario](seed);
  }
}
