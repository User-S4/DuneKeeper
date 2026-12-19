# DuneKeeper

**Refill, leave it clean, keep the camels safe.**

**[Open the live app](https://dunekeeper.arunsethu.com)** · guest password: `dunekeeperguestsaccess`

**[Watch the demo video](https://drive.google.com/drive/folders/1yCIv5xWeLLTN3OZtDA4UMAH3Dv1OnK_F?usp=sharing)**

DuneKeeper is a mobile web app for people camping in the desert. It helps campers avoid single-use plastic, prove that their campsite is clean before they leave, and earn rewards for doing it.

For proof of the working MVP (diagrams, what is new and what is real), see [JUDGES.md](JUDGES.md). For setup, architecture and everything else technical, see [README_technical.md](README_technical.md).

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

- A map of water refill stations, bins, recycling bins and litter drop-off points, each with its own icon, and the nearest station one tap away.
- **Directions** on every station and bin open the phone's own maps app (Apple Maps or Google Maps), with the route from where the camper is.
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

Campers who see camels tap the round camel button on the map and report roughly how many there were, and whether there was litter nearby. Sightings appear on everyone's map for 14 days, fading as they get older, and a red ring marks those seen near litter. Positions are rounded, so the map never shows exactly where someone is camping. One phone can report camels at the same place only once an hour, so the same camels aren't counted over and over.

### For organisers

Everything is run from a staff dashboard in the browser, and changes reach every phone without releasing a new version of the app:

- **See what is happening:** bottles saved, campsites verified and status reports at a glance, daily charts (also as a table), the state of each station and bin, and a heat map of where litter builds up.
- **Decide unclear scans** by looking at the photos and the AI's answer, with the scan numbers (awaiting review, needed cleanup, litter found, check-ins) on the same screen.
- **Choose where the app works** by drawing areas on the map.
- **Manage stations and bins**, and print their QR codes.
- **See where camels and litter meet** on one map, and add or delete sightings.
- **Set the rewards**, what unlocks them, and how long campers must stay before scanning.

## What makes it different

- **Proof, not just reports.** Most litter apps let people report rubbish. DuneKeeper proves a campsite is clean, which is what makes rewards possible.
- **Hard to cheat.** Live camera only, location checked against the check-in point, a minimum stay, a full circle and duplicate-photo checks.
- **Every scan has the same shape**, so results are fair and comparable.
- **Plastic is tackled at both ends:** refills cut what comes in, and the scan cuts what is left behind.
- **Made for the desert:** after being opened once with signal, it works without any, including the map, check-in, refills, camel sightings and the full scan. It says plainly what is still waiting to be sent, and sends it when signal returns. It is in Arabic and English, has a light and a dark look (with a dark map at night), and runs in the phone's browser with no app-store download.

## Privacy

- **No accounts.** The app never asks for a name, email or phone number. Each phone gets a random ID.
- **People are blurred on the phone** before any photo is sent. The detection can miss someone, so campers are asked to scan with nobody in view.
- **Photos don't stay.** They are sent to an AI provider to be checked, and deleted from our server once there is a decision. Photos waiting for staff are kept for 7 days at most.
- **Location** is used to show what is nearby, and is saved with refills, check-ins, scans, status reports and camel sightings. Other campers see camel sightings only rounded to about 250 metres. Directions send only the station's position to the maps app, never the camper's.

## Changes since the first prototype (Changes since Milestone 3)

**Camel sightings**
- Campers report camels from the map: roughly how many, and whether there was litter nearby.
- Sightings show on everyone's map for 14 days, fading with age, with a red ring when litter was near. Positions are rounded to about 250 metres.
- One phone can report the same place once an hour, and staff can change the wait or turn it off.
- Staff see camels and litter hotspots on one map, and can add or delete sightings.

**Without signal**
- Refills, status reports, camel sightings, added points and scans are all saved on the phone and sent when signal returns.
- Stations, bins and camels show on the map straight away, even when a weak signal holds back the rest of the map.
- Tapping the badge in the top bar lists what is waiting to be sent and what was not accepted, with the reason.
- The app says honestly that something is waiting, for example "Saved. It will be sent when you have signal.", instead of saying it was sent.

**Look and feel**
- A new design with frosted-glass bars and cards, the DuneKeeper logo and app icon, and calmer colours.
- A light and dark switch next to the language button. The app follows the phone's setting until it is changed, and the map turns dark too.
- The language button is a short **AR** / **EN** button.
- Map layers are round icon buttons (water, bin, recycling, drop-off, camels), and the map markers use the same icons.
- Camel reports use a round button with a camel inside an eye.
- Every station and bin has a **Directions** button.
- A status report needs the camper to be within 1 km of the station or bin, and the app now says so before they fill it in.
- Arrows and the back button point the right way in Arabic.

**Modes and passwords (test servers only)**
- The modes are now **Production - User**, **Production - Admin/Staff** and **Developer**, chosen on one screen from the badge next to the logo.
- Both passwords are asked under their own choice on that screen, and are kept on the phone for 6 hours, then asked again.
- An optional guest password opens the staff dashboard as view only, and Developer mode with the free AI models only.
- In Developer mode, the round **+** button adds a point or a camel sighting anywhere on the map, and Developer settings show what the app knows about the phone (position, area, offline readiness, AI model).

**Staff dashboard**
- The Overview shows the three main numbers; the rest are on the Reviews and Rewards screens. Its map shows the whole area.
- Charts can be shown as a table, and the settings have a floating save bar.

**Demo area**
- The area that comes with the app is now in the Al Dhafra desert, near Madinat Zayed, with example refill stations, bins, recycling bins, drop-off points and camel sightings. The positions are illustrative, not real facilities.

## Project status

All the features above are built and covered by automated tests. A test version runs online with a real AI model and a second one as backup, and the first tests on phones have been done.

Still to do before a public launch:

- **Test at real campsites**, in strong sun and weak signal, on several iPhone and Android models.
- **Measure the AI on real desert photos.** Very small items, such as bottle caps and cigarette ends, are often missed from more than about 3 metres away.
- **Agree on refill stations and rewards** with local partners.

## Try every mode

You can explore the whole app on your own computer, including the test settings and the staff dashboard. No password or API key is needed. It runs in a demo area in the Al Dhafra desert, near Madinat Zayed, with example stations, bins and camel sightings, and a simulated location, camera and AI. Nothing you do affects the online version.

**This differs from the online version**, which uses your phone's real location and camera and a real AI model, and works only inside the service areas set by staff. On your own computer, the location is simulated so you can try the app from anywhere. Scans are simulated in Developer mode.

**Want to try it on a phone?** Watch the [demo video](https://drive.google.com/drive/folders/1yCIv5xWeLLTN3OZtDA4UMAH3Dv1OnK_F?usp=sharing) first to see how it works there.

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
| **Production - User** | What campers see: the map, check-in, camel sightings and rewards. The app opens in this mode. Tap the map to move the simulated phone. |
| **Production - Admin/Staff** | The staff dashboard. Decide the "Hazy / unclear" scan in **Reviews**, add a station or a camel sighting, or draw an area on the map and set its rewards. |
| **Developer** | Under **Refill**, simulate scanning a station's code. Under **Leave clean**, check in, choose a scene such as "A little litter" or "Hazy / unclear", and start a simulated scan to see its result. With **+** on the map, add a point or a camel sighting anywhere. |

### On the live app

Open **[dunekeeper.arunsethu.com](https://dunekeeper.arunsethu.com)**. Its Developer mode and staff dashboard are protected by passwords. This guest password opens both:

```text
dunekeeperguestsaccess
```

On the mode screen, choose **Production - Admin/Staff** or **Developer** and enter it once. You can look at every dashboard screen without changing anything, and use Developer mode to try refills and simulated scans from anywhere. Guest scans use Gemini's free plan, so photos are sent one every few seconds and a result takes about 1 to 2 minutes. If another guest is scanning, yours waits and is sent by itself. For full access, contact the DuneKeeper team.
