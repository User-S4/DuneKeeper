import { DEV_SETTINGS_HEADER, encodeDevSettings, type Brand, type DevOptions, type LabAnalyzeInput, type LabProviderOption, type LabResult, type LngLat, type MySummary, type PoiView, type ProfileSettings, type RegionView, type VisionProviderId } from '@app/shared';
import { devSettings } from '../dev/settings';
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

/** Thrown when the server could not be reached or did not answer in time; always worth retrying. */
export class NetworkError extends Error {
  constructor(readonly code: 'timeout' | 'unreachable' | 'bad_response') {
    super(code);
  }
}

const BASE_TIMEOUT_MS = 20_000;
/** Extra time per 100 KB of request body, so a campsite scan on a slow link is not cut off. */
const PER_100KB_MS = 4_000;
const MAX_TIMEOUT_MS = 180_000;

/** Dev mode settings travel with every request; a production server ignores them. */
function devHeader(): Record<string, string> {
  const s = devSettings.get();
  return s ? { [DEV_SETTINGS_HEADER]: encodeDevSettings(s) } : {};
}

async function request<T>(path: string, init: RequestInit = {}, timeoutMs?: number): Promise<T> {
  const size = typeof init.body === 'string' ? init.body.length : 0;
  const timeout = timeoutMs ?? Math.min(MAX_TIMEOUT_MS, BASE_TIMEOUT_MS + Math.ceil(size / 100_000) * PER_100KB_MS);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      signal: AbortSignal.timeout(timeout),
      headers: { 'content-type': 'application/json', 'x-device-id': getDeviceId(), ...devHeader(), ...init.headers },
    });
  } catch (err) {
    // Without a timeout a stalled connection would hang forever and block the outbox behind it.
    throw new NetworkError(err instanceof DOMException && err.name === 'TimeoutError' ? 'timeout' : 'unreachable');
  }
  // A proxy, captive portal or tunnel warning page answers with HTML. Never mistake that for success.
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) throw new NetworkError('bad_response');
  const body = await res.json().catch(() => null);
  if (body === null) throw new NetworkError('bad_response');
  if (!res.ok) throw new ApiError(res.status, (body as { error?: string }).error ?? 'request_failed', body);
  return body as T;
}

export const apiGet = <T>(path: string) => request<T>(path);
export const apiPost = <T>(path: string, body: unknown) => request<T>(path, { method: 'POST', body: JSON.stringify(body) });

export interface RuntimeConfig {
  brand: Brand;
  /** The profile in effect: the server's, adjusted by this phone's dev mode settings. */
  profile: ProfileSettings;
  /** The server's own profile. */
  serverProfile: ProfileSettings;
  /** The server accepts dev mode (any profile but production). */
  devAllowed: boolean;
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
  config: () => request<Omit<RuntimeConfig, 'serverProfile'>>('/api/config'),
  devOptions: () => request<DevOptions>('/api/dev/options'),
  resolveRegion: (pt: LngLat | null) => request<RegionResolution>(pt ? `/api/regions/resolve?lat=${pt[1]}&lng=${pt[0]}` : '/api/regions/resolve'),
  pois: (regionId: string) => request<{ pois: PoiView[] }>(`${r(regionId)}/pois`),
  me: (regionId: string) => request<MySummary>(`${r(regionId)}/me`),
  claim: (regionId: string, rewardId: string) =>
    apiPost<{ code: string; id: string }>(`${r(regionId)}/claims`, { clientId: crypto.randomUUID(), rewardId }),
};

/* ------------------------------ staff ------------------------------ */

export const STAFF_TOKEN_KEY = 'staff-token';

function staffRequest<T>(path: string, init: RequestInit = {}, timeoutMs?: number): Promise<T> {
  const token = readLocal(STAFF_TOKEN_KEY);
  return request<T>(`/api/staff${path}`, { ...init, headers: token ? { authorization: `Bearer ${token}` } : {} }, timeoutMs);
}

/** A photo test waits on the vision model for every photo, so it gets a generous time limit. */
const LAB_TIMEOUT_MS = 5 * 60_000;

export const staffApi = {
  labProviders: () => staffRequest<{ providers: LabProviderOption[] }>('/lab/providers'),
  labAnalyze: (input: LabAnalyzeInput) => staffRequest<LabResult>('/lab/analyze', { method: 'POST', body: JSON.stringify(input) }, LAB_TIMEOUT_MS),
  authCheck: () => staffRequest<{ ok: boolean; open: boolean }>('/auth-check'),
  stats: (regionId: string) => staffRequest<StaffStats>(`/${encodeURIComponent(regionId)}/stats`),
  review: (regionId: string) => staffRequest<{ items: ReviewItem[] }>(`/${encodeURIComponent(regionId)}/review`),
  decide: (id: string, decision: 'approve' | 'needs_cleanup' | 'reject', note?: string) =>
    staffRequest<{ status: string }>(`/submissions/${id}/decision`, { method: 'POST', body: JSON.stringify({ decision, note }) }),
  redeem: (regionId: string, code: string) =>
    staffRequest<RedeemResult>(`/${encodeURIComponent(regionId)}/redeem`, { method: 'POST', body: JSON.stringify({ code }) }),
  communityPois: (regionId: string) => staffRequest<{ items: CommunityPoiRow[] }>(`/${encodeURIComponent(regionId)}/community-pois`),
  stationCodes: (regionId: string) =>
    staffRequest<{ items: Array<{ poiId: string; name: { en: string; [k: string]: string }; token: string; shortCode: string }> }>(`/${encodeURIComponent(regionId)}/station-codes`),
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
  /** How the scan went; null for scans from older app versions. */
  scan: import('@app/shared').ScanMeta | null;
  frames: Array<{ idx: number; heading: number | null; turnDeg?: number | null; bright?: boolean; src: string }>;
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
