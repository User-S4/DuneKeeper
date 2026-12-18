# DuneKeeper

**Refill, leave it clean, keep the camels safe.**

DuneKeeper is a mobile web app for people camping in the desert. It helps campers avoid single-use plastic, prove that their campsite is clean before they leave, and earn rewards for doing it.

For setup, architecture and everything else technical, see [README_technical.md](README_technical.md).

## The problem

Camels roam freely through the same dunes where people camp. A plastic bag caught on a shrub, or a wrapper half-buried in the sand, can look and smell like food to them. Swallowed plastic does not break down. It builds up in the stomach into large, hard masses that block the gut, injure the stomach lining and let toxic bacteria grow.

A 2021 veterinary study looked at about 30,000 dead camels examined in the UAE since 2008. About 300 had plastic masses in their stomachs, and the researchers estimate that plastic causes about 1% of camel deaths there ([Science News](https://www.sciencenews.org/article/camel-eating-plastic-trash-waste-deadly-masses)). Veterinary researchers have linked the problem directly to plastic left behind by campers.

The problem keeps happening because:

- **Bottled water is the default.** Campers don't know where they could refill, and nothing rewards bringing their own bottle.
- **Nobody checks before campers leave.** If a campsite is checked at all, it is after the camper has gone, when nobody can be held responsible.
- **Patrols can't cover the desert.** Rangers cannot inspect thousands of campsites scattered over open dunes.
- **Doing the right thing goes unnoticed.** Campers who clean up get no recognition or reward.
- **There is no data.** Organisers don't know where litter builds up, so bins and clean-ups can't be targeted.

## How DuneKeeper helps

Instead of cleaning up after campers have gone, DuneKeeper works at the two moments that matter: **when a camper gets water**, and **when they pack up and leave**.

### Refill instead of buy

- A map of water refill stations, bins, recycling bins and litter drop-off points, with the nearest station one tap away.
- Live reports from other campers: whether a station has water, or whether a bin is full.
- Each station has a printed QR code and a short number. Scanning the code or typing the number logs one bottle saved. Campers must be at the station, with a wait between refills and a daily limit.

### Leave it clean

Campers check in when they arrive. Before leaving, they turn once on the spot with their phone, in a full circle, following an arrow, a speed gauge and a tilt guide on screen. The app keeps the sharpest photo at every 30°, giving 12 photos of the ground all around the campsite.

Anyone who appears in the photos is blurred on the phone, before the photos are sent.

The scan is then checked in two stages:

1. **Simple rules first:** the scan was taken at the check-in point, after a minimum stay, covering the full circle with new photos. If a key rule fails, the scan is rejected without an AI check.
2. **An AI vision model** then looks at each photo for litter: bottles, bags, food packaging, cans, glass, cigarette ends and more.

Each scan ends with one result:

| Result | What it means |
| --- | --- |
| **Verified** | No litter found: safe for camels. |
| **Needs cleanup** | Litter found. The camper sees what was found, picks it up and scans again. |
| **Needs review** | The photos are unclear, so a member of staff decides. |
| **Rejected** | A key rule failed, or the photos don't show a campsite. |

### Get rewarded

Refills and verified clean campsites unlock rewards at set targets, such as 5 bottles saved or 1 clean campsite:

- **Badges** are given automatically.
- **Vouchers, gifts and prize-draw entries** are claimed in the app. The camper gets a code, and staff check it and mark it as used.

### Report camels

Campers who see camels can report roughly how many there were, and whether there was litter nearby. Sightings appear on everyone's map for 14 days, fading as they get older, and a red ring marks those seen near litter. Positions are rounded, so the map never shows exactly where someone is camping. One phone can report camels at the same place only once an hour, so the same camels aren't counted over and over.

### For organisers

Everything is run from a staff dashboard in the browser, and changes reach every phone without releasing a new version of the app:

- **See what is happening:** bottles saved, campsites verified, the state of each station and bin, and a heat map of where litter builds up.
- **Decide unclear scans** by looking at the photos and the AI's answer.
- **Choose where the app works** by drawing areas on the map.
- **Manage stations and bins**, and print their QR codes.
- **See where camels and litter meet** on one map, and add or delete sightings.
- **Set the rewards**, what unlocks them, and how long campers must stay before scanning.

## What makes it different

- **Proof, not just reports.** Most litter apps let people report rubbish. DuneKeeper proves a campsite is clean, which is what makes rewards possible.
- **Hard to cheat.** Live camera only, location checked against the check-in point, a minimum stay, a full circle and duplicate-photo checks.
- **Every scan has the same shape**, so results are fair and comparable.
- **Plastic is tackled at both ends:** refills cut what comes in, and the scan cuts what is left behind.
- **Made for the desert:** after being opened once with signal, it works without any, including the map, check-in and the full scan. Everything is sent when signal returns. It is in Arabic and English, and runs in the phone's browser with no app-store download.

## Privacy

- **No accounts.** The app never asks for a name, email or phone number. Each phone gets a random ID.
- **People are blurred on the phone** before any photo is sent. The detection can miss someone, so campers are asked to scan with nobody in view.
- **Photos don't stay.** They are sent to an AI provider to be checked, and deleted from our server once there is a decision. Photos waiting for staff are kept for 7 days at most.
- **Location** is used to show what is nearby, and is saved with refills, check-ins, scans, status reports and camel sightings. Other campers see camel sightings only rounded to about 250 metres.

## Project status

All the features above are built and covered by automated tests. A test version runs online with a real AI model and a second one as backup, and the first tests on phones have been done.

Still to do before a public launch:

- **Test at real campsites**, in strong sun and weak signal, on several iPhone and Android models.
- **Measure the AI on real desert photos.** Very small items, such as bottle caps and cigarette ends, are often missed from more than about 3 metres away.
- **Agree on refill stations and rewards** with local partners.

## Try every mode

You can explore the whole app on your own computer, including the test settings and the staff dashboard. No password or API key is needed. It runs in a demo area with a simulated location, camera and AI, so nothing you do affects the online version.

You need [Node.js](https://nodejs.org) 22.12 or newer. In a copy of this repository, run:

```bash
npm install
cp .env.example .env
npm run dev
```

On Windows, use PowerShell. Instead of the last command, run `npm run dev:api` and `npm run dev:web` in two separate windows.

Then open http://localhost:5173. The badge next to the logo shows the current mode, and tapping it lets you switch. Developer mode says it needs a password, but not when you run it this way.

| Mode | What to try |
| --- | --- |
| **Production - User** | What campers see: the map, refills, check-in, camel sightings and rewards. The app opens in this mode. |
| **Production - Admin/Staff** | The staff dashboard. Decide the "Hazy / unclear" scan in **Reviews**, add a station or a camel sighting, or draw an area on the map and set its rewards. |
| **Developer** | Under **Refill**, simulate scanning a station's code. Under **Leave clean**, check in, choose a scene such as "A little litter" or "Hazy / unclear", and start a simulated scan to see its result. With **+** on the map, add a point or a camel sighting anywhere. |

The online version's Developer mode and staff dashboard are protected by passwords. For access, contact the DuneKeeper team.
