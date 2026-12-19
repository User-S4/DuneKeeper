# DuneKeeper: proof of the working MVP

**Refill, leave it clean, keep the camels safe.** DuneKeeper is a phone web app for desert campers. It shows where to refill water, checks with guided photos and AI that a campsite is clean before the camper leaves, and rewards both.

| | |
| --- | --- |
| **See it working** | [Demo video](https://drive.google.com/drive/folders/1yCIv5xWeLLTN3OZtDA4UMAH3Dv1OnK_F?usp=sharing) |
| **Use it live** | [dunekeeper.arunsethu.com](https://dunekeeper.arunsethu.com), guest password `dunekeeperguestsaccess` |
| **Run it yourself** | Three commands, no password or API key: [see below](#run-it) |
| **Problem and features** | [README.md](README.md) |
| **Full technical guide** | [README_technical.md](README_technical.md) |

**On this page:** [Try it in 5 minutes](#try-it-in-5-minutes) · [Hardware](#hardware) · [How it works](#how-it-works) · [Technical notes](#technical-notes) · [Novelty](#novelty) · [What is real](#what-is-real)

## Try it in 5 minutes

1. Open [the live app](https://dunekeeper.arunsethu.com), tap the badge next to the logo, choose **Developer** and enter `dunekeeperguestsaccess`. The app now acts as if you are in our demo area in Al Dhafra.
2. **Refill:** under "Test stations", tap **Simulate scan**. One bottle is saved.
3. **Leave clean:** tap **Check in here**, pick a scene such as "Lots of litter", tap **Start scan**, then **Send scan**. The result takes 1 to 2 minutes, because guest photos are sent slowly to stay within a free AI plan.
4. **Rewards:** see what the refill and a clean scan unlock.
5. Tap the badge again and choose **Production - Admin/Staff**. You can open every dashboard screen; nothing can be changed.

**To test the AI on real ground:** on a phone, in Developer settings, set **Camera** to "Real" and **Ground accepted** to "Any ground, indoors too". Then check in and scan the space around you, with or without a plastic bottle in view.

## Hardware

DuneKeeper needs no special hardware. It runs in the browser of a phone people already own, and uses what is inside it:

| Part of the phone | What it does in the app |
| --- | --- |
| Camera | Takes the 12 scan photos and reads station QR codes |
| Motion sensors | Measure the turn, speed and tilt that guide the scan |
| Compass | Cross-checks the turn |
| GPS | Finds the area, nearby stations and the distance from check-in |
| Processor | Finds and blurs people before any photo leaves the phone |
| Storage | Keeps the app, map and unsent items for use without signal |

At a station, the only thing to install is a printed QR code with a short number under it.

**The [demo video](https://drive.google.com/drive/folders/1yCIv5xWeLLTN3OZtDA4UMAH3Dv1OnK_F?usp=sharing) shows the system working,** from start to finish.

## How it works

### Structure

```mermaid
flowchart TD
  maps["OpenFreeMap<br/>map tiles, saved for offline"] --> phone
  subgraph phone["Camper's phone (web app)"]
    direction LR
    sensors["Camera, GPS,<br/>motion sensors"] --> scan["Guided scan"]
    scan --> blur["Blur people"]
    blur --> queue["Queue on the phone"]
    other["Refills, reports,<br/>camel sightings"] --> queue
  end
  phone -->|"when there is signal"| server
  subgraph server["Server (one Cloudflare Worker)"]
    direction LR
    api["API"] --> rules["Rule checks"]
    rules --> decide["Decision"]
    decide --> db[("Database")]
  end
  subgraph ai["AI vision"]
    direction LR
    gemini["Google Gemini"] -.->|"if it fails"| claude["Anthropic Claude<br/>(backup)"]
  end
  server -->|"one photo at a time"| ai
  ai -->|"litter found in it"| server
  staff["Staff dashboard (browser)"] <--> server
```

### What happens to one campsite scan

```mermaid
flowchart TD
  A["Check in on arrival"] --> B["Minimum stay passes"]
  B --> C["One slow 360° turn:<br/>12 photos, one every 30°"]
  C --> D["People blurred on the phone"]
  D --> E{"Key rules passed?<br/>place, time, full turn, daily limit"}
  E -->|"No"| R["Rejected<br/>no photo sent, no AI used"]
  E -->|"Yes"| F["Photos sent one by one"]
  F --> G["AI looks at each photo:<br/>a campsite? clear? what litter?"]
  G --> H{"Result"}
  H -->|"Litter found"| I["Needs cleanup:<br/>pick it up, scan again"]
  I --> C
  H -->|"Clear, no litter"| J["Verified clean:<br/>counts towards rewards"]
  H -->|"Unclear"| K["Staff decide"]
  H -->|"Not a campsite"| L["Rejected"]
```

Photos are deleted from our server once there is a decision. Photos waiting for staff are kept for 7 days at most.

## Technical notes

### Run it

You need [Node.js](https://nodejs.org) 22.12 or newer.

```bash
npm install
cp .env.example .env
npm run dev
```

Then open http://localhost:5173. On Windows, use PowerShell, and instead of the last command run `npm run dev:api` and `npm run dev:web` in two windows. [README.md](README.md#try-every-mode) lists what to try in each mode.

### How the code is organised

TypeScript throughout, in one repository.

| Part | Where | Built with |
| --- | --- | --- |
| Web app and staff dashboard | [apps/web](apps/web) | React, Vite, MapLibre, MediaPipe |
| API | [apps/api](apps/api) | Hono, Drizzle, Zod; Cloudflare Workers and D1 online, Node and SQLite locally |
| Shared rules and scan engine | [packages/shared](packages/shared) | Plain TypeScript, used by both the app and the server |
| AI instructions and providers | [packages/vlm](packages/vlm) | Gemini, Claude, OpenAI, and a stand-in for tests |
| Demo area | [regions/demo-dunes](regions/demo-dunes/region.json) | Example data only |

### Check it

214 automated tests cover the scan engine, the rule checks, the decisions, offline use, blurring, rewards, camel sightings and staff access:

```bash
npm test
```

## Novelty

Each point can be seen in the app and in the code.

| What is new in our approach | See it in the app | See it in the code |
| --- | --- | --- |
| **Proving a campsite is clean, instead of reporting litter.** A check-in on arrival and a scan on leaving tie the proof to one camper and one place. | Leave clean | [pipeline.ts](apps/api/src/verification/pipeline.ts) |
| **A guided 360° scan in a web page.** The phone's motion sensors drive an arrow, speed gauge and tilt guide, and the sharpest photo is kept every 30°. Every scan covers the same circle, so results can be compared. | Start scan | [scan.ts](packages/shared/src/scan.ts), [useCampsiteCapture.ts](apps/web/src/capture/useCampsiteCapture.ts) |
| **Rules first, AI second.** Place, time, full turn and daily limit are checked before any photo is sent, which saves data and AI cost. Duplicate and reused photos are refused after upload. | A failed scan says why | [rules.ts](apps/api/src/verification/rules.ts) |
| **Careful decisions.** Photos overlap, so litter is not counted twice. Unclear scans go to a person instead of being passed. | Staff → Reviews | [aggregate.ts](apps/api/src/verification/aggregate.ts) |
| **People are blurred on the phone,** tuned for people standing several metres away. If blurring isn't ready, the scan waits. | "Checking for people…" after a scan | [blur.ts](apps/web/src/privacy/blur.ts) |
| **The whole visit works without signal,** including the map, check-in, refill and scan. | Turn on flight mode after opening the app once | [offlineMap.ts](apps/web/src/map/offlineMap.ts), [outbox.ts](apps/web/src/sync/outbox.ts) |
| **Camels and litter on one map,** to show where clean-ups matter most. Campers see camel positions only rounded to about 250 m. | Staff → Overview | [camels.ts](packages/shared/src/camels.ts), [HotspotMap.tsx](apps/web/src/staff/HotspotMap.tsx) |

We did not build the AI models, the person detector or the map tiles. Those are existing services and libraries. The scan, the checks, the decisions, the offline use, the rewards and the dashboard around them are ours.

## What is real

| Part | Status |
| --- | --- |
| App, server, database and staff dashboard | **Live** online |
| AI litter check | **Live:** real Gemini model, with Claude as backup (guests use Gemini only) |
| Phone camera, GPS and motion sensors | **Live** in normal use |
| Blurring, offline use, refill checks, reward codes | **Live** |
| Demo area in Al Dhafra: stations, bins, camel sightings | **Sample data.** The positions are illustrative, not real facilities |
| Vouchers and partners | **Samples.** Codes can be claimed and redeemed, but no partner has been signed yet |
| Guest access | **Starts simulated:** a simulated location and computer-drawn camera scenes. On the live app, the real AI looks at those drawings. Camera and location can be switched to real |
| A copy run on your own computer | **Simulated** location, camera and AI by default |

**Not proven yet**

- The AI has not been measured on real desert campsites. It often misses very small items, such as bottle caps and cigarette ends, from more than about 3 metres away.
- The person detector can miss someone, so campers are asked to scan with nobody in view.
- A web app cannot fully prove that a phone's GPS or camera is genuine.
- Trials at real campsites, and agreements for refill stations and rewards, come next.
