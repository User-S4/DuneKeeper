import type { SceneMode } from '@app/shared';

/** What counts as a judgeable site for each scene setting (dev mode can widen it for testing). */
const SCENE_RULES: Record<SceneMode, { intro: string; scene: string }> = {
  desert: {
    intro: 'You are checking one photo taken by a camper who is leaving a desert campsite.',
    scene:
      'isCampsiteScene: true if the frame shows outdoor desert ground where people camped or could camp (sand, gravel, tyre tracks, fire pits, tents, vehicles, camp gear). false for indoor scenes, screens, close-ups with no ground, or anything that is clearly not a desert site.',
  },
  outdoor: {
    intro: 'You are checking one photo taken by someone who is leaving an outdoor site (a campsite, beach, park or picnic spot).',
    scene:
      'isCampsiteScene: true if the frame shows outdoor ground of any kind (sand, beach, grass, soil, gravel, rock, paving). false for indoor scenes, screens, or close-ups with no ground.',
  },
  any: {
    intro: 'You are checking one photo taken by someone who is leaving a place, indoors or outdoors (this is a test setting).',
    scene:
      'isCampsiteScene: true if the frame shows any ground or floor, indoors or outdoors (sand, grass, carpet, tiles, a floor, a road). false only for screens or close-ups with no ground or floor.',
  },
};

/** Instructions for one scene, plus any extra text from dev mode. Shared by every provider so results stay comparable. */
export function frameInstructions(scene: SceneMode = 'desert', extra?: string): string {
  const r = SCENE_RULES[scene];
  const base = `${r.intro} The photo is a frame from a slow 360-degree pan of the site.

Report only what is visible in this frame:
- ${r.scene}
- imageQuality: "good" if the ground is clearly visible; "fair" if glare, low light, motion blur or shadows hide part of it; "unusable" if you cannot judge the ground at all.
- litter: every piece of human-left rubbish on the ground, grouped by category with a count. Search the ground in strips from the nearest edge of the photo to the farthest. Small items count as much as large ones: bottle caps, cigarette ends, paper and plastic scraps, pens, wrappers, can tabs, straws, cable ties. They may be only a few pixels wide: look for flat or strong colour, white, shine, straight edges or print that the stones, twigs and shells around them do not have. Categories: plastic_bottle, plastic_bag, food_packaging, can, glass, cigarette, other. Do not count items that are clearly still in use (packed bags, closed coolers, gear being loaded) or natural objects (dry plants, stones, animal dung). If something looks human-made but you are not sure, include it with a short description saying why it is uncertain. Leave out tiny dark specks that could just as well be a stone, twig or shell.
- notes: one or two short sentences on anything that affected your judgement (harsh shadows, sun glare, sand covering objects).

Be literal and conservative. Do not guess about areas outside the frame.`;
  const more = extra?.trim();
  return more ? `${base}\n\nAdditional instructions:\n${more}` : base;
}

/** The production instructions (desert campsites). */
export const FRAME_ANALYSIS_INSTRUCTIONS = frameInstructions('desert');

export const FRAME_ANALYSIS_USER_TEXT = 'Analyse this campsite frame and return the JSON result.';
