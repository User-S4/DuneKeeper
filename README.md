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

- A map of water refill points, bins, recycling bins and litter drop-off points.
- Live reports from other campers: whether a refill point has water, or whether a bin is full.
- Each refill point has a printed QR code. Scanning it logs one bottle saved.

### Leave it clean

Campers check in when they arrive. Before leaving, they turn once on the spot with their phone, in a full circle, following an arrow, a speed gauge and a tilt guide on screen. The app keeps the sharpest photo at every 30°, giving 12 photos of the ground all around the campsite.

The scan is checked in two stages:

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

Refills and verified clean campsites earn badges and prize-draw entries. Where local partners take part, they can also be exchanged for vouchers.

### For organisers

A staff dashboard shows bottles saved, campsites verified and a heat map of litter hotspots. Staff use it to review unclear scans, redeem reward codes and print QR codes for refill points. They also manage where the app works, the refill stations and bins, the rewards and the app's settings from there, with no new deployment.

## What makes it different

- **Proof, not just reports.** Most litter apps let people report rubbish. DuneKeeper proves a campsite is clean, which is what makes rewards possible.
- **Hard to cheat.** Live camera only, location checked against the check-in point, a minimum stay, a full circle and duplicate-photo checks.
- **Every scan has the same shape**, so results are fair and comparable.
- **Plastic is tackled at both ends:** refills cut what comes in, and the scan cuts what is left behind.
- **Made for the desert:** works without mobile signal, in Arabic and English, on any phone, with no app-store download.

## Privacy

Scan photos are deleted as soon as a decision is made. Photos sent for staff review are kept only until staff decide, for a limited time at most. Location is used only for refills, check-ins and scans.

## Project status

All the features above are built and covered by automated tests, and a simulation mode runs the whole flow on a computer. Field testing on real phones and connecting a real AI vision model are the next steps.
