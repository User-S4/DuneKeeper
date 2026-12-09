import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { BRAND } from '@app/shared';
import type { AppDeps, AppEnv } from './context';
import { activityRoutes } from './routes/activity';
import { regionRoutes } from './routes/regions';
import { staffRoutes } from './routes/staff';
import { submissionRoutes } from './routes/submissions';

export function createApp(deps: AppDeps) {
  const { config, vision } = deps;
  const app = new Hono<AppEnv>();

  app.use(
    '/api/*',
    cors({
      origin: config.corsOrigins === '*' ? '*' : config.corsOrigins,
      allowHeaders: ['content-type', 'x-device-id', 'authorization'],
    }),
  );

  app.get('/api/health', (c) => c.json({ ok: true }));

  /** Public runtime config the client needs to pick its sensors and UI. */
  app.get('/api/config', (c) =>
    c.json({
      brand: BRAND,
      profile: config.profile,
      vision: { provider: vision.id, model: vision.model },
    }),
  );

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
