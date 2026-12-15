# Guided campsite scan (spec)

Status: **built (December 2026), not yet tested on real phones.** This replaces the free 360° pan
in the "Leave clean" scan. Starting values for every limit are guesses until the first field test.

## Why

Free filming gives every scan a different shape: different speeds, heights and angles, and it is
easy to point the camera only at the clean corner. A guided sweep makes every scan the same shape,
so results are comparable between campers and over time, and cherry-picking becomes hard.

## Decisions

| Topic | Decision |
|---|---|
| Sweep | Full 360° turn, left to right (clockwise when seen from above) |
| Rings | One ring, tilted down so each frame shows the near ground **and** the horizon |
| Orientation | Portrait |
| Strictness | Three tiers: warn, recover, restart |
| Capture | Stills taken from the live camera at fixed angles. No video file is recorded or uploaded |
| Start point | Start facing the tent or the vehicle. If there is neither, any direction is fine |
| Cost | 12 model calls per scan (twice the old 6) are accepted for better results |

## What the camper sees

1. Choose what they are facing (**Tent**, **Vehicle** or **Neither**) and tap **Start scan** (this also asks for motion permission on iPhone).
2. Stand in the middle of the pitch, hold the phone upright and tilt it down until the tilt guide turns green.
3. Turn slowly on the spot, following the arrow. Each frame taken fills a slot in a 12-slot ring, flashes the edge of the camera view and plays a short click. Android phones also vibrate; iPhones on iOS 18 or newer give a light haptic tap (Safari has no vibration support, so this uses a hidden switch control).
4. The scan ends by itself once the turn passes the starting point again.

On screen, over the camera view:

- **Arrow:** shows which way to turn. It always points right, even when the app is in Arabic (it must be excluded from RTL mirroring), and reverses only to ask for a recovery.
- **Speed gauge:** green, amber or red.
- **Tilt guide:** a target line for the horizon. Green when the tilt is right.
- **Progress ring:** 12 slots, filled as frames are accepted.

## Geometry

Phone main cameras are roughly 69° on the long side of the sensor. In portrait that long side is vertical.

- **Camera stream:** request 4:3 (1280×960) instead of today's 16:9 (1280×720). In portrait that gives about **54° wide**, against about 42° for a cropped 16:9 stream, and keeps the full **~69° tall**.
- **Target tilt:** **25° below the horizon.** A 69° tall view centred there covers from about 59° below to 9° above the horizon. For someone holding the phone at 1.5 m, the ground is visible from about **0.9 m out to the horizon**, with a strip of sky as a reference.
- **Frame step:** one frame every **30°**, so **12 frames**. With a 54° wide view, neighbouring frames overlap by about 45%, so every spot on the ground shows up in at least two frames.
- **Frame size:** 1600 px tall × 1200 px wide (if the camera gives that much), JPEG quality 0.72, or 0.5 for a photo over 600 KB. (See open questions on small litter.)

## Measuring the turn

- **Turn angle and speed:** from the phone's orientation reading (`DeviceOrientationEvent` alpha, beta and gamma). The direction the rear camera points is worked out from all three angles, and the changes in that direction are added up. This uses the phone's own sensor fusion (gyroscope-based, not the magnetic compass), so it is smooth and doesn't jump near cars and metal.
- **Why not the raw gyroscope:** the first iPhone test (December 2026) read two full turns as well under one. Browsers don't agree on which `rotationRate` value belongs to which axis, and a mismatch undercounts the turn when the phone is upright and tilted down. The orientation reading avoids that. Integrating the gyroscope (`rotationRate`, projected onto the up direction) is kept as a fallback for phones that report rotation rates but no orientation angles.
- **Tilt:** from the gravity vector (accelerometer including gravity).
- **Compass:** still recorded on each frame as an absolute heading where available. It is used by the server's coverage check, not to drive the guide.
- **Image check:** a small greyscale copy of each video frame (160 px on the long side) gives brightness, blown-out pixels, a sharpness score (variance of the Laplacian) and how much the picture changed since the last frame. A dark or covered lens restarts the scan. The "picture barely changed while turning" share is **recorded, not enforced** (`stillWhileTurning`), because plain sand can look almost the same from frame to frame; it is a signal for staff and for tuning.

