# DuneKeeper: quick dev guide

How to run, view and test the app yourself. Keep this short and update it whenever a screen, route or setting changes.

## Run it

| Command | What it does |
|---|---|
| `npm run dev` | Dev mode with hot reload. Web on `:5173`, API on `:8787`. Desktop only (no HTTPS, so phone camera and sensors won't work). |
| `npm run serve` | Builds and serves the production bundle (web `:5173`, API `:8787`). Use this for phone tests. |
| `npm run tunnel` | Temporary public HTTPS link to `:5173` so a phone can open it. The link changes on every restart. |
| `npm run cf:dev` | The Cloudflare version locally (Worker + local D1) on `:8787`. Reads keys from `.env`. Use it to check a change before pushing. |
| Push to `main` | Deploys to Cloudflare (see [deploy-cloudflare.md](deploy-cloudflare.md)). |
| `npm test` · `npm run typecheck` · `npm run check:leaks` | Tests, types, private-word scan. Run all three before committing. |

After changing `.env`, restart `serve` (or `dev`).

## Modes and profiles

`APP_PROFILE` in `.env` (or in `wrangler.jsonc` on Cloudflare) sets the **server's** profile. On any profile but `production`, the app has three parts, shown by the badge next to the logo. Tap the badge to switch (`/mode`):

| Badge | Part | What it is |
|---|---|---|
| **Preview** (green) | Production preview | Production rules and no debug tools, so you see what campers get. **The app always opens here.** |
| **Dev** (orange) | Dev mode | The server's profile with every setting adjustable on the phone (`/dev`, more under `/dev/advanced`). Needs the `DEV_TOKEN` password. |
| **Staff** (blue) | Staff dashboard | Opens `/staff`. Needs `STAFF_TOKEN`. |

**The dev password.** Set `DEV_TOKEN` (12 or more characters) in `.env`, and as a secret on Cloudflare. The server checks it on every request: without it, everything a phone sends is judged as production preview. The phone remembers it, so going back to dev mode is one tap; closing the app returns it to preview. If no `DEV_TOKEN` is set, dev mode is off (except in `sim`, which needs no password).

A `production` server shows no badge for campers and ignores dev settings. Settings are kept on the phone; each scan stores the settings it was taken with and is judged by them, even when it is sent later.

**Dev settings.** Main screen: AI model (main and backup), ground accepted (desert only / any outdoor ground / any ground, indoors too), real or simulated location and camera, location checks on/off, refill and report from anywhere (on), refill limits (off), check-in wait. Advanced: the full AI instructions plus extra text, photos per scan, usable photos needed, turn speed, tilt, scan time, scans per day, agreement, blur people on/off, and a blur test on any photo.

**What testers add stays with testers.** Points added in dev mode, and status reports sent from it, show only in dev mode and on the staff dashboard, never in production preview. Dev mode lists every point wherever it is, and has its own refill, check-in and scan history. To show a tester's point to everyone, choose **Make official** in the dashboard.

Server profiles. The dashboard's settings (below) override the waits, limits, points and rewards shown here:

| | `sim` | `field` | `production` |
|---|---|---|---|
| Location and camera | Simulated: tap the map to move | Real phone GPS and camera | Real |
| Where it works | Demo area | Your service areas; before you have one (or if you allow it), a temporary "Field test area", 30 km in every direction | Your service areas only |
| AI model | Mock allowed | Mock allowed | Real model required |
| Check-in → scan wait | 0 min | 5 min | 60 min |
| Scans per day | 20 | 10 | 3 |
| Testers can add points (dev mode) | Yes | Yes | No |
| Rewards | Real in production preview, always tests in dev mode | Same | Real |
| Debug panel | Yes | Yes | No |

## Visitor screens (bottom tabs)

On a laptop or tablet these show inside a phone-shaped frame; on a phone they fill the screen.

| Route | Screen | What it does |
|---|---|---|
| `/` | Map | Refill points, bins, recycling and litter drop-off around you. Tap a point for details or to report its status. In dev mode, add a point anywhere: tap the map, drag the pin, or paste a position or map link. |
| `/refill` | Refill | See the nearest station and open it on the map (`/?point=<id>`). Log a bottle refill: scan the station QR inside the app (any phone), or type its number. You must be near the station, except in dev mode. |
| `/r/:token` | Refill landing | Where a station QR code opens. Logs the refill directly. |
| `/leave-clean` | Leave clean | Check in at your campsite, then do the guided 360° scan once the minimum stay is over (set in the dashboard; **Start scan** is locked until then). The result comes back as clean, needs cleanup, review or rejected, with reasons. |
| `/rewards` | Rewards | Bottles saved, clean campsites, badges and rewards to claim. |
| `/mode` · `/dev` · `/dev/advanced` | Mode picker; dev settings | Test servers only (see above). |

**Without signal.** The phone keeps the app itself, every service area with its stations and bins, your last results, and the map around you (`apps/web/src/lib/offline.ts`, `map/offlineMap.ts`). It works out which area you are in by itself, so the map, check-in, refills, status reports, added points and scans all work offline. Whatever you do waits on the phone (the `↑ 2` badge) and is sent when there is signal. Open the app once with signal first, and wait for "Saved on this phone. The app now works without signal." (shown once; later, see "Works without signal" in the debug panel). It saves the map here and around the three nearest service areas, and the face-blur files. Without a GPS position yet, the app shows the last known one and says so. On iPhone, do that in the installed app if you use it from the home screen: it keeps its own storage, separate from Safari.

**Face blur.** As soon as a scan ends, the phone blurs the people in it (head and shoulders when close, the whole person when far away), before the camper can send it. If anyone was found, the review screen says so and offers **Rescan** (recommended, since blurring can hide litter) or **Send blurred scan**. Unblurred photos are never queued. If the blur can't load on the review screen, the scan is queued and blurred just before upload; if it still can't load, the upload waits and retries, and never sends unblurred photos. The detector (`apps/web/public/mediapipe/models/`) and runtime (copied from `node_modules` at build time) are saved for offline use as soon as the app has been opened with signal.

**Debug panel** (sim and field, bottom left of the map): position, GPS accuracy, region, vision model, plus links to the staff dashboard and the photo test. In sim, tap the map to move the simulated phone.

## Staff dashboard: `/staff`

Sign in with `STAFF_TOKEN`: any text of 12 or more characters that you choose, set in `.env` locally and as a secret on Cloudflare (the two can differ). In sim/field with no token set, the dashboard is open to view; changing areas and settings needs a token, except in sim. Open a section directly with `/staff?tab=<name>`.

| Section (`?tab=`) | What it does |
|---|---|
| Overview (`overview`) | Headline numbers, a 14-day chart, litter hotspots, current status of each station and bin. |
| Reviews (`review`) | Unclear scans: view the photos, then approve, ask for cleanup or reject. |
| Stations (`points`) | Add, move, edit, switch off or delete refill stations, bins and drop-offs, anywhere. Choose which codes each station accepts. Add several at once. Print QR codes. Hide or delete points added in the app, or make them official. A station works for anyone standing in an area that covers it, whichever area was picked when it was added. |
| Rewards (`rewards`) | Redeem codes; switch real rewards on or off; choose the badges and rewards of an area. Each unlocks at a preset condition (such as 5 bottles) or your own numbers, either once per person (nothing is used up) or every time (the bottles or campsites are spent). |
| Areas (`areas`) | Where the app works: circles or outlines drawn on the map, each with its own refill and scan limits. Anywhere else the app says "You are outside any service area". Temporary test areas are listed here too. |
| Settings (`settings`) | For every phone: minimum stay, scans per day, real rewards, visitors' points, AI models and instructions, announcement, scan details, photo retention. Also the photo test (`?tab=lab`), which spends real API credit. |

The first four look at one area at a time, picked at the top.

**Temporary test areas.** When someone uses a test server outside every service area, the app makes a test area around them (30 km in every direction, named after its position). **Set up as a named area** turns one into a proper area. It can bring in the stations, refills, scans and codes recorded in every test area inside it; without that, people there start again at zero, because progress is counted per area. Once an area is switched on, production preview works only inside your areas, unless "Work anywhere, for testing" is on in Settings.

**Where it is stored.** In the database (`app_settings`, `areas`, `area_points`), so it survives restarts and deployments and never reaches GitHub. Each server instance reloads it every 10 seconds (`apps/api/src/admin/store.ts`). Order, strongest first: a phone's dev settings (test servers only), the dashboard, the server profile.

**Codes.** A station accepts any of its codes that are switched on: its QR code (a link ending in `/r/<code>`; the web address before it is ignored by the in-app scanner), its number, and any other code, such as one already printed on a dispenser.

## API (for debugging)

All under `/api`. Visitor calls identify the phone with an anonymous device id; staff calls need the staff token. On a test server every call also carries the `x-dev-settings` header, and in dev mode `x-dev-token`.

| Method and path | Purpose |
|---|---|
| `GET /health` · `GET /config` | Liveness; server profile, whether dev mode is allowed, vision model. |
| `GET /dev/options` | Dev mode: models it may pick (providers with a key), defaults, AI instructions per ground setting. 401 without the password, 404 in production. |
| `GET /regions/resolve?lat&lng` · `GET /regions/:id` | Which region you're in; its details. |
| `GET /regions/offline` | Every active area with its points, saved on the phone for use without signal. Private packs are left out. |
| `GET\|POST /regions/:id/pois` · `POST /regions/:id/reports` | Map points (list/add); litter or status reports. |
| `POST /regions/:id/refills` · `POST /regions/:id/checkins` | Log a refill; campsite check-in. |
| `POST /regions/:id/submissions` | Start a scan: its details without images. Hard rules run here. Replies with the photos already received. |
| `POST /regions/:id/submissions/:sid/frames/:n` | One photo of a scan; analysed straight away. |
| `GET /regions/:id/submissions/:sid` | Poll a scan's result. |
| `GET /regions/:id/me` · `POST /regions/:id/claims` | Your progress; claim a reward. |
| `/staff/...` | `auth-check`, `lab/providers`, `:id/stats`, `:id/review`, `submissions/:sid/decision`, `:id/redeem`, `:id/station-codes`, `community-pois/:pid/hidden` |
| `/staff/admin/...` | `state`, `settings`, `areas`, `areas/:id`, `areas/:id/points`, `areas/:id/points/import`, `areas/:id/points/:pid`, `areas/:id/visitor-points/:pid` (delete), `areas/:id/visitor-points/:pid/adopt` |

## AI model settings (`.env`)

| Variable | Meaning |
|---|---|
| `VLM_PROVIDER` | Main model's provider: `mock`, `gemini`, `anthropic` or `openai`. |
| `VLM_MODEL_GEMINI` / `VLM_MODEL_ANTHROPIC` / `VLM_MODEL_OPENAI` | Model per provider. Gemini and OpenAI need one; Anthropic defaults to `claude-opus-5-5`. |
| `VLM_FALLBACK_PROVIDER` | Optional backup, tried for a photo when the main provider fails. |
| `*_API_KEY` | Keys. Never commit them. |

## Accuracy test

`npm run eval -- --dir eval-data/<set> --provider gemini --model gemini-3.5-flash-lite [--scene outdoor] [--rpm 12]`. Sub-folders name the expected result (`clean`, `light_litter`, `heavy_litter`, ...). `--scene` uses dev mode's ground settings; `--rpm` keeps a free tier under its per-minute quota. Reports go to `data/eval/`. Test photos stay in the gitignored `eval-data/`.

## Testing checklist

1. `APP_PROFILE=field` and a real model set; restart `serve` and open the tunnel link on the phone. Pick Dev mode.
2. Map shows; add a refill point outdoors (wait for the GPS warning to clear).
3. Refill: type the 3-digit code from Staff → Stations.
4. Leave clean: check in, wait 5 min, scan. Try one clean spot and one with litter you placed.
5. Staff → Overview, Reviews. Rewards → badge.
6. Airplane mode: log a refill, reconnect, check it syncs. Switch to Arabic.
