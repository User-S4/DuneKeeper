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

## Profiles: which one am I on?

Set by `APP_PROFILE` in `.env`. The badge next to the logo shows it ("Simulation", "Field test"); production shows no badge. `GET /api/config` returns the active profile and vision model.

| | `sim` | `field` | `production` |
|---|---|---|---|
| Location and camera | Simulated: tap the map to move | Real phone GPS and camera | Real |
| Region | Demo pack only | Demo, live, or an ad-hoc "Field test area" (30 km around you) | Live packs only |
| AI model | Mock allowed | Mock allowed | Real model required |
| Check-in → scan wait | 0 min | 5 min | 60 min |
| Scans per day | 20 | 10 | 3 |
| Add your own points | Yes | Yes | No |
| Rewards | Test only | Test only ("Field Tester" badge) | Real |
| Debug panel | Yes | Yes | No |

## Visitor screens (bottom tabs)

On a laptop or tablet these show inside a phone-shaped frame; on a phone they fill the screen.

| Route | Screen | What it does |
|---|---|---|
| `/` | Map | Refill points, bins, recycling and litter drop-off around you. Tap a point for details. Add a point (sim/field). Report litter. |
| `/refill` | Refill | Log a bottle refill: scan the station QR, or type its 3-digit code. You must be near the station. |
| `/r/:token` | Refill landing | Where a station QR code opens. Logs the refill directly. |
| `/leave-clean` | Leave clean | Check in at your campsite, then later do the guided 360° scan. The result comes back as clean, needs cleanup, review or rejected, with reasons. |
| `/rewards` | Rewards | Bottles saved, clean campsites, badges and rewards to claim. |

**Debug panel** (sim and field, bottom left of the map): position, GPS accuracy, region, vision model, plus links to the staff dashboard and the photo test. In sim, tap the map to move the simulated phone.

## Staff dashboard: `/staff`

Sign in with `STAFF_TOKEN` from `.env`. In sim/field with no token set, the dashboard is open. Full width on large screens. Open a tab directly with `/staff?tab=<name>`.

| Tab (`?tab=`) | What it does |
|---|---|
| Overview (`overview`) | Headline numbers, a 14-day chart, litter hotspot heatmap, per-station refill counts. |
| Review queue (`review`) | Borderline scans: view the frames, then approve or mark as needing cleanup. |
| Photo test (`lab`) | Upload photos and see what each AI model finds. Spends real API credit. |
| Redeem code (`redeem`) | Redeem a visitor's reward code. |
| Station QR codes (`codes`) | Printable QR code and 3-digit code for each refill station. |
| Added points (`points`) | Points visitors added. Hide bad ones. |

## API (for debugging)

All under `/api`. Visitor calls identify the phone with an anonymous device id; staff calls need the staff token.

| Method and path | Purpose |
|---|---|
| `GET /health` · `GET /config` | Liveness; active profile and vision model. |
| `GET /regions/resolve?lat&lng` · `GET /regions/:id` | Which region you're in; its details. |
| `GET\|POST /regions/:id/pois` · `POST /regions/:id/reports` | Map points (list/add); litter or status reports. |
| `POST /regions/:id/refills` · `POST /regions/:id/checkins` | Log a refill; campsite check-in. |
| `POST /regions/:id/submissions` | Start a scan: its details without images. Hard rules run here. Replies with the photos already received. |
| `POST /regions/:id/submissions/:sid/frames/:n` | One photo of a scan; analysed straight away. |
| `GET /regions/:id/submissions/:sid` | Poll a scan's result. |
| `GET /regions/:id/me` · `POST /regions/:id/claims` | Your progress; claim a reward. |
| `/staff/...` | `auth-check`, `lab/providers`, `:id/stats`, `:id/review`, `submissions/:sid/decision`, `:id/redeem`, `:id/station-codes`, `:id/community-pois`, `community-pois/:pid/hidden` |

## AI model settings (`.env`)

| Variable | Meaning |
|---|---|
| `VLM_PROVIDER` | Main model's provider: `mock`, `gemini`, `anthropic` or `openai`. |
| `VLM_MODEL_GEMINI` / `VLM_MODEL_ANTHROPIC` / `VLM_MODEL_OPENAI` | Model per provider. Gemini and OpenAI need one; Anthropic defaults to `claude-opus-5-5`. |
| `VLM_FALLBACK_PROVIDER` | Optional backup, tried for a photo when the main provider fails. |
| `*_API_KEY` | Keys. Never commit them. |

## Testing checklist

1. `APP_PROFILE=field` and a real model set; restart `serve` and open the tunnel link on the phone.
2. Map shows; add a refill point outdoors (wait for the GPS warning to clear).
3. Refill: type the 3-digit code from Staff → Station QR codes.
4. Leave clean: check in, wait 5 min, scan. Try one clean spot and one with litter you placed.
5. Staff → Overview, Review queue, heatmap. Rewards → badge.
6. Airplane mode: log a refill, reconnect, check it syncs. Switch to Arabic.
