import react from '@vitejs/plugin-react';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import brand from '../../packages/shared/src/brand.json' with { type: 'json' };

const API_TARGET = process.env.API_URL ?? 'http://localhost:8787';

// Temporary tunnel hosts, plus your own domain(s) from PUBLIC_HOSTS in the repo-root .env
// (comma-separated, e.g. app.example.com), so the domain itself never has to be committed.
const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TUNNEL_HOSTS = ['.trycloudflare.com', '.lhr.life', '.localhost.run', '.pinggy.link', '.pinggy-free.link', '.pinggy.net'];
const publicHosts = (loadEnv('production', REPO_ROOT, '').PUBLIC_HOSTS ?? '')
  .split(',')
  .map((h) => h.trim())
  .filter(Boolean);
const ALLOWED_HOSTS = [...TUNNEL_HOSTS, ...publicHosts];

/**
 * The MediaPipe runtime used for on-device face blurring (src/privacy/blur.ts) is served from
 * /mediapipe/wasm. It is copied from the installed package on every dev start and build, so the
 * 15 MB binary never has to be committed. This runs while the config loads: the dev server lists
 * the public files before any build hook, and would not serve ones that appear later.
 */
function copyMediapipeRuntime() {
  const from = fileURLToPath(new URL('../../node_modules/@mediapipe/tasks-vision/wasm/', import.meta.url));
  const to = fileURLToPath(new URL('./public/mediapipe/wasm/', import.meta.url));
  mkdirSync(to, { recursive: true });
  for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
    if (existsSync(from + f)) copyFileSync(from + f, to + f);
  }
}

copyMediapipeRuntime();

/**
 * The dev server has no offline copy (devOptions below), but a browser that once opened a production
 * build on the same address (npm run serve) keeps the old app's service worker, which goes on
 * serving that old copy. The browser checks /sw.js for updates; in dev it gets this one instead,
 * which removes the saved copy of the app, unregisters itself and reloads the page from the dev server.
 * Saved map tiles, the face-blur files and the app's own data on the phone are kept.
 */
const DEV_CLEAR_SERVICE_WORKER = `
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('workbox-precache')) await caches.delete(name);
    await self.registration.unregister();
    for (const client of await self.clients.matchAll({ type: 'window' })) client.navigate(client.url);
  })());
});
`;

const devClearOfflineCopy: Plugin = {
  name: 'dev-clear-offline-copy',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/sw.js', (_req, res) => {
      res.setHeader('Content-Type', 'text/javascript');
      res.setHeader('Cache-Control', 'no-store');
      res.end(DEV_CLEAR_SERVICE_WORKER);
    });
  },
};

export default defineConfig({
  plugins: [
    react(),
    devClearOfflineCopy,
    {
      // Keep the brand in one place (brand.json) rather than hard-coding it in index.html.
      name: 'brand-html',
      transformIndexHtml: (html) => html.replaceAll('%BRAND_NAME%', brand.name).replaceAll('%BRAND_THEME%', brand.themeColor),
    },
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon-64.png', 'apple-touch-icon.png'],
      manifest: {
        name: brand.name,
        short_name: brand.shortName,
        description: brand.tagline.en,
        theme_color: brand.themeColor,
        background_color: brand.backgroundColor,
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // .mjs so the map's worker file is cached for offline use too.
        globPatterns: ['**/*.{js,mjs,css,html,svg,webmanifest}', 'logo-*.png', 'favicon-64.png'],
        // The face-blur runtime is large: cached on first use (below) instead of on install.
        globIgnores: ['mediapipe/**'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        // Server data (areas, points, settings) is kept by the app itself: see src/lib/offline.ts.
        runtimeCaching: [
          {
            // Face-blur runtime and model: fetched once (when the scan page opens), then served offline.
            urlPattern: ({ url }) => url.pathname.startsWith('/mediapipe/'),
            handler: 'CacheFirst',
            // The files are saved by fetch() but later loaded by a script tag, whose headers differ: ignore Vary or the saved copy is not found.
            options: { cacheName: 'mediapipe', expiration: { maxEntries: 10 }, cacheableResponse: { statuses: [200] }, matchOptions: { ignoreVary: true } },
          },
          {
            // Basemap style and tile index: the index names the current tile version, so prefer a fresh one.
            urlPattern: ({ url }) => url.hostname === 'tiles.openfreemap.org' && (url.pathname.startsWith('/styles/') || /^\/[^/]+$/.test(url.pathname)),
            handler: 'NetworkFirst',
            options: { cacheName: 'basemap-index', networkTimeoutSeconds: 4, expiration: { maxEntries: 20, maxAgeSeconds: 30 * 86400 }, cacheableResponse: { statuses: [200] } },
          },
          {
            // Basemap tiles, fonts and sprites. Seen ones stay; map/offlineMap.ts also saves the area around the phone.
            urlPattern: ({ url }) => url.hostname === 'tiles.openfreemap.org',
            handler: 'CacheFirst',
            options: { cacheName: 'basemap', expiration: { maxEntries: 3000, maxAgeSeconds: 30 * 86400 }, cacheableResponse: { statuses: [0, 200] } },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    port: 5173,
    host: true,
    // Lets a temporary HTTPS tunnel reach the dev server for testing on another device.
    allowedHosts: ALLOWED_HOSTS,
    proxy: { '/api': API_TARGET },
  },
  preview: {
    allowedHosts: ALLOWED_HOSTS,
    proxy: { '/api': API_TARGET },
  },
});
