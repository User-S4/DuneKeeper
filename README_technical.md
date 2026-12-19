# DuneKeeper: technical guide

How DuneKeeper is built, configured, tested and deployed. For what the app does and why, see [README.md](README.md).

## Overview

DuneKeeper is an offline-first progressive web app (PWA) with a small API. Deployed, both run as one Cloudflare Worker with a D1 database. Locally, the same API code runs on Node with SQLite.

| Part | Built with |
|---|---|
| Web app | React, Vite, a Workbox service worker, MapLibre with OpenFreeMap maps (light and dark styles), i18next (Arabic and English) |
| On the phone | MediaPipe person detection for blurring, jsQR for scanning codes, the browser's camera, GPS and motion sensors |
| API | Hono, Zod, Drizzle |
| AI vision | Google Gemini, Anthropic Claude or OpenAI, with an optional second provider as backup |

## Repository layout

```
apps/web             Web app (PWA), including the staff dashboard
apps/api             API: worker.ts for Cloudflare (D1), index.ts for local Node (SQLite)
apps/api/migrations  D1 schema, kept in step with src/db/schema.ts by a test
packages/shared      Types, schemas, server profiles, dev settings, scan engine, geo helpers
packages/vlm         AI instructions and providers: mock, anthropic, openai, gemini
regions/             Built-in areas: synthetic demo data only (an example area in Al Dhafra)
regions.private/     Area files with real data, for local use (gitignored)
scripts/             Phone tunnel and the private-word check
```

## Getting started

Requires Node 22.12 or newer.

```bash
npm install
cp .env.example .env
npm run dev
```

Open http://localhost:5173. The web app passes `/api` calls to the API on port 8787. The default `sim` profile needs no keys: location and camera are simulated, and the mock AI plays back a chosen scene.

To try it on a phone, set `APP_PROFILE=field`, an AI provider with its key, `STAFF_TOKEN` and `DEV_TOKEN` in `.env`. Then run `npm run dev`, and `npm run tunnel` in a second terminal: it prints an HTTPS link and a QR code, because phones allow the camera and GPS only on HTTPS pages. Add a service area in `/staff` first, or use dev mode.

## Profiles and modes

`APP_PROFILE` sets what kind of server it is:

| Profile | For | Location and camera | Where it works | AI |
|---|---|---|---|---|
| `sim` | Developing on a computer | Simulated | Demo area | Mock allowed |
| `field` | Testing on phones | Real | Service areas; dev mode works everywhere | Mock allowed |
| `production` | Campers | Real | Service areas only | Real model required |

On `sim` and `field`, the app opens in **Production - User** (production preview), which follows the same rules campers get (on `sim`, the location stays simulated). **Developer** (dev mode) adds adjustable settings and test tools. **Production - Admin/Staff** opens the staff dashboard. On `field` it needs the `DEV_TOKEN` password, which the server checks on every request. The app asks for it again after 6 hours, and the same goes for the staff password (`STAFF_TOKEN`). A `production` server has neither.

A third, optional password (`GUEST_TOKEN`) lets guests look around a test server without changing it. It opens both the dashboard and dev mode. In the dashboard everything is view only, and the photo test is hidden. Dev mode affects only their own phone and starts with everything simulated. There, guests can change everything except what could cost money or go over Gemini's free plan: the main model is Gemini (the mock model can be picked, Claude can't), there is no backup model, and photos per scan and scans per day are locked. The app sends a guest's photos 7 seconds apart (at most 9 a minute, for a free plan of 10 to 15). The server takes one guest scan at a time (a second one waits on the phone and is sent by itself) and 40 in 24 hours for all guests together; scans with the mock model don't count. The free plan's exact limits are shown in Google AI Studio; change these numbers in `packages/shared/src/dev.ts` if yours differ.

Points added and status reports sent in dev mode are shown only to testers and staff. Rewards earned in dev mode are always tests.

## Configuration

Settings come from `.env` locally. On Cloudflare, they come from `wrangler.jsonc`, with passwords and keys as secrets.

