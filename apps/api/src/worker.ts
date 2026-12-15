// Cloudflare Worker entry point. The local (Node) entry point is index.ts; both share createApp.
//
// The web app's files are served by Workers static assets (see wrangler.jsonc); only /api/* reaches
// this code. A cron trigger calls `scheduled` every minute to retry failed photo checks and clean up.
import { drizzle } from 'drizzle-orm/d1';
import demoDunes from '../../../regions/demo-dunes/region.json';
import { AdminStore } from './admin/store';
import { createApp } from './app';
import { loadConfig } from './config';
import type { Db } from './db';
import * as schema from './db/schema';
import { RegionRegistry } from './regions/registry';
import { sweep, type PipelineDeps } from './verification/pipeline';
import { VisionPool, buildVision, describeVision } from './vision-setup';

/** Minimal shapes of the Workers runtime types used here (avoids pulling in the full type package). */
interface WorkerCtx {
  waitUntil(task: Promise<unknown>): void;
  passThroughOnException(): void;
}
type Env = Record<string, unknown> & { DB: unknown };

/**
 * Region packs bundled into the Worker. Only tracked (public) packs: private packs are gitignored,
 * so they never reach the GitHub build. Real service areas are made in the dashboard and stored in D1.
 */
const BUNDLED_PACKS: Array<{ pack: unknown; where: string }> = [{ pack: demoDunes, where: 'regions/demo-dunes/region.json' }];

let ready: Promise<{ app: ReturnType<typeof createApp>; deps: PipelineDeps }> | null = null;

/** Built once per Worker instance; env (bindings, vars, secrets) is fixed for an instance's lifetime. */
function setup(env: Env) {
  ready ??= (async () => {
    const strings = Object.fromEntries(Object.entries(env).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
    const config = loadConfig(strings);
    const db = drizzle(env.DB as never, { schema }) as unknown as Db;
    const regions = new RegionRegistry(config.profile);
    for (const { pack, where } of BUNDLED_PACKS) regions.addPack(pack, where, false);
    regions.logLoaded();
    const vision = await buildVision(config);
    console.log(`[api] profile=${config.profile.id} vision=${describeVision(vision)}`);
    const pool = new VisionPool(config, vision);
    const admin = new AdminStore(db, regions, config.profile);
    const deps = { config, db, regions, vision, admin, visionFor: (s: Parameters<VisionPool['forSettings']>[0]) => pool.forSettings(s, admin.settings) };
    const app = createApp({ ...deps, pool, defer: (c, task) => c.executionCtx.waitUntil(task) });
    return { app, deps };
  })();
  ready.catch(() => {
    ready = null; // let the next request retry a failed start-up (e.g. a missing secret just added)
  });
  return ready;
}

export default {
  async fetch(request: Request, env: Env, ctx: WorkerCtx): Promise<Response> {
    try {
      const { app } = await setup(env);
      return await app.fetch(request, env, ctx as never);
    } catch (err) {
      console.error('[api] start-up failed', err);
      return Response.json({ error: 'server_misconfigured', message: err instanceof Error ? err.message : String(err) }, { status: 500 });
    }
  },

  async scheduled(_controller: unknown, env: Env, ctx: WorkerCtx): Promise<void> {
    const { deps } = await setup(env);
    ctx.waitUntil(
      sweep(deps).then((r) => {
        if (r.retried || r.finalized || r.abandoned || r.purged) console.log(`[verify] sweep: ${JSON.stringify(r)}`);
      }),
    );
  },
};