## Taking frames

The 12 target angles are 0°, 30°, … 330°, measured from where the turn started.

- **Capture window:** each target has a window of ±8° around it. Inside the window the app keeps the **sharpest** candidate frame that also passes the brightness check, and commits it on leaving the window. Speed therefore affects blur, but not how many frames are taken or where.
- **Accepting a frame:** not dark, upright, not turning at red speed, tilt within amber, and not much blurrier than the scan's typical frame (below 35% of the running median sharpness counts as blurred). Sharpness is compared within the scan, not against a fixed number, because a sand scene has far less detail than a busy one.
- **Facing the sun:** up to **2 frames** may be accepted with a "bright" flag instead of failing the scan. The server and model already rate each frame's image quality.
- **Finishing:** once all 12 slots are filled and the turn reaches **370°** (closing the loop). Twelve frames is the current maximum per scan.

## The three tiers

Every number below is a profile setting, so it can be tuned after field tests without code changes.

| Tier | Triggers | What happens |
|---|---|---|
| **1. Warn** | Speed 35–50°/s; tilt 5–10° off target; some shake | Gauge or tilt guide turns amber with a short hint ("Slow down", "Tilt down a little"). The scan continues and frames are still taken if they pass the checks. |
| **2. Recover** | A target window was passed with no acceptable frame (too fast, blurred, dark); the phone turned to landscape; a short stop or step back | The arrow points back ("Go back a little"). When the camera re-enters the missed window and a frame is accepted, the arrow flips forward again. Turning backwards is allowed up to 60° beyond the missed window. |
| **3. Restart** | Speed above 50°/s for more than 1 s; turning backwards more than 60° outside a recovery; tilt more than 20° off for more than 2 s; dark or covered lens for more than 2 s; no turning for more than 10 s; the whole scan takes longer than 60 s; the motion sensor stops reporting | The scan stops with one plain reason ("You turned too fast — let's try again") and a **Start again** button. Nothing is kept from the failed attempt. |

Speed bands to start with: **green 10–35°/s** (target 25°/s, about 15 s for a full turn), **amber 35–50°/s**, **red above 50°/s**. Below 10°/s is fine and shows no warning, until the 10 s no-turning limit.

Tilt bands: **green within 5°** of 25° down, **amber 5–10° off**, **red more than 20° off** (restart after 2 s). Between 10° and 20° off, frames are not accepted and the guide asks for a correction (tier 2 behaviour).

## Fallbacks

| Device | Behaviour |
|---|---|
| Orientation angles or gyroscope available | Full guided scan |
| No gyroscope, compass available | Guided by compass heading. Speed comes from the heading's rate of change, which is noisier, so only the restart limits for speed apply. |
| Neither | Today's timed capture. The server's existing "no compass headings" check already sends these scans to staff review. |
| Motion permission refused (iPhone) | Same as "neither", with a message explaining that the scan may need staff review |
| Simulated camera (sim profile) | A scripted sweep that can also play back too fast, wrong tilt, a missed frame and a restart, so the tiers can be tested on a desktop |

The browser can't lock portrait mode on iPhone (on Android only in full screen), so landscape is
detected and handled as a tier 2 pause rather than forced.

## Data sent with each scan

New fields, alongside the existing ones (time, compass heading, GPS, accuracy):

- **Per frame:** `turnDeg` (angle from the start, from the gyro), `pitchDeg`, `sharpness`, `bright` (sun flag), `slot` (0–11).
- **Per scan:** `captureMode` (`guided` | `compass` | `timed`), `sweepDeg` (total turn), `durationSec`, and counts of `warnings`, `recoveries` and `restartsBeforeSuccess`.

These counts are useful for tuning the bands from real scans, and as a soft signal for staff
("this scan needed 4 restarts").

## Server rule changes

