import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { PROFILE_IDS, PROFILES, VISION_PROVIDER_IDS, type ProfileSettings } from '@app/shared';

export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const envFile = resolve(REPO_ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);

const EnvSchema = z.object({
  APP_PROFILE: z.enum(PROFILE_IDS).default('sim'),
  PORT: z.coerce.number().int().positive().default(8787),
  DB_PATH: z.string().default('data/app.db'),
  REGION_DIRS: z.string().default('regions,regions.private'),
  VLM_PROVIDER: z.enum(VISION_PROVIDER_IDS).default('mock'),
  VLM_MODEL: z.preprocess(emptyToUndefined, z.string().optional()),
  VLM_EFFORT: z.preprocess(emptyToUndefined, z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional()),
  ANTHROPIC_API_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  OPENAI_API_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  GEMINI_API_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  CORS_ORIGINS: z.preprocess(emptyToUndefined, z.string().optional()),
  STAFF_TOKEN: z.preprocess(emptyToUndefined, z.string().min(12).optional()),
});

export interface AppConfig {
  profile: ProfileSettings;
  port: number;
  dbPath: string;
  regionDirs: string[];
  vision: {
    provider: z.infer<typeof EnvSchema>['VLM_PROVIDER'];
    model?: string;
    effort?: z.infer<typeof EnvSchema>['VLM_EFFORT'];
    apiKeys: { anthropic?: string; openai?: string; gemini?: string };
  };
  corsOrigins: string[] | '*';
  /** Shared secret for the staff dashboard. Unset outside production means the dashboard is open. */
  staffToken?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  const e = parsed.data;
  const profile = PROFILES[e.APP_PROFILE];

  if (e.VLM_PROVIDER === 'mock' && !profile.allowMockVision) {
    throw new Error(`Profile "${profile.id}" does not allow the mock vision provider. Set VLM_PROVIDER to a real provider.`);
  }

  return {
    profile,
    port: e.PORT,
    dbPath: resolve(REPO_ROOT, e.DB_PATH),
    regionDirs: e.REGION_DIRS.split(',')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => resolve(REPO_ROOT, d)),
    vision: {
      provider: e.VLM_PROVIDER,
      model: e.VLM_MODEL,
      effort: e.VLM_EFFORT,
      apiKeys: { anthropic: e.ANTHROPIC_API_KEY, openai: e.OPENAI_API_KEY, gemini: e.GEMINI_API_KEY },
    },
    staffToken: e.STAFF_TOKEN,
    corsOrigins: e.CORS_ORIGINS ? e.CORS_ORIGINS.split(',').map((s) => s.trim()) : profile.id === 'production' ? [] : '*',
  };
}
