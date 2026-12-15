import { VISION_PROVIDER_IDS, type LabFrame, type LabProviderOption, type LabResult, type ProfileSettings, type VisionProviderId } from '@app/shared';
import { FallbackVisionProvider, createVisionProvider, type VisionProvider } from '@app/vlm';
import type { AppConfig } from '../config';
import { aggregate } from './aggregate';
import { analyzeFrames } from './pipeline';

/**
 * Photo testing judges whatever photos it is given, however many. Thresholds that only make sense
 * for a live 360° pan (minimum frame count) are relaxed; agreement rules stay as the profile sets them.
 */
export function labProfile(profile: ProfileSettings): ProfileSettings {
  return { ...profile, verification: { ...profile.verification, minFrames: 1 } };
}

/** Builds and caches one provider per id, so photo tests can compare every provider that has a key. */
export class LabProviders {
  private cache = new Map<VisionProviderId, Promise<VisionProvider>>();
  private readonly defaultVision: VisionProvider;

  constructor(
    private readonly config: AppConfig,
    defaultVision: VisionProvider,
  ) {
    // Photo tests compare providers one by one, so they use the main provider without its backup.
    this.defaultVision = defaultVision instanceof FallbackVisionProvider ? defaultVision.primary : defaultVision;
    this.cache.set(defaultVision.id, Promise.resolve(defaultVision));
  }

  /** Providers that can run right now: the active one, the mock where allowed, and any real one with a key (and model where required). */
  options(): LabProviderOption[] {
    const { vision } = this.config;
    const out: LabProviderOption[] = [];
    for (const id of VISION_PROVIDER_IDS) {
      if (id === this.defaultVision.id) {
        out.push({ id, model: this.defaultVision.model, isDefault: true });
        continue;
      }
      if (id === 'mock') {
        if (this.config.profile.allowMockVision) out.push({ id, model: 'mock-v1', isDefault: false });
        continue;
      }
      if (!vision.apiKeys[id]) continue;
      const model = vision.models[id];
      if (id !== 'anthropic' && !model) continue;
      out.push({ id, model: model ?? 'default', isDefault: false });
    }
    return out;
  }

  get(id: VisionProviderId | undefined): Promise<VisionProvider> | null {
    const target = id ?? this.defaultVision.id;
    if (!this.options().some((o) => o.id === target)) return null;
    let p = this.cache.get(target);
    if (!p) {
      p = createVisionProvider({
        provider: target,
        model: target === 'mock' ? undefined : this.config.vision.models[target],
        effort: this.config.vision.effort,
        apiKeys: this.config.vision.apiKeys,
        mock: { honourHints: false },
      });
      // A failed construction should not be cached forever.
      p.catch(() => this.cache.delete(target));
      this.cache.set(target, p);
    }
    return p;
  }
}

/** Analyse photos with the live pipeline's vision step and aggregation, minus the capture rules. */
export async function runLab(vision: VisionProvider, frames: LabFrame[], profile: ProfileSettings, instructions?: string): Promise<LabResult> {
  const started = Date.now();
  const { frameResults } = await analyzeFrames(
    vision,
    frames.map((f) => ({ imageBase64: f.imageBase64, mimeType: f.mimeType, instructions })),
  );
  const decision = aggregate(frameResults, [], labProfile(profile));
  return {
    provider: vision.id,
    model: vision.model,
    elapsedMs: Date.now() - started,
    decision,
    frames: frameResults.map((r, i) => ({ ...r, label: frames[i]?.label })),
  };
}