| Variable | Meaning |
|---|---|
| `APP_PROFILE` | `sim`, `field` or `production` |
| `VLM_PROVIDER` | Main AI provider: `mock`, `gemini`, `anthropic` or `openai` |
| `VLM_MODEL` | Model for the main provider |
| `VLM_MODEL_GEMINI`, `VLM_MODEL_ANTHROPIC`, `VLM_MODEL_OPENAI` | Model per provider. Gemini and OpenAI need one; Anthropic has a default |
| `VLM_FALLBACK_PROVIDER` | Optional backup provider |
| `VLM_EFFORT` | Optional, Anthropic only: how hard the model thinks, `low` to `max` |
| `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | Keys for the providers in use |
| `STAFF_TOKEN` | Staff dashboard password, 12 or more characters |
| `DEV_TOKEN` | Dev mode password, 12 or more characters |
| `GUEST_TOKEN` | Optional guest password for a test server, 12 or more characters, different from the other two |
| `CORS_ORIGINS` | Optional: other sites allowed to call the API |
| `PORT`, `DB_PATH`, `REGION_DIRS`, `PUBLIC_HOSTS` | Local runs only |

Most of what changes day to day is not here but in the staff dashboard: AI models and instructions, minimum stay, scans per day, rewards and areas. It is stored in the database and reaches every server instance within 10 seconds. The strongest setting wins: a tester's dev settings, then the dashboard, then the server profile.

## Areas, stations and rewards

A **service area** is a boundary with its own refill and scan limits and its own rewards. The server finds the phone's area from its position; where areas overlap, the smallest one counts. Progress (bottles, campsites and claims) is counted per area.

- **Dashboard areas** are drawn on the map in `/staff` and stored in the database. Use these for real places: they never reach the repository.
- **Temporary test areas** appear on a `field` server when someone uses dev mode outside every area. Production preview doesn't use them unless the dashboard allows it. The dashboard can turn them into a named area.
- **Area files** (`region.json`, schema in `packages/shared/src/region.ts`) are built in. `regions/` holds only the demo area, in Al Dhafra near Madinat Zayed. Its points are illustrative, and its example camel sightings (`camels`, with `daysAgo`) are shown as recent on every request instead of being stored, so they never age off the map. Files in `regions.private/` load only on a local server, because the Cloudflare build never sees gitignored files. The API refuses a file marked `"private": true` from any other folder.

**Stations** accept a printed QR code (`/r/<code>`, which any phone camera can open), a short number, and any other code staff add. A refill counts only near the station, after a wait and within a daily limit.

**Rewards** unlock at a number of bottles, clean campsites, or both. Badges are automatic. Vouchers, gifts and prize-draw entries give a code, either once per phone or every time the target is reached again.

## Camel sightings

A sighting has a herd size (1, 2–5, 6–10 or more than 10), an optional answer about litter nearby, the phone's position and the time on the phone. It goes through the same offline queue as refills and reports.

- **Time:** the phone's time is kept however late a sighting arrives. Only a clock that runs ahead is corrected.
- **Position:** campers get it rounded to a 250 m square. Staff see the exact one.
- **On the map:** sightings show for 14 days, changeable in Staff → Settings. They keep full colour for 2 days, then fade to 30%. Nearby ones are grouped, and the number counts sightings, not camels.
- **Repeats:** after a report, the same phone waits 60 minutes before reporting within 500 m of it again. The wait can be changed in Staff → Settings; 0 switches it off. The app locks the form, also without signal, and the server checks again by the time the camels were seen. Two different phones can still report the same camels.
- **Limit:** 10 per phone within 24 hours. Sightings earn no rewards.
- **Dashboard:** staff can add and delete sightings. The overview shows them with the litter hotspots and counts those near litter: the camper said so, or a hotspot is within 500 m.

Sightings show where campers were, not where all the camels are, and a hotspot is where litter was found, even if it was picked up later.

The numbers are in `packages/shared/src/camels.ts`.

## How a campsite scan is checked

1. **Check-in:** the camper checks in where they set up camp. The scan stays locked until the minimum stay is over.
2. **Guided scan:** one 360° turn, keeping the sharpest photo at every 30° (12 JPEGs, up to 1600 px), each with its time, turn angle, tilt, compass heading and GPS position. Only the live camera is accepted. Phones without motion angles use the compass; with neither, photos are taken on a timer and the scan goes to staff if it looks clean.
3. **Blur:** people are found and blurred on the phone. If the detector can't load, the scan waits and is never sent unblurred.
4. **Rules before upload:** the server checks the scan's details first: photo count, timing, check-in and minimum stay, position, full turn and daily limit. A failed key rule rejects the scan before any photo is sent. Softer ones, such as tilt or a disagreeing compass, send it to staff.
5. **Photos:** sent one at a time, so a weak signal only ever repeats one photo. Size, duplicates and photos reused from earlier scans are checked once they arrive.
6. **AI:** each photo is analysed as it arrives: is it a campsite, is it clear, and what litter is visible. Answers must match a fixed schema. If the main provider fails, the backup gets that photo. If both fail, it is retried every minute, up to 3 tries.
7. **Decision:** photos overlap, so the count for each type of litter is the highest in any single photo, not the sum.

| Result | When |
|---|---|
| Rejected | A key rule failed, or most photos don't show a campsite |
| Needs cleanup | Any litter: 1–2 items is "almost safe", 3 or more "not safe" |
| Needs review | No litter found, but the photos are unclear or a softer rule failed |
| Verified | No litter found and everything else passed |

The code is in `apps/api/src/verification/`.

## Working offline

With signal, the phone saves the app, every service area with its stations and camel sightings, the map nearby and around the three nearest areas, and the files for blurring people. The app then says it is ready to work without signal.

Offline, it works out its area by itself. Check-ins, refills, scans, status reports, camel sightings and added points wait in a queue on the phone (IndexedDB) and are sent in order when signal returns. Each has a fixed ID, so sending it twice stores it once. Anything recorded in dev mode waits if the password has run out, and is sent once it is entered again. The badge in the top bar opens a list of what is waiting and what the server refused, with the reason; refused items can be retried or removed. Claiming a reward needs signal.

The code is in `apps/web/src/lib/offline.ts`, `map/offlineMap.ts` and `sync/outbox.ts`.

## Privacy and security

- **Photos:** people are blurred before upload. Photos go to the configured AI provider, so check its data terms before a public launch, especially on a free plan. They are deleted from the database after the decision; photos waiting for staff are kept for 7 days at most, 72 hours by default on a test server.
- **Identity:** no accounts. Each phone has a random ID, and dev mode uses a separate one.
- **Map:** tiles come from OpenFreeMap, so it sees which parts of the map a phone loads. The dark map uses the same tiles. **Directions** open Apple Maps or Google Maps with the station's position only.
- **Passwords:** the staff and dev passwords are checked on the server and kept on the device for 6 hours after sign-in. Anyone with `STAFF_TOKEN` can change the whole app, so make it long and random.
- **Secrets and real places** stay out of the repository: `.env`, `regions.private/`, `private-docs/`, `docs/`, `eval-data/` and `data/` are gitignored, and `npm run check:leaks` looks for private words.

## Known limits

- **Small litter:** bottle caps, cigarette ends and paper scraps are unreliable beyond about 3 m. So far this has been measured mainly on computer-drawn sand, not on real desert photos.
- **Blur:** person detection can miss people, especially far away or partly hidden.
- **Cheating:** a web app can't prove that a phone's GPS or camera is genuine, and clearing the browser's data gives a phone a new ID. "Once per person" really means once per phone. Keep this in mind for valuable rewards.
- **Moving between browsers:** a camper's progress stays with the browser or installed app they used.

## Checks

Run all of these before committing:

```bash
npm run typecheck
npm test
npm run check:leaks
npm run build
```

`check:leaks` looks for the terms in a gitignored `.leakwords.local` file, one per line.

To score an AI model on labelled photos, use `npm run eval`. To try the Cloudflare version locally, use `npm run cf:dev`. Pushing to `main` deploys it.
