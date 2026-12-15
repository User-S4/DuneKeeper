import { FallbackVisionProvider, createVisionProvider, type VisionProvider } from '@app/vlm';
import { DEV_MODELS, VISION_PROVIDER_IDS, type AdminSettings, type DevOptions, type DevSettings, type ModelChoice } from '@app/shared';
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

/**
 * Dev mode: providers built on demand for the model a scan asked for, cached by provider and model.
 * Only models listed in DEV_MODELS (or the configured ones) and providers with a key are offered.
 */
export class VisionPool {
  private cache = new Map<string, Promise<VisionProvider>>();

  constructor(
    private readonly config: AppConfig,
    readonly defaultVision: VisionProvider,
  ) {}

  /** Providers that can run, each with the models dev mode may pick. */
  options(): DevOptions['providers'] {
    const { vision, profile } = this.config;
    const out: DevOptions['providers'] = [];
    for (const id of VISION_PROVIDER_IDS) {
      if (id === 'mock' ? !profile.allowMockVision : !vision.apiKeys[id]) continue;
      const configured = id === 'mock' ? undefined : vision.models[id];
      const models = [...new Set([configured, ...DEV_MODELS[id]].filter((m): m is string => !!m))];
      if (models.length) out.push({ id, models });
    }
    return out;
  }

  /** The models the server was deployed with. */
  defaults(): DevOptions['defaults'] {
    const v = this.defaultVision;
    if (v instanceof FallbackVisionProvider) {
      return { primary: { provider: v.primary.id, model: v.primary.model }, backup: { provider: v.backup.id, model: v.backup.model } };
    }
    return { primary: { provider: v.id, model: v.model }, backup: null };
  }

  /** The models in use: the dashboard's choice where it made one that can still run, else the deployed ones. */
  current(admin?: AdminSettings | null): DevOptions['defaults'] {
    const d = this.defaults();
    const ok = (c: ModelChoice) => this.options().some((o) => o.id === c.provider && o.models.includes(c.model));
    const primary = admin?.primary && ok(admin.primary) ? admin.primary : d.primary;
    const chosen = admin?.backup === undefined || (admin.backup && !ok(admin.backup)) ? d.backup : admin.backup;
    const same = chosen && chosen.provider === primary.provider && chosen.model === primary.model;
    return { primary, backup: same ? null : chosen };
  }

  private one(choice: ModelChoice): Promise<VisionProvider> | null {
    if (!this.options().some((o) => o.id === choice.provider && o.models.includes(choice.model))) return null;
    // The configured providers are reused as they are.
    const v = this.defaultVision;
    for (const known of v instanceof FallbackVisionProvider ? [v.primary, v.backup] : [v]) {
      if (known.id === choice.provider && known.model === choice.model) return Promise.resolve(known);
    }
    const key = `${choice.provider}:${choice.model}`;
    let p = this.cache.get(key);
    if (!p) {
      p = createVisionProvider({
        provider: choice.provider,
        model: choice.model,
        effort: this.config.vision.effort,
        apiKeys: this.config.vision.apiKeys,
        mock: { honourHints: true, latencyMs: 400 },
      });
      p.catch(() => this.cache.delete(key));
      this.cache.set(key, p);
    }
    return p;
  }

  /** The vision provider for a scan: dev mode's choice, else the dashboard's, else the deployed one. */
  async forSettings(s: DevSettings | null | undefined, admin?: AdminSettings | null): Promise<VisionProvider> {
    const dev = s?.mode === 'dev' ? s : null;
    const devChose = !!dev?.primary || dev?.backup !== undefined;
    if (!devChose && !admin?.primary && admin?.backup === undefined) return this.defaultVision;
    const d = this.current(admin);
    const primaryChoice = dev?.primary ?? d.primary;
    const backupChoice = dev?.backup === undefined ? d.backup : dev.backup;
    const primary = (await this.one(primaryChoice)) ?? this.defaultVision;
    if (!backupChoice) return primary instanceof FallbackVisionProvider ? primary.primary : primary;
    const backup = await this.one(backupChoice);
    if (!backup) return primary;
    return new FallbackVisionProvider(primary instanceof FallbackVisionProvider ? primary.primary : primary, backup);
  }
}
