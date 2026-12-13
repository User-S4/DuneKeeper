import { serve } from '@hono/node-server';
import { FallbackVisionProvider, createVisionProvider } from '@app/vlm';
import { createApp } from './app';
import { REPO_ROOT, loadConfig } from './config';
import { openDb } from './db';
import { RegionRegistry } from './regions/registry';
import { VerificationRunner } from './verification/runner';

const FRAME_PURGE_INTERVAL_MS = 15 * 60_000;

const config = loadConfig();
const db = openDb(config.dbPath);
const regions = new RegionRegistry(config.profile);
regions.load(config.regionDirs, REPO_ROOT);

const primaryVision = await createVisionProvider({
  provider: config.vision.provider,
  model: config.vision.model,
  effort: config.vision.effort,
  apiKeys: config.vision.apiKeys,
  mock: { honourHints: config.profile.id === 'sim', latencyMs: 400 },
});
const fb = config.vision.fallback;
const vision = fb
  ? new FallbackVisionProvider(
      primaryVision,
      await createVisionProvider({ provider: fb.provider, model: fb.model, effort: config.vision.effort, apiKeys: config.vision.apiKeys }),
    )
  : primaryVision;
console.log(`[api] vision: ${primaryVision.id}/${primaryVision.model}${vision instanceof FallbackVisionProvider ? `, backup ${vision.backup.id}/${vision.backup.model}` : ''}`);

if (config.profile.id === 'production' && !config.staffToken) {
  console.warn('[api] STAFF_TOKEN is not set: the staff dashboard is disabled.');
} else if (!config.staffToken) {
  console.warn('[api] STAFF_TOKEN is not set: the staff dashboard is open (allowed outside production only).');
}

const runner = new VerificationRunner({ config, db, regions, vision });
const resumed = runner.resumePending();
if (resumed) console.log(`[verify] resumed ${resumed} unfinished submission(s)`);
const purge = () => {
  const n = runner.purgeFrames();
  if (n) console.log(`[verify] purged ${n} stored frame(s)`);
};
purge();
setInterval(purge, FRAME_PURGE_INTERVAL_MS).unref();

const app = createApp({ config, db, regions, vision, runner });

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`[api] profile=${config.profile.id} vision=${vision.id}/${vision.model} listening on http://localhost:${info.port}`);
});
