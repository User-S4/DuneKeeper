# DuneKeeper: technical guide

Setup, architecture, configuration and testing for DuneKeeper. For what the app does and the problem it solves, see [README.md](README.md). To run, view and test the app yourself (screens, routes, profiles), see [docs/dev-guide.md](docs/dev-guide.md). To deploy on Cloudflare, see [docs/deploy-cloudflare.md](docs/deploy-cloudflare.md).

DuneKeeper is an offline-first progressive web app (PWA) with a Hono API. Deployed, it runs as one Cloudflare Worker with a D1 database; locally, the same API runs on Node with SQLite:

- **Refill instead of buy:** map of refill points and bins (MapLibre), refills logged by scanning station QR codes, with a geofence, a cooldown and a daily cap.
- **Leave it clean:** a guided 360° camera scan, checked by a rule-based verification pipeline and then a vision model.
- **Get rewarded:** badges, prize-draw entries and partner vouchers from a per-region rewards catalogue.

## Repository layout

```
apps/web         React + Vite PWA
apps/api         API (Hono): worker.ts for Cloudflare (D1), index.ts for local Node (SQLite)
apps/api/migrations  D1 schema, kept in step with src/db/schema.ts by a test
packages/shared  Types, schemas, profiles, geo helpers
packages/vlm     Vision providers: mock, anthropic, openai, gemini
regions/         Public region packs (synthetic demo data only)
regions.private/ Real deployment packs (gitignored, never committed)
scripts/         Tooling
```

## Getting started

Requires Node 22.12 or newer.

```bash
npm install
cp .env.example .env
npm run dev
```

The web app runs at http://localhost:5173 and proxies `/api` to the API on port 8787.

## Profiles

Set `APP_PROFILE` in `.env`.

| Profile      | Location / camera     | Regions                             | Vision        | Notes                                                    |
| ------------ | --------------------- | ----------------------------------- | ------------- | -------------------------------------------------------- |
| `sim`        | Simulated             | Demo packs, always falls back to demo | Mock allowed  | Tap the map to move the simulated device. Debug panel on. |
| `field`      | Real device           | Any pack by GPS, ad-hoc area elsewhere | Mock allowed  | Testers can add points anywhere in dev mode; only testers and staff see them. Rewards earned in dev mode are test-only. The app opens as production preview; dev mode needs `DEV_TOKEN`. |
| `production` | Real device           | Live packs only, by GPS             | Real provider | No debug tools, stricter verification.                   |

## Region packs

A region pack is a folder with a `region.json` (see `packages/shared/src/region.ts` for the schema): a boundary polygon, points of interest, local rules and the rewards catalogue. The API picks the pack whose boundary contains the device's position.

- `regions/` holds only synthetic demo packs.
- Packs with real deployment data go in `regions.private/<id>/region.json`. That folder is gitignored, and the API refuses to load a pack marked `"private": true` from any other folder.

## Vision providers

Set `VLM_PROVIDER` to `mock`, `anthropic`, `openai` or `gemini`, plus the matching API key. `VLM_MODEL` is required for `openai` and `gemini`. The mock provider is deterministic, and in the `sim` profile it plays back scenario hints (clean, light litter, heavy litter, not a campsite, unusable).

## How campsite verification works

1. **Arrival check-in:** the camper checks in where they set up camp.
2. **Departure scan:** one guided 360° turn with the phone upright and tilted down, so each photo shows the ground and the horizon. An arrow, a speed gauge and a tilt guide keep every scan the same shape; turning too fast, tilting too far or stopping asks the camper to start again. The app keeps the sharpest frame at every 30° (12 downsized JPEGs, up to 1600 px), stamped with time, turn angle, tilt, heading and GPS. Camper scans never accept gallery photos or files. Phones without a gyroscope are guided by the compass; with neither, the app captures on a timer and the case goes to staff review. Details: [docs/guided-scan.md](docs/guided-scan.md).
3. **Offline queue:** scans, refills, check-ins and status reports are stored on the device and sent in order once there is signal. A scan is sent as its details first, then one photo per request, so a weak signal only ever resends one photo and an interrupted upload resumes where it stopped.
4. **Rules first:** deterministic checks run before any model call:
   - enough frames, timestamps consistent, sync delay within limit
   - check-in present, minimum stay since check-in
   - frames inside the region and near the check-in point
   - compass sweep wide enough
   - frame size sane, no duplicate or re-used frames, daily limit not exceeded

   The hard rules run on the scan's details before any photo is uploaded; a failure rejects the scan without uploading photos or calling the model. Rules that need the image bytes (size, duplicates, re-use) run once the photos are in.
5. **Vision model:** each photo is analysed as soon as it arrives: is it a campsite, image quality, and litter by category. The answer is validated against a schema. If the main provider fails, the backup provider (`VLM_FALLBACK_PROVIDER`) gets that photo; if both are down, a once-a-minute sweep retries it, and after 3 tries the scan goes to staff review.
6. **Aggregation:** once the last photo is analysed, litter is estimated as the highest count per category in any single frame (frames overlap, so counts are not summed). The result is one of:
   - **Verified** (safe for camels)
   - **Needs cleanup** (almost / not safe)
   - **Needs review:** frames are ambiguous or a soft rule failed
   - **Rejected**
7. **Privacy:** frames are deleted once a decision is made. Frames for review cases are kept until staff decide or the profile's retention window runs out.

## Testing with real data

The `sim` profile never shows a real photo to a real model. To test on real data, connect a vision provider (above) and use one of:

- **Photo test** (staff dashboard → Photo test): drop in photos or a short video and see the verdict, photo by photo.
- **Batch evaluation** (`npm run eval`): score a model on a folder of labelled photos and get a report of its mistakes.
- **Field test** (`npm run serve` + `npm run tunnel`): the full flow on a phone at a real site, over an HTTPS link.

Details are in [docs/testing-with-real-data.md](docs/testing-with-real-data.md).

## Staff dashboard

Open `/staff`. In production set `STAFF_TOKEN` (12+ characters); without it the dashboard is disabled. In `sim`/`field` it is open when no token is set. It shows:

- totals, daily charts and a litter hotspot heatmap
- the review queue, with frames and model output
- the photo test, for running real photos through the vision model
- reward code redemption for partners
- printable station QR codes
- moderation of tester-added points

Station QR codes encode `/r/<token>`, so any phone camera opens the app straight to logging the refill.

## Checks

```bash
npm run typecheck
npm test
npm run check:leaks
```

`check:leaks` scans project files for terms listed in a local, gitignored `.leakwords.local` file (one term per line).
