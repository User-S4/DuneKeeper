import { FallbackVisionProvider, createVisionProvider, type VisionProvider } from '@app/vlm';
import type { AppConfig } from './config';

/** The configured main vision provider, wrapped with its backup when one is set. Shared by both entry points. */
export async function buildVision(config: AppConfig): Promise<VisionProvider> {
  const primary = await createVisionProvider({
    provider: config.vision.provider,
    model: config.vision.model,
    effort: config.vision.effort,
    apiKeys: config.vision.apiKeys,
    mock: { honourHints: config.profile.id === 'sim', latencyMs: 400 },
  });
  const fb = config.vision.fallback;
  if (!fb) return primary;
  const backup = await createVisionProvider({ provider: fb.provider, model: fb.model, effort: config.vision.effort, apiKeys: config.vision.apiKeys });
  return new FallbackVisionProvider(primary, backup);
}

export function describeVision(vision: VisionProvider): string {
  return vision instanceof FallbackVisionProvider
    ? `${vision.primary.id}/${vision.primary.model}, backup ${vision.backup.id}/${vision.backup.model}`
    : `${vision.id}/${vision.model}`;
}
