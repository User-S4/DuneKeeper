# Testing with real data

The `sim` profile uses drawn scenes and the mock vision provider, which never looks at the photos. To see how the app judges real campsites you need two things: **real photos** and a **real vision model**. There are three ways to test, from quickest to most realistic.

## 0. Connect a vision model

In `.env`:

```bash
VLM_PROVIDER=anthropic        # or openai / gemini
ANTHROPIC_API_KEY=...         # the key for that provider
VLM_MODEL=                    # required for openai and gemini, optional for anthropic
```

To compare providers, add more keys and a model per provider (`VLM_MODEL_OPENAI`, `VLM_MODEL_GEMINI`, `VLM_MODEL_ANTHROPIC`). Every provider with a key, and a model where one is required, can be picked in the photo test and in `npm run eval`.

Restart the API after editing `.env`. Every analysed photo is a paid API call.

## 1. Photo test (at a desk)

Staff dashboard, **Settings → Photo test** (`/staff?tab=lab`). It uses the ground setting and extra AI instructions saved in the dashboard.

- Drop in up to 12 photos, or a short video. The app takes evenly spaced frames from a video (4–12, your choice), skipping the first and last moments.
- Photos are resized and compressed exactly like live scan frames before they are sent.
- All photos in one run are judged **together as one campsite**, the same way the frames of a 360° scan are. Run different sites separately.
- The result uses the live decision rules: litter → needs cleanup (almost safe below 3 items, not safe from 3), mostly not a campsite → rejected, unclear → staff review, otherwise safe for camels. Location, compass and timing checks are skipped.
- Each photo shows what the model saw: campsite or not, image quality, every litter item with its description, and notes.
- Nothing is saved, rewarded or counted in statistics.

HEIC photos (iPhone default) open only in Safari. Elsewhere, export them as JPEG first.

## 2. Batch evaluation (score a model)

Put labelled photos in `eval-data/` (gitignored, since photos may show people, plates or private sites). Folder names are the expected outcome:

```
eval-data/
  clean/          site-01.jpg       one photo = one case
  light_litter/   site-07/          a folder of photos = one multi-photo scan
  heavy_litter/
  not_campsite/
  unusable/       (too dark or blurred to judge; expected to go to staff review)
```

`light_litter` means 1–2 items, `heavy_litter` 3 or more, matching the app's "almost safe" and "not safe".

```bash
npm run eval                                  # configured provider, all cases
npm run eval -- --provider openai             # another provider with a key in .env
npm run eval -- --model <model-id> --limit 20 # a specific model, first 20 cases
npm run eval -- --dir path/to/other-set
```

Each run writes a Markdown report and the full JSON to `data/eval/`. The report shows:

- outcome accuracy, per label and as a confusion table
- litter recall and precision, and how many littered sites were **passed as clean** (the costliest mistake)
- every mistake, photo by photo, with what the model saw

Use it to compare providers and models, and to check whether a change to the instructions in `packages/vlm/src/prompt.ts` helps or hurts. Run the same set before and after the change.

Good sources of photos: your team's own pictures of sandy or gravel ground with and without rubbish (staging a few bottles, cans and bags is fine), real campsites after use, and some deliberately bad ones (night, glare, indoor, blurred).

## 3. Field test (on a phone, on site)

The full flow with real GPS, camera, compass and model.

1. In `.env`: `APP_PROFILE=field`, a real `VLM_PROVIDER` with its key, and `STAFF_TOKEN` (12+ characters).
2. On the computer: `npm run serve`. This builds the app and runs the API and the built web app on port 5173.
3. In a second terminal: `npm run tunnel`. It prints an HTTPS link and a QR code. Phones only allow camera, compass and GPS on HTTPS pages, so the link is required.
   - With `cloudflared` installed, it uses a Cloudflare quick tunnel: no time limit, reliable with large uploads.
   - Otherwise it uses Pinggy over SSH: nothing to install, but there's a warning page to tap through and the link closes after 60 minutes.
   - Anyone with the link can open the app while the tunnel runs. The command refuses to start without `STAFF_TOKEN`.
4. On the phone, open the link and allow location, camera and (on iPhone) motion access when asked.
5. At the campsite:
   - **Check in** where you set up.
   - The departure scan opens after 5 minutes (field profile).
   - **Start scan** and turn slowly on the spot through a full circle. Frames are taken automatically for each 60° of heading.
   - **Send scan**. The result appears in a few seconds, with earlier scans listed below.
6. On the computer, open `/staff` on the same link to see the review queue, hotspots and totals.

Outside any region pack, the field profile creates a temporary area around you. There are no seeded refill stations there; use **Add point** on the map to add one, then log refills against it.

Each new tunnel link counts as a new website to the phone's browser. Check-ins, queued scans and rewards from an earlier link do not carry over.
