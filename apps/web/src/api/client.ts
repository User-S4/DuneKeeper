import type { Brand, LngLat, MySummary, PoiView, ProfileSettings, RegionView, VisionProviderId } from '@app/shared';
import { getDeviceId, readLocal } from '../lib/storage';

const BASE = import.meta.env.VITE_API_BASE ?? '';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly body?: unknown,
  ) {
    super(`${status} ${code}`);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', 'x-device-id': getDeviceId(), ...init.headers },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (body as { error?: string }).error ?? 'request_failed', body);
  return body as T;
}

export const apiGet = <T>(path: string) => request<T>(path);
export const apiPost = <T>(path: string, body: unknown) => request<T>(path, { method: 'POST', body: JSON.stringify(body) });

export interface RuntimeConfig {
  brand: Brand;
  profile: ProfileSettings;
  vision: { provider: VisionProviderId; model: string };
}

export interface RegionResolution {
  region: RegionView | null;
  match: 'contains' | 'fallback-demo' | 'adhoc' | 'none';
}

const r = (regionId: string) => `/api/regions/${encodeURIComponent(regionId)}`;

export const paths = {
  reports: (regionId: string) => `${r(regionId)}/reports`,
  communityPois: (regionId: string) => `${r(regionId)}/pois`,
  refills: (regionId: string) => `${r(regionId)}/refills`,
  checkins: (regionId: string) => `${r(regionId)}/checkins`,
  submissions: (regionId: string) => `${r(regionId)}/submissions`,
};

export const api = {
  config: () => request<RuntimeConfig>('/api/config'),
  resolveRegion: (pt: LngLat | null) => request<RegionResolution>(pt ? `/api/regions/resolve?lat=${pt[1]}&lng=${pt[0]}` : '/api/regions/resolve'),
  pois: (regionId: string) => request<{ pois: PoiView[] }>(`${r(regionId)}/pois`),
  me: (regionId: string) => request<MySummary>(`${r(regionId)}/me`),
  claim: (regionId: string, rewardId: string) =>
    apiPost<{ code: string; id: string }>(`${r(regionId)}/claims`, { clientId: crypto.randomUUID(), rewardId }),
};

/* ------------------------------ staff ------------------------------ */

export const STAFF_TOKEN_KEY = 'staff-token';

function staffRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = readLocal(STAFF_TOKEN_KEY);
  return request<T>(`/api/staff${path}`, { ...init, headers: token ? { authorization: `Bearer ${token}` } : {} });
}

export const staffApi = {
  authCheck: () => staffRequest<{ ok: boolean; open: boolean }>('/auth-check'),
  stats: (regionId: string) => staffRequest<StaffStats>(`/${encodeURIComponent(regionId)}/stats`),
  review: (regionId: string) => staffRequest<{ items: ReviewItem[] }>(`/${encodeURIComponent(regionId)}/review`),
  decide: (id: string, decision: 'approve' | 'needs_cleanup' | 'reject', note?: string) =>
    staffRequest<{ status: string }>(`/submissions/${id}/decision`, { method: 'POST', body: JSON.stringify({ decision, note }) }),
  redeem: (regionId: string, code: string) =>
    staffRequest<RedeemResult>(`/${encodeURIComponent(regionId)}/redeem`, { method: 'POST', body: JSON.stringify({ code }) }),
  communityPois: (regionId: string) => staffRequest<{ items: CommunityPoiRow[] }>(`/${encodeURIComponent(regionId)}/community-pois`),
  stationCodes: (regionId: string) =>
    staffRequest<{ items: Array<{ poiId: string; name: { en: string; [k: string]: string }; token: string }> }>(`/${encodeURIComponent(regionId)}/station-codes`),
  setPoiHidden: (id: string, hidden: boolean) =>
    staffRequest<{ ok: boolean }>(`/community-pois/${encodeURIComponent(id)}/hidden`, { method: 'POST', body: JSON.stringify({ hidden }) }),
};

export interface StaffStats {
  region: Pick<RegionView, 'id' | 'name' | 'center' | 'defaultZoom' | 'boundary'>;
  totals: {
    bottlesSaved: number;
    refillsRejected: number;
    checkins: number;
    reports: number;
    submissions: Record<string, number>;
    verifiedCampsites: number;
    litterItemsFound: number;
    claims: number;
    claimsRedeemed: number;
  };
  daily: Array<{ date: string; bottlesSaved: number; verified: number; needsCleanup: number }>;
  hotspots: Array<{ location: [number, number]; weight: number; kind: 'campsite_litter' | 'bin_full' }>;
  stations: PoiView[];
}

export interface ReviewItem {
  id: string;
  receivedAt: string;
  reasons: string[];
  location: [number, number] | null;
  result: import('@app/shared').VerificationResult | null;
  frames: Array<{ idx: number; heading: number | null; src: string }>;
}

export interface RedeemResult {
  code: string;
  rewardId: string;
  title: { en: string; [k: string]: string };
  test: boolean;
  claimedAt: string;
  redeemedAt: string;
}

export interface CommunityPoiRow {
  id: string;
  regionId: string;
  type: string;
  name: string;
  lng: number;
  lat: number;
  createdAt: string;
  hidden: boolean;
}
