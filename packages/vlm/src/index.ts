import type { VisionProviderId } from '@app/shared';
import { MockVisionProvider } from './providers/mock';
import type { VisionProvider } from './types';

export * from './types';
export { FRAME_ANALYSIS_INSTRUCTIONS, frameInstructions } from './prompt';
export { MockVisionProvider } from './providers/mock';
export { FallbackVisionProvider } from './fallback';

export interface VisionConfig {
  provider: VisionProviderId;
  model?: string;
  apiKeys?: Partial<Record<Exclude<VisionProviderId, 'mock'>, string>>;
  /** Anthropic only: effort level. */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  mock?: { latencyMs?: number; honourHints?: boolean };
}

/**
 * Build the configured provider. Real SDKs are imported lazily so the mock path
 * (the default for local testing) never loads vendor code.
 */
export async function createVisionProvider(cfg: VisionConfig): Promise<VisionProvider> {
  switch (cfg.provider) {
    case 'mock':
      return new MockVisionProvider(cfg.mock);
    case 'anthropic': {
      const { AnthropicVisionProvider } = await import('./providers/anthropic');
      return new AnthropicVisionProvider({ apiKey: cfg.apiKeys?.anthropic, model: cfg.model, effort: cfg.effort });
    }
    case 'openai': {
      if (!cfg.model) throw new Error('VLM_MODEL is required for the openai provider');
      const { OpenAIVisionProvider } = await import('./providers/openai');
      return new OpenAIVisionProvider({ apiKey: cfg.apiKeys?.openai, model: cfg.model });
    }
    case 'gemini': {
      if (!cfg.model) throw new Error('VLM_MODEL is required for the gemini provider');
      const { GeminiVisionProvider } = await import('./providers/gemini');
      return new GeminiVisionProvider({ apiKey: cfg.apiKeys?.gemini, model: cfg.model });
    }
  }
}