- **Frame count:** for guided scans, require at least **10 of 12** frames (room for 2 sun-flagged or failed frames).
- **Coverage:** require `sweepDeg` of at least **350°**, and that the `turnDeg` values cover every 30° slot. The compass coverage check stays as a cross-check where headings exist.
- **Tilt:** new check that most frames have a `pitchDeg` within the allowed band. Failing it sends the scan to **review**, not rejection.
- **Capture duration:** the profile maximum stays (90–120 s), well above the 60 s scan limit.
- **Scoring is unchanged.** It already takes the highest litter count seen in any single frame, which is the right rule for overlapping frames.

## Cost and size

- **Model calls:** each scan has 12 frames instead of 6, so it costs twice as many vision-model calls.
- **Upload:** about 12 × 200–600 KB ≈ 2.5–7 MB per scan, one photo per request.

## Where the code is

- `packages/shared/src/scan.ts`: the settings, the submitted scan summary, and `SweepEngine`, the pure state machine for windows, tiers and recovery. It has no browser code, so every rule is unit tested (`scan.test.ts`).
- `packages/shared/src/profiles.ts`: `guidedScan` settings per profile (all start from `DEFAULT_GUIDED_SCAN`).
- `apps/web/src/capture/orientation.ts`: turn (orientation-based, gyroscope fallback), tilt and compass watchers, and the iPhone permission request; the heading maths is tested in `orientation.test.ts`.
- `apps/web/src/capture/feedback.ts`: the capture click, vibration and iPhone haptic tap.
- `apps/web/src/capture/frameCheck.ts`: sharpness, brightness and movement measurements.
- `apps/web/src/capture/useCampsiteCapture.ts`: runs the engine on every animation frame, keeps the best image per target and encodes it, and handles the compass and timed fallbacks.
- `apps/web/src/capture/simulatedUser.ts`: scripted campers for the simulated camera (steady, misses a photo, too fast, tilts up, no motion sensors), tested in `simulatedUser.test.ts`.
- `apps/web/src/components/ScanGuide.tsx` and `CoverageRing.tsx`: the overlay.
- `apps/web/src/components/ScanReadout.tsx`: a field-test readout under the camera view (profiles with the debug panel only): measured turn and its source, speed, tilt, photos taken, and why each empty spot was skipped.
- `apps/api/src/verification/rules.ts`: `turn_coverage`, `tilt` and the guided `frame_count`; tested in `apps/api/src/guided.test.ts`.
- `apps/api/src/db`: new columns, added automatically to existing databases on start-up.
- The staff review queue shows how each scan went (mode, turn, time, restarts, recoveries, warnings, start point).

## How to check it works

1. **Unit tests** (done) on the engine with synthetic traces: a perfect turn, too fast, a missed window then recovery, reversing, wrong tilt, stalling, a dead sensor, timeout and the sun limit. Recorded traces from real phones should be added after the phone test.
2. **Phone test** over the tunnel on at least one iPhone and one Android phone: permission flow, how the guide feels, frame timing. On the field profile, use the readout: one full turn on the spot should read about 360°, and the skipped-spot reasons show which limit is being hit.
3. **Field test:** guided scans at real pitches, labelled, then run through the batch evaluation (each scan's 12 frames in one subfolder) and compared with free-pan scans of the same pitches.

## Open questions

1. **Small litter:** photos went from 1024 to 1600 px after the first field tests missed bottle caps, pens and paper scraps, together with instructions to search for small items and, on Gemini, full-detail image reading. A bottle cap is now about 14 px wide at 2 m and 7 px at 5 m, so items that small are still unreliable beyond about 3 m. The improvement was measured on drawn sand only; confirm it with real photos.
2. **The numbers:** speed bands, tilt target and the 10-of-12 minimum are starting guesses to confirm after the first field test.
3. **Turn measurement on real phones:** the orientation-based turn is tested with synthetic angles only. The next phone test should confirm, using the readout, that one full turn reads about 360° on both iPhone and Android, and that the haptic tap works on iPhone.
