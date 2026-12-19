import { z } from 'zod';
import { PROFILE_IDS, PROFILES, VISION_PROVIDER_IDS, type ProfileSettings } from '@app/shared';

// Pure on purpose: the Worker passes its bindings in, local dev passes process.env (see node-env.ts).
const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);

const EnvSchema = z.object({
  APP_PROFILE: z.enum(PROFILE_IDS).default('sim'),
  PORT: z.coerce.number().int().positive().default(8787),
  DB_PATH: z.string().default('data/app.db'),
  REGION_DIRS: z.string().default('regions,regions.private'),
  VLM_PROVIDER: z.enum(VISION_PROVIDER_IDS).default('mock'),
  VLM_MODEL: z.preprocess(emptyToUndefined, z.string().optional()),
  // Optional backup provider, used for a photo when the main provider fails.
  VLM_FALLBACK_PROVIDER: z.preprocess(emptyToUndefined, z.enum(['anthropic', 'openai', 'gemini']).optional()),
  // Optional per-provider models, so photo tests and evaluations can compare providers side by side.
  VLM_MODEL_ANTHROPIC: z.preprocess(emptyToUndefined, z.string().optional()),
  VLM_MODEL_OPENAI: z.preprocess(emptyToUndefined, z.string().optional()),
  VLM_MODEL_GEMINI: z.preprocess(emptyToUndefined, z.string().optional()),
  VLM_EFFORT: z.preprocess(emptyToUndefined, z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional()),
  ANTHROPIC_API_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  OPENAI_API_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  GEMINI_API_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  CORS_ORIGINS: z.preprocess(emptyToUndefined, z.string().optional()),
  STAFF_TOKEN: z.preprocess(emptyToUndefined, z.string().min(12).optional()),
  DEV_TOKEN: z.preprocess(emptyToUndefined, z.string().min(12).optional()),
  GUEST_TOKEN: z.preprocess(emptyToUndefined, z.string().min(12).optional()),
});

export interface AppConfig {
  profile: ProfileSettings;
  port: number;
  /** Local dev only: SQLite file, relative to the repo root. */
  dbPath: string;
  /** Local dev only: region pack folders, relative to the repo root. */
  regionDirs: string[];
  vision: {
    provider: z.infer<typeof EnvSchema>['VLM_PROVIDER'];
    model?: string;
    /** Backup provider and its model, tried when the main provider fails on a photo. */
    fallback?: { provider: 'anthropic' | 'openai' | 'gemini'; model?: string };
    effort?: z.infer<typeof EnvSchema>['VLM_EFFORT'];
    apiKeys: { anthropic?: string; openai?: string; gemini?: string };
    /** Model per provider; the active provider's entry also honours VLM_MODEL. */
    models: { anthropic?: string; openai?: string; gemini?: string };
  };
  corsOrigins: string[] | '*';
  /** Shared secret for the staff dashboard. Unset outside production means the dashboard is open. */
  staffToken?: string;
  /** Password for dev mode on a test server. Unset means dev mode is off there (the simulator needs none). */
  devToken?: string;
  /** View-only password for a test server: opens dev mode and the dashboard without letting anyone change them. */
  guestToken?: string;
}

export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  const e = parsed.data;
  const profile = PROFILES[e.APP_PROFILE];

  if (e.VLM_PROVIDER === 'mock' && !profile.allowMockVision) {
    throw new Error(`Profile "${profile.id}" does not allow the mock vision provider. Set VLM_PROVIDER to a real provider.`);
  }

  const keyVar = { anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY', gemini: 'GEMINI_API_KEY' } as const;
  if (e.VLM_PROVIDER !== 'mock' && !e[keyVar[e.VLM_PROVIDER]]) {
    throw new Error(`VLM_PROVIDER=${e.VLM_PROVIDER} needs ${keyVar[e.VLM_PROVIDER]} in .env.`);
  }
  const fb = e.VLM_FALLBACK_PROVIDER;
  if (fb) {
    if (fb === e.VLM_PROVIDER) throw new Error('VLM_FALLBACK_PROVIDER must differ from VLM_PROVIDER.');
    if (!e[keyVar[fb]]) throw new Error(`VLM_FALLBACK_PROVIDER=${fb} needs ${keyVar[fb]} in .env.`);
  }
  const models = {
    anthropic: e.VLM_MODEL_ANTHROPIC ?? (e.VLM_PROVIDER === 'anthropic' ? e.VLM_MODEL : undefined),
    openai: e.VLM_MODEL_OPENAI ?? (e.VLM_PROVIDER === 'openai' ? e.VLM_MODEL : undefined),
    gemini: e.VLM_MODEL_GEMINI ?? (e.VLM_PROVIDER === 'gemini' ? e.VLM_MODEL : undefined),
  };
  if (fb && fb !== 'anthropic' && !models[fb]) {
    throw new Error(`VLM_FALLBACK_PROVIDER=${fb} needs VLM_MODEL_${fb.toUpperCase()} in .env.`);
  }

  // The same text as a full password would give guests full access.
  if (e.GUEST_TOKEN && (e.GUEST_TOKEN === e.STAFF_TOKEN || e.GUEST_TOKEN === e.DEV_TOKEN)) {
    throw new Error('GUEST_TOKEN must differ from STAFF_TOKEN and DEV_TOKEN.');
  }

  return {
    profile,
    port: e.PORT,
    dbPath: e.DB_PATH,
    regionDirs: e.REGION_DIRS.split(',')
      .map((d) => d.trim())
      .filter(Boolean),
    vision: {
      provider: e.VLM_PROVIDER,
      model: e.VLM_MODEL ?? (e.VLM_PROVIDER === 'mock' ? undefined : { anthropic: e.VLM_MODEL_ANTHROPIC, openai: e.VLM_MODEL_OPENAI, gemini: e.VLM_MODEL_GEMINI }[e.VLM_PROVIDER]),
      models,
      fallback: fb ? { provider: fb, model: models[fb] } : undefined,
      effort: e.VLM_EFFORT,
      apiKeys: { anthropic: e.ANTHROPIC_API_KEY, openai: e.OPENAI_API_KEY, gemini: e.GEMINI_API_KEY },
    },
    staffToken: e.STAFF_TOKEN,
    devToken: e.DEV_TOKEN,
    guestToken: profile.id === 'production' ? undefined : e.GUEST_TOKEN,
    corsOrigins: e.CORS_ORIGINS ? e.CORS_ORIGINS.split(',').map((s) => s.trim()) : profile.id === 'production' ? [] : '*',
  };
}
