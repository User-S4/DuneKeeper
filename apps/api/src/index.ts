// Local (Node) entry point: `npm run dev` / `npm run serve`. The Cloudflare entry point is worker.ts.
import { REPO_ROOT, fromRoot } from './node-env';
import { serve } from '@hono/node-server';
import { AdminStore } from './admin/store';
import { createApp } from './app';
import { loadConfig } from './config';
import { openDb } from './db/node';
import { loadRegionDirs } from './regions/load-dirs';
import { RegionRegistry } from './regions/registry';
import { sweep } from './verification/pipeline';
import { VisionPool, buildVision, describeVision } from './vision-setup';

/** Same cadence as the Worker's cron trigger. */
const SWEEP_INTERVAL_MS = 60_000;

const config = loadConfig(process.env);
const db = openDb(fromRoot(config.dbPath));
const regions = new RegionRegistry(config.profile);
loadRegionDirs(regions, config.regionDirs.map(fromRoot), REPO_ROOT);
const vision = await buildVision(config);

if (config.profile.id === 'production' && !config.staffToken) {
  console.warn('[api] STAFF_TOKEN is not set: the staff dashboard is disabled.');
} else if (!config.staffToken) {
  console.warn('[api] STAFF_TOKEN is not set: anyone can view the staff dashboard (allowed outside production only); managing areas and settings needs a token.');
}

if (config.profile.id === 'field' && !config.devToken) console.warn('[api] DEV_TOKEN is not set: dev mode is switched off, the app runs as production preview only.');

const pool = new VisionPool(config, vision);
const admin = new AdminStore(db, regions, config.profile);
const deps = { config, db, regions, vision, admin, pool, visionFor: (s: Parameters<VisionPool['forSettings']>[0]) => pool.forSettings(s, admin.settings) };
const runSweep = () =>
  sweep(deps)
    .then((r) => {
      if (r.retried || r.finalized || r.abandoned || r.purged) console.log(`[verify] sweep: ${JSON.stringify(r)}`);
    })
    .catch((err) => console.error('[verify] sweep failed', err));
void runSweep();
setInterval(runSweep, SWEEP_INTERVAL_MS).unref();

const app = createApp({
  ...deps,
  defer: (_c, task) => {
    task.catch((err) => console.error('[verify] background task failed', err));
  },
});

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`[api] profile=${config.profile.id} vision=${describeVision(vision)} listening on http://localhost:${info.port}`);
});
