import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { BRAND, DEV_SETTINGS_HEADER, DEV_TOKEN_HEADER, devAllowed, publicSettings, type DevOptions } from '@app/shared';
import { frameInstructions } from '@app/vlm';
import { devLock, guestModel, requestSettings, type AppDeps, type AppEnv } from './context';
import { adminRoutes } from './routes/admin';
import { activityRoutes } from './routes/activity';
import { camelRoutes } from './routes/camels';
import { regionRoutes } from './routes/regions';
import { staffRoutes } from './routes/staff';
import { submissionRoutes } from './routes/submissions';

export function createApp(deps: AppDeps) {
  const { config, regions, vision, pool, admin } = deps;
  const app = new Hono<AppEnv>();

  app.use(
    '/api/*',
    cors({
      origin: config.corsOrigins === '*' ? '*' : config.corsOrigins,
      allowHeaders: ['content-type', 'x-device-id', 'authorization', DEV_SETTINGS_HEADER, DEV_TOKEN_HEADER],
    }),
  );

  app.use('/api/*', requestSettings(config, admin));

  app.get('/api/health', (c) => c.json({ ok: true }));

  /**
   * Public runtime config the client needs to pick its sensors and UI. `profile` is the server's,
   * with the dashboard's settings already applied; the app applies its own dev-mode settings on top
   * when `devAllowed` (preview needs `settings` for that).
   */
  app.get('/api/config', (c) =>
    c.json({
      brand: BRAND,
      profile: admin.profile,
      settings: publicSettings(admin.settings),
      devAllowed: devAllowed(config.profile),
      devLock: devLock(config),
      // Lets a phone without signal decide for itself whether it is in a test area.
      testAreas: regions.testAreasOn(),
      vision: pool?.current(admin.settings).primary ?? { provider: vision.id, model: vision.model },
    }),
  );

  /** Dev mode: the models it may pick and the AI instructions per scene. Also how the app checks the password. Not offered in production. */
  app.get('/api/dev/options', (c) => {
    if (!devAllowed(config.profile) || !pool) return c.json({ error: 'not_available' }, 404);
    if (!c.get('devUnlocked')) return c.json({ error: 'dev_locked' }, 401);
    const options: DevOptions = {
      providers: pool.options(),
      defaults: c.get('guest') ? { primary: guestModel(config), backup: null } : pool.current(admin.settings),
      instructions: { desert: frameInstructions('desert'), outdoor: frameInstructions('outdoor'), any: frameInstructions('any') },
      ...(c.get('guest') ? { viewOnly: true } : {}),
    };
    return c.json(options);
  });

  app.route('/api/regions', regionRoutes(deps));
  app.route('/api/regions', activityRoutes(deps));
  app.route('/api/regions', submissionRoutes(deps));
  app.route('/api/regions', camelRoutes(deps));
  const staff = staffRoutes(deps);
  staff.route('/admin', adminRoutes(deps)); // behind the staff sign-in, like everything on `staff`
  app.route('/api/staff', staff);

  app.notFound((c) => c.json({ error: 'not_found' }, 404));
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: 'internal_error' }, 500);
  });

  return app;
}
