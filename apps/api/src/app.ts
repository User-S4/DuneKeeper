import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { BRAND, DEV_SETTINGS_HEADER, devAllowed, type DevOptions } from '@app/shared';
import { frameInstructions } from '@app/vlm';
import { devSettings, type AppDeps, type AppEnv } from './context';
import { activityRoutes } from './routes/activity';
import { regionRoutes } from './routes/regions';
import { staffRoutes } from './routes/staff';
import { submissionRoutes } from './routes/submissions';

export function createApp(deps: AppDeps) {
  const { config, vision, pool } = deps;
  const app = new Hono<AppEnv>();

  app.use(
    '/api/*',
    cors({
      origin: config.corsOrigins === '*' ? '*' : config.corsOrigins,
      allowHeaders: ['content-type', 'x-device-id', 'authorization', DEV_SETTINGS_HEADER],
    }),
  );

  app.use('/api/*', devSettings(config.profile));

  app.get('/api/health', (c) => c.json({ ok: true }));

  /**
   * Public runtime config the client needs to pick its sensors and UI. `profile` is the server's;
   * the app applies its own dev-mode settings on top when `devAllowed`.
   */
  app.get('/api/config', (c) =>
    c.json({
      brand: BRAND,
      profile: config.profile,
      devAllowed: devAllowed(config.profile),
      vision: { provider: vision.id, model: vision.model },
    }),
  );

  /** Dev mode: the models it may pick and the AI instructions per scene. Not offered in production. */
  app.get('/api/dev/options', (c) => {
    if (!devAllowed(config.profile) || !pool) return c.json({ error: 'not_available' }, 404);
    const options: DevOptions = {
      providers: pool.options(),
      defaults: pool.defaults(),
      instructions: { desert: frameInstructions('desert'), outdoor: frameInstructions('outdoor'), any: frameInstructions('any') },
    };
    return c.json(options);
  });

  app.route('/api/regions', regionRoutes(deps));
  app.route('/api/regions', activityRoutes(deps));
  app.route('/api/regions', submissionRoutes(deps));
  app.route('/api/staff', staffRoutes(deps));

  app.notFound((c) => c.json({ error: 'not_found' }, 404));
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: 'internal_error' }, 500);
  });

  return app;
}
