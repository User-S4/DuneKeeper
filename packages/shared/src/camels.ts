import { z } from 'zod';
import { haversineMeters, type LngLat } from './geo';

/*
 * Camel sightings: campers say where they saw camels, so the map can show where the animals and
 * litter meet. Sightings come from where people are, so they say nothing about places nobody visits.
 */

/** Roughly how many camels. Never added up: several people may report the same herd. */
export const HERD_SIZES = ['1', '2-5', '6-10', '10+'] as const;
export type HerdSize = (typeof HERD_SIZES)[number];

export const NEAR_LITTER = ['yes', 'no', 'unsure'] as const;
export type NearLitter = (typeof NEAR_LITTER)[number];

/** How many days a sighting stays on the map. The dashboard's "Show camel sightings for" setting replaces it. */
export const CAMEL_DAYS_SHOWN = 14;
/** Full colour for this many days, then gradually lighter. */
export const CAMEL_FULL_COLOUR_DAYS = 2;
/** How visible a sighting still is on its last day. */
export const CAMEL_MIN_OPACITY = 0.3;
/** Sightings one phone can report within 24 hours. */
export const CAMEL_DAILY_CAP = 10;
/** One phone waits this long before reporting camels at the same place again. The dashboard can change it; 0 = no wait. */
export const CAMEL_WAIT_MINUTES = 60;
/** Closer than this counts as the same place. */
export const CAMEL_SAME_PLACE_M = 500;
/** Campers see positions rounded to squares of this size: a sighting is made where someone is camping. */
export const CAMEL_SPOT_M = 250;
/** A sighting this close to a litter hotspot counts as near litter in the dashboard. */
export const CAMEL_LITTER_M = 500;

const LngLatSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

export const CamelSightingInputSchema = z.object({
  clientId: z.string().uuid(),
  herd: z.enum(HERD_SIZES),
  nearLitter: z.enum(NEAR_LITTER).optional(),
  location: LngLatSchema,
  accuracy: z.number().nonnegative().optional(),
  /** When the camels were seen, by the phone's clock. */
  seenAt: z.string().datetime(),
});
export type CamelSightingInput = z.infer<typeof CamelSightingInputSchema>;

/** Added in the dashboard, at any place and time. */
export const StaffCamelInputSchema = CamelSightingInputSchema.omit({ clientId: true, accuracy: true });
export type StaffCamelInput = z.infer<typeof StaffCamelInputSchema>;

/** What the server answers to a reported sighting. */
export interface CamelSightingResponse {
  stored: boolean;
  reason?: 'daily_cap' | 'too_soon';
}

/** A sighting as the app's map shows it. */
export interface CamelSighting {
  id: string;
  herd: HerdSize;
  nearLitter?: NearLitter;
  /** Rounded: see `publicSpot`. */
  location: LngLat;
  seenAt: string;
  /** Still on this phone, waiting for signal. */
  waiting?: boolean;
}

/** A sighting as staff see it, at its exact position. */
export interface StaffCamelSighting extends Omit<CamelSighting, 'waiting'> {
  receivedAt: string;
  /** Added in the dashboard. */
  byStaff: boolean;
  /** Reported in dev mode: campers don't see it. */
  tester: boolean;
  /** An example from a demo area's file: shown, but cannot be deleted. */
  demo?: boolean;
}

const DAY_MS = 86_400_000;

export const camelDays = (s: { camelDays?: number } | null | undefined): number => s?.camelDays ?? CAMEL_DAYS_SHOWN;

export const camelWaitMinutes = (s: { camelWaitMinutes?: number } | null | undefined): number => s?.camelWaitMinutes ?? CAMEL_WAIT_MINUTES;

/** An earlier sighting by the same phone, close enough in place and time to be the same camels again. */
export function recentSameCamels<T extends { location: LngLat; seenAt: string }>(mine: T[], at: LngLat, when: number, waitMinutes: number): T | undefined {
  return mine.find((s) => Math.abs(when - new Date(s.seenAt).getTime()) < waitMinutes * 60_000 && haversineMeters(s.location, at) <= CAMEL_SAME_PLACE_M);
}

/** Seen on or after this moment = still on the map. */
export const camelsSince = (days: number, now = Date.now()): string => new Date(now - days * DAY_MS).toISOString();

/** 1 for the first days, then evenly down to the minimum on the last day shown. */
export function camelOpacity(seenAt: string, days: number, now = Date.now()): number {
  const age = (now - new Date(seenAt).getTime()) / DAY_MS;
  if (age <= CAMEL_FULL_COLOUR_DAYS || days <= CAMEL_FULL_COLOUR_DAYS) return 1;
  const faded = Math.min(1, (age - CAMEL_FULL_COLOUR_DAYS) / (days - CAMEL_FULL_COLOUR_DAYS));
  return 1 - faded * (1 - CAMEL_MIN_OPACITY);
}

/** The middle of the square a position falls in, so the map never shows exactly where someone camps. */
export function publicSpot([lng, lat]: LngLat): LngLat {
  const step = CAMEL_SPOT_M / 111_320;
  const middle = (v: number, size: number) => (Math.floor(v / size) + 0.5) * size;
  const y = middle(lat, step);
  const x = middle(lng, step / Math.max(0.01, Math.cos((y * Math.PI) / 180)));
  return [Number(x.toFixed(5)), Number(y.toFixed(5))];
}
