import type { AdminRewardInput } from '@app/shared';

type Cost = Required<AdminRewardInput['cost']>;

/** Ready-made conditions for a reward. Anything else is set by hand. */
export const PRESET_CONDITIONS: Cost[] = [
  { bottlesSaved: 5, cleanCampsites: 0 },
  { bottlesSaved: 10, cleanCampsites: 0 },
  { bottlesSaved: 25, cleanCampsites: 0 },
  { bottlesSaved: 0, cleanCampsites: 1 },
  { bottlesSaved: 0, cleanCampsites: 3 },
  { bottlesSaved: 5, cleanCampsites: 1 },
];

export const presetOf = (c: Cost) => PRESET_CONDITIONS.findIndex((p) => p.bottlesSaved === c.bottlesSaved && p.cleanCampsites === c.cleanCampsites);

/** What a new area starts with: badges only. Prizes are added once someone provides them. */
export const STARTER_REWARDS: AdminRewardInput[] = [
  { kind: 'badge', title: { en: 'First Refill', ar: 'أول تعبئة' }, cost: { bottlesSaved: 1, cleanCampsites: 0 } },
  { kind: 'badge', title: { en: '5 Bottles Saved', ar: 'توفير 5 قوارير' }, cost: { bottlesSaved: 5, cleanCampsites: 0 } },
  { kind: 'badge', title: { en: '25 Bottles Saved', ar: 'توفير 25 قارورة' }, cost: { bottlesSaved: 25, cleanCampsites: 0 } },
  { kind: 'badge', title: { en: 'Camel Guardian', ar: 'حارس الإبل' }, cost: { bottlesSaved: 0, cleanCampsites: 1 } },
  { kind: 'badge', title: { en: 'Desert Guardian', ar: 'حارس الصحراء' }, cost: { bottlesSaved: 0, cleanCampsites: 3 } },
];
