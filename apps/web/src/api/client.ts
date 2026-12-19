import { DEV_SETTINGS_HEADER, DEV_TOKEN_HEADER, encodeDevSettings, type AdminPoint, type AdminPointInput, type AdminSettings, type AdminSettingsInput, type AdminState, type AreaInput, type Brand, type CamelSighting, type DevLock, type DevOptions, type DevSettings, type LabAnalyzeInput, type LabProviderOption, type LabResult, type LngLat, type MySummary, type PoiView, type ProfileSettings, type PublicSettings, type RegionView, type StaffCamelInput, type StaffCamelSighting, type VisionProviderId } from '@app/shared';
import { devSettings } from '../dev/settings';
import { getDeviceId } from '../lib/storage';
import { readPassword } from '../lib/passwords';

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

/** The mode and dev settings travel with every request, with the password in dev mode; a production server ignores them. */
function devHeaders(s: DevSettings): Record<string, string> {
  return { [DEV_SETTINGS_HEADER]: encodeDevSettings(s), ...(s.mode === 'dev' && devSettings.token() ? { [DEV_TOKEN_HEADER]: devSettings.token() } : {}) };
}

async function request<T>(path: string, init: RequestInit = {}, timeoutMs?: number, dev: DevSettings = devSettings.get()): Promise<T> {
  const size = typeof init.body === 'string' ? init.body.length : 0;
  const timeout = timeoutMs ?? Math.min(MAX_TIMEOUT_MS, BASE_TIMEOUT_MS + Math.ceil(size / 100_000) * PER_100KB_MS);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      signal: AbortSignal.timeout(timeout),
      headers: { 'content-type': 'application/json', 'x-device-id': getDeviceId(dev.mode), ...devHeaders(dev), ...init.headers },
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
/** `dev`: the mode something was recorded in, when that can differ from the current one. */
export const apiPost = <T>(path: string, body: unknown, dev?: DevSettings) => request<T>(path, { method: 'POST', body: JSON.stringify(body) }, undefined, dev);

export interface RuntimeConfig {
  brand: Brand;
  /** The profile in effect: the server's, adjusted by this phone's dev mode settings. */
  profile: ProfileSettings;
  /** The server's own profile. */
  serverProfile: ProfileSettings;
  /** Settings from the dashboard that phones need (missing in a copy cached by an older version). */
  settings?: PublicSettings;
  /** The server accepts dev mode (any profile but production). */
  devAllowed: boolean;
  devLock?: DevLock;
  /** People outside every area get a temporary test area. */
  testAreas?: boolean;
  vision: { provider: VisionProviderId; model: string };
}

/** What the server sends; the phone works out the rest. */
export type ServerConfig = Omit<RuntimeConfig, 'serverProfile'>;

export interface RegionResolution {
  region: RegionView | null;
  /** 'unknown': no signal, and this place is not saved on the phone. */
  match: 'contains' | 'fallback-demo' | 'adhoc' | 'none' | 'unknown';
}

export interface OfflineAreas {
  areas: Array<{ region: RegionView; pois: PoiView[]; camels: CamelSighting[] }>;
}

const r = (regionId: string) => `/api/regions/${encodeURIComponent(regionId)}`;

export const paths = {
  reports: (regionId: string) => `${r(regionId)}/reports`,
  communityPois: (regionId: string) => `${r(regionId)}/pois`,
  refills: (regionId: string) => `${r(regionId)}/refills`,
  checkins: (regionId: string) => `${r(regionId)}/checkins`,
  submissions: (regionId: string) => `${r(regionId)}/submissions`,
  camels: (regionId: string) => `${r(regionId)}/camels`,
};

export const api = {
  config: () => request<ServerConfig>('/api/config'),
  devOptions: () => request<DevOptions>('/api/dev/options'),
  /** Fails with 401 when the password is wrong. */
  checkDevToken: (token: string) => request<DevOptions>('/api/dev/options', { headers: { [DEV_TOKEN_HEADER]: token } }),
  offlineAreas: () => request<OfflineAreas>('/api/regions/offline'),
  resolveRegion: (pt: LngLat | null) => request<RegionResolution>(pt ? `/api/regions/resolve?lat=${pt[1]}&lng=${pt[0]}` : '/api/regions/resolve', {}, 10_000),
  pois: (regionId: string) => request<{ pois: PoiView[] }>(`${r(regionId)}/pois`),
  camels: (regionId: string) => request<{ camels: CamelSighting[] }>(paths.camels(regionId)),
  me: (regionId: string) => request<MySummary>(`${r(regionId)}/me`),
  claim: (regionId: string, rewardId: string) =>
    apiPost<{ code: string; id: string }>(`${r(regionId)}/claims`, { clientId: crypto.randomUUID(), rewardId }),
};

/* ------------------------------ staff ------------------------------ */

export const STAFF_TOKEN_KEY = 'staff-token';

function staffRequest<T>(path: string, init: RequestInit = {}, timeoutMs?: number): Promise<T> {
  const token = readPassword(STAFF_TOKEN_KEY);
  return request<T>(`/api/staff${path}`, { ...init, headers: token ? { authorization: `Bearer ${token}` } : {} }, timeoutMs);
}

/** A photo test waits on the vision model for every photo, so it gets a generous time limit. */
const LAB_TIMEOUT_MS = 5 * 60_000;

export const staffApi = {
  labProviders: () => staffRequest<{ providers: LabProviderOption[] }>('/lab/providers'),
  labAnalyze: (input: LabAnalyzeInput) => staffRequest<LabResult>('/lab/analyze', { method: 'POST', body: JSON.stringify(input) }, LAB_TIMEOUT_MS),
  authCheck: () => staffRequest<{ ok: boolean; open: boolean; viewOnly?: boolean }>('/auth-check'),
  /** Checks a password before it is saved (the mode screen). */
  checkToken: (token: string) => request<{ ok: boolean; open: boolean; viewOnly?: boolean }>('/api/staff/auth-check', { headers: token ? { authorization: `Bearer ${token}` } : {} }),
  stats: (regionId: string) => staffRequest<StaffStats>(`/${encodeURIComponent(regionId)}/stats`),
  review: (regionId: string) => staffRequest<{ items: ReviewItem[] }>(`/${encodeURIComponent(regionId)}/review`),
  decide: (id: string, decision: 'approve' | 'needs_cleanup' | 'reject', note?: string) =>
    staffRequest<{ status: string }>(`/submissions/${id}/decision`, { method: 'POST', body: JSON.stringify({ decision, note }) }),
  redeem: (regionId: string, code: string) =>
    staffRequest<RedeemResult>(`/${encodeURIComponent(regionId)}/redeem`, { method: 'POST', body: JSON.stringify({ code }) }),
  setPoiHidden: (id: string, hidden: boolean) =>
    staffRequest<{ ok: boolean }>(`/community-pois/${encodeURIComponent(id)}/hidden`, { method: 'POST', body: JSON.stringify({ hidden }) }),
};

const areaPath = (areaId: string) => `/admin/areas/${encodeURIComponent(areaId)}`;
const send = <T>(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) => staffRequest<T>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

/** Dashboard management: areas, points and codes, settings. */
export const adminApi = {
  state: () => staffRequest<AdminState>('/admin/state'),
  saveSettings: (s: AdminSettingsInput) => send<{ settings: AdminSettings }>('PUT', '/admin/settings', s),
  saveArea: (id: string | null, a: AreaInput) => send<{ id: string }>(id ? 'PUT' : 'POST', id ? areaPath(id) : '/admin/areas', a),
  deleteArea: (id: string) => send<unknown>('DELETE', areaPath(id)),
  points: (areaId: string) => staffRequest<AreaPoints>(`${areaPath(areaId)}/points`),
  savePoint: (areaId: string, id: string | null, p: AdminPointInput) => send<{ id: string }>(id ? 'PUT' : 'POST', `${areaPath(areaId)}/points${id ? `/${encodeURIComponent(id)}` : ''}`, p),
  importPoints: (areaId: string, points: AdminPointInput[]) => send<{ added: number }>('POST', `${areaPath(areaId)}/points/import`, { points }),
  deletePoint: (areaId: string, id: string) => send<unknown>('DELETE', `${areaPath(areaId)}/points/${encodeURIComponent(id)}`),
  deleteVisitorPoint: (areaId: string, id: string) => send<unknown>('DELETE', `${areaPath(areaId)}/visitor-points/${encodeURIComponent(id)}`),
  adoptPoint: (areaId: string, id: string) => send<{ id: string }>('POST', `${areaPath(areaId)}/visitor-points/${encodeURIComponent(id)}/adopt`),
  camels: (areaId: string) => staffRequest<{ camels: StaffCamelSighting[]; more: boolean }>(`${areaPath(areaId)}/camels`),
  addCamels: (areaId: string, s: StaffCamelInput) => send<{ id: string }>('POST', `${areaPath(areaId)}/camels`, s),
  deleteCamels: (areaId: string, id: string) => send<unknown>('DELETE', `${areaPath(areaId)}/camels/${encodeURIComponent(id)}`),
};

export interface AreaPoints {
  points: AdminPoint[];
  /** Shipped with the app: read-only. */
  builtIn: AdminPoint[];
  /** Added by campers or testers; "active" = shown on the map. */
  visitors: AdminPoint[];
}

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
  /** Camel sightings still on campers' map, at their exact positions, and how many were near litter. */
  camels: { days: number; nearLitter: number; sightings: Array<Pick<StaffCamelSighting, 'location' | 'seenAt' | 'nearLitter'>> };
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
