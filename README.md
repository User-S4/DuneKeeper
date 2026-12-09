# DuneKeeper

An offline-first web app (PWA) for desert campers:

- **Refill instead of buy:** a map of water refill points, bins, recycling bins and litter drop-off points, with live status reports from other campers.
- **Leave it clean:** a live camera pan of the campsite before leaving, checked by a vision model through a rule-based verification pipeline.
- **Get rewarded:** badges, prize-draw entries or partner vouchers for refills and verified clean campsites.

## Repository layout

```
apps/web         React + Vite PWA
apps/api         Node API (Hono + SQLite)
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
| `field`      | Real device           | Any pack by GPS, ad-hoc area elsewhere | Mock allowed  | Testers can add points on the spot. Rewards are test-only. |
| `production` | Real device           | Live packs only, by GPS             | Real provider | No debug tools, stricter verification.                   |

## Region packs

A region pack is a folder with a `region.json` (see `packages/shared/src/region.ts` for the schema): a boundary polygon, points of interest, local rules and the rewards catalogue. The API picks the pack whose boundary contains the device's position.

- `regions/` holds only synthetic demo packs.
- Packs with real deployment data go in `regions.private/<id>/region.json`. That folder is gitignored, and the API refuses to load a pack marked `"private": true` from any other folder.

## Vision providers

Set `VLM_PROVIDER` to `mock`, `anthropic`, `openai` or `gemini`, plus the matching API key. `VLM_MODEL` is required for `openai` and `gemini`. The mock provider is deterministic, and in the `sim` profile it plays back scenario hints (clean, light litter, heavy litter, not a campsite, unusable).

## How campsite verification works

1. **Arrival check-in:** the camper checks in where they set up camp.
2. **Departure scan:** a live 360° camera pan. The app takes one downsized JPEG for each 60° compass sector, stamped with time, heading and GPS. There is no gallery or file upload anywhere. Without a compass, it captures on a timer and the case goes to staff review.
3. **Offline queue:** scans, refills, check-ins and status reports are stored on the device and sent in order once there is signal.
4. **Rules first:** deterministic checks run before any model call:
   - enough frames, timestamps consistent, sync delay within limit
   - check-in present, minimum stay since check-in
   - frames inside the region and near the check-in point
   - compass sweep wide enough
   - frame size sane, no duplicate or re-used frames, daily limit not exceeded

   A failed hard rule rejects the scan without calling the model.
5. **Vision model:** each frame gets a structured answer: is it a campsite, image quality, and litter by category. The answer is validated against a schema.
6. **Aggregation:** litter is estimated as the highest count per category in any single frame (frames overlap, so counts are not summed). The result is one of:
   - **Verified** (safe for camels)
   - **Needs cleanup** (almost / not safe)
   - **Needs review:** frames are ambiguous or a soft rule failed
   - **Rejected**
7. **Privacy:** frames are deleted once a decision is made. Frames for review cases are kept until staff decide or the profile's retention window runs out.

## Staff dashboard

Open `/staff`. In production set `STAFF_TOKEN` (12+ characters); without it the dashboard is disabled. In `sim`/`field` it is open when no token is set. It shows:

- totals, daily charts and a litter hotspot heatmap
- the review queue, with frames and model output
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
