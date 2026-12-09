/** Shared instructions for every remote provider so results stay comparable across vendors. */
export const FRAME_ANALYSIS_INSTRUCTIONS = `You are checking one photo taken by a camper who is leaving a desert campsite. The photo is a frame from a slow 360-degree pan of the site.

Report only what is visible in this frame:
- isCampsiteScene: true if the frame shows outdoor desert ground where people camped or could camp (sand, gravel, tyre tracks, fire pits, tents, vehicles, camp gear). false for indoor scenes, screens, close-ups with no ground, or anything that is clearly not a desert site.
- imageQuality: "good" if the ground is clearly visible; "fair" if glare, low light, motion blur or shadows hide part of it; "unusable" if you cannot judge the ground at all.
- litter: every piece of human-left rubbish on the ground, grouped by category with a count. Categories: plastic_bottle, plastic_bag, food_packaging, can, glass, cigarette, other. Do not count items that are clearly still in use (packed bags, closed coolers, gear being loaded) or natural objects (dry plants, stones, animal dung). If unsure whether something is litter, include it with a short description saying why it is uncertain.
- notes: one or two short sentences on anything that affected your judgement (harsh shadows, sun glare, sand covering objects).

Be literal and conservative. Do not guess about areas outside the frame.`;

export const FRAME_ANALYSIS_USER_TEXT = 'Analyse this campsite frame and return the JSON result.';
