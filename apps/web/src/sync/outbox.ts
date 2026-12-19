import { openDB, type IDBPDatabase } from 'idb';
import { GUEST_PHOTO_GAP_MS, type CampsiteSubmissionInput, type DevSettings, type SubmissionStartResponse } from '@app/shared';
import { ApiError, NetworkError, apiPost } from '../api/client';
import { devSettings } from '../dev/settings';
import { BlurUnavailableError, blurPeople, needsBlurBeforeUpload } from '../privacy/blur';

export type OutboxKind = 'poi_report' | 'community_poi' | 'refill' | 'checkin' | 'submission' | 'camel_sighting';

export interface OutboxItem {
  /** The client id inside the body, so replays are de-duplicated server side. */
  id: string;
  kind: OutboxKind;
  regionId: string;
  path: string;
  body: unknown;
  createdAt: string;
  attempts: number;
  state: 'pending' | 'failed';
  lastError?: string;
  /** The mode and settings it was recorded in: it may be sent after the app has switched mode. */
  dev?: DevSettings;
}

export interface SyncResult {
  item: OutboxItem;
  ok: boolean;
  response?: unknown;
  error?: string;
}

type Listener = () => void;
type ResultListener = (r: SyncResult) => void;

const DB_NAME = 'outbox';
const STORE = 'items';
/** Errors that will never succeed on retry: the item is parked as failed for the user to see. */
const PERMANENT_STATUSES = new Set([400, 401, 403, 404, 409, 413, 422]);
/** Recorded in dev mode, whose password has run out since: waits until it is entered again. */
const NEEDS_PASSWORD = 'dev_password';
/** Another guest's scan is being checked: the free AI plan takes one at a time. */
const BUSY = 'guest_busy';
const BUSY_RETRY_MS = 15_000;
const RETRY_BASE_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;
const PERIODIC_MS = 30_000;
/** How long a form waits for the server before it says "saved" instead of "sent". */
const OUTCOME_WAIT_MS = 4_000;

let dbPromise: Promise<IDBPDatabase> | null = null;
/** Used when IndexedDB is unavailable (some private modes): the queue then lasts for this session only. */
let memoryFallback: Map<string, OutboxItem> | null = null;

async function handle(): Promise<IDBPDatabase | null> {
  if (memoryFallback) return null;
  try {
    dbPromise ??= openDB(DB_NAME, 1, {
      upgrade(d) {
        d.createObjectStore(STORE, { keyPath: 'id' });
      },
    });
    return await dbPromise;
  } catch {
    memoryFallback = new Map();
    return null;
  }
}

async function all(): Promise<OutboxItem[]> {
  const h = await handle();
  const items: OutboxItem[] = h ? await h.getAll(STORE) : [...memoryFallback!.values()];
  return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function put(item: OutboxItem): Promise<void> {
  const h = await handle();
  if (h) await h.put(STORE, item);
  else memoryFallback!.set(item.id, item);
}

async function remove(id: string): Promise<void> {
  const h = await handle();
  if (h) await h.delete(STORE, id);
  else memoryFallback!.delete(id);
}

const OPEN = new Set(['queued', 'processing']);

/**
 * Upload a campsite scan: first its details (the server runs the hard rules on those), then each
 * photo in its own request. Small requests survive a weak signal, and the server checks each photo
 * as it arrives. Safe to repeat after an interruption: the server says which photos it already has.
 */
async function uploadScan(item: OutboxItem, onProgress: (done: number, total: number) => void, pause: (() => Promise<void>) | null): Promise<SubmissionStartResponse> {
  const { frames, ...rest } = item.body as CampsiteSubmissionInput;
  // Dev mode can switch the blur off (e.g. to check what the AI sees); it is on otherwise.
  const blur = rest.dev?.mode !== 'dev' || rest.dev.blurPeople !== false;
  const start = await apiPost<SubmissionStartResponse>(item.path, { ...rest, frames: frames.map(({ imageBase64: _image, ...meta }) => meta) }, item.dev);
  // Already decided, e.g. rejected on the details alone: no photos to send.
  if (!OPEN.has(start.status)) return start;
  const have = new Set(start.received);
  onProgress(have.size, frames.length);
  for (const [i, frame] of frames.entries()) {
    if (have.has(i)) continue;
    // Photos are normally blurred on the review screen. Any that weren't (the blur couldn't load
    // then) are blurred here; if it still can't load, the upload waits rather than send them unblurred.
    let body = frame;
    if (needsBlurBeforeUpload(frame, blur)) {
      const blurred = await blurPeople(frame.imageBase64, frame.mimeType);
      if (blurred.regions === null) throw new BlurUnavailableError();
      body = { ...frame, imageBase64: blurred.base64, mimeType: blurred.regions ? 'image/jpeg' : frame.mimeType, blurredRegions: blurred.regions };
    }
    const r = await apiPost<{ stored: boolean; status: string }>(`${item.path}/${start.id}/frames/${i}`, body, item.dev);
    have.add(i);
    onProgress(have.size, frames.length);
    if (!OPEN.has(r.status)) break;
    if (pause && have.size < frames.length) await pause();
  }
  return start;
}

/**
 * Durable queue of writes. Everything the camper does offline (reports, refills, check-ins,
 * campsite scans) goes here first and is sent in order when the network allows.
 * iOS Safari has no Background Sync API, so syncing runs on app start, on `online`,
 * when the app becomes visible again, and periodically while open.
 */
class Outbox {
  private items: OutboxItem[] = [];
  private listeners = new Set<Listener>();
  private resultListeners = new Set<ResultListener>();
  private running = false;
  /** Set when sync() is called while a run is in progress, so items queued meanwhile go out in the same run. */
  private again = false;
  private retryTimer: number | null = null;
  private failures = 0;
  /** Photos sent so far for scans being uploaded, by outbox item id. */
  private uploadProgress = new Map<string, { done: number; total: number }>();
  lastSyncAt: string | null = null;
  started = false;

  start(): void {
    if (this.started) return;
    this.started = true;
    void this.reload().then(() => this.sync());
    window.addEventListener('online', () => void this.sync());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.sync();
    });
    window.setInterval(() => void this.sync(), PERIODIC_MS);
    devSettings.subscribe(() => {
      if (this.items.some((i) => i.lastError === NEEDS_PASSWORD) && !devSettings.needsPassword()) void this.sync();
    });
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onResult(fn: ResultListener): () => void {
    this.resultListeners.add(fn);
    return () => this.resultListeners.delete(fn);
  }

  /**
   * What became of an item that was just queued: 'sent' only once the server has answered. A phone
   * with a very weak signal still counts as online, so `navigator.onLine` alone can't tell.
   */
  outcome(id: string): Promise<'sent' | 'waiting' | 'refused'> {
    if (!navigator.onLine) return Promise.resolve('waiting');
    return new Promise((resolve) => {
      const finish = (o: 'sent' | 'waiting' | 'refused') => {
        window.clearTimeout(timer);
        offResult();
        offChange();
        resolve(o);
      };
      const offResult = this.onResult((r) => {
        if (r.item.id !== id) return;
        // The server can also answer that it did not keep it (camels reported twice).
        const kept = r.ok && (r.response as { stored?: boolean } | null)?.stored !== false;
        finish(kept ? 'sent' : 'refused');
      });
      // Tried and not delivered: no need to wait any longer.
      const offChange = this.subscribe(() => {
        if (this.items.some((i) => i.id === id && i.state === 'pending' && i.attempts > 0)) finish('waiting');
      });
      const timer = window.setTimeout(() => finish('waiting'), OUTCOME_WAIT_MS);
    });
  }

  snapshot(): OutboxItem[] {
    return this.items;
  }

  /** How far a scan upload has got, while it is being sent. */
  progress(id: string): { done: number; total: number } | undefined {
    return this.uploadProgress.get(id);
  }

  private emit() {
    this.items = [...this.items];
    for (const l of this.listeners) l();
  }

  private async reload() {
    this.items = await all();
    this.emit();
  }

  async enqueue<B extends { clientId: string }>(kind: OutboxKind, regionId: string, path: string, body: B): Promise<OutboxItem> {
    const item: OutboxItem = { id: body.clientId, kind, regionId, path, body, createdAt: new Date().toISOString(), attempts: 0, state: 'pending', dev: devSettings.get() };
    await put(item);
    await this.reload();
    void this.sync();
    return item;
  }

  async discard(id: string): Promise<void> {
    await remove(id);
    await this.reload();
  }

  async retry(id: string): Promise<void> {
    const item = this.items.find((i) => i.id === id);
    if (!item) return;
    await put({ ...item, state: 'pending', lastError: undefined });
    await this.reload();
    void this.sync();
  }

  async sync(): Promise<void> {
    if (!navigator.onLine) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    try {
      let blocked = false;
      do {
        this.again = false;
        blocked = await this.drain();
      } while (this.again && !blocked);
      this.lastSyncAt = new Date().toISOString();
    } finally {
      this.running = false;
      await this.reload();
    }
  }

  /** Sends pending items oldest first. Returns true when a transient failure stopped the run. */
  private async drain(): Promise<boolean> {
    for (const item of await all()) {
      if (item.state !== 'pending') continue;
      // Sent without the password, the server would judge it by production rules and could refuse it for good.
      if (item.dev?.mode === 'dev' && devSettings.needsPassword()) {
        if (item.lastError !== NEEDS_PASSWORD) await put({ ...item, lastError: NEEDS_PASSWORD });
        continue;
      }
      try {
        const response =
          item.kind === 'submission'
            ? await uploadScan(item, (done, total) => {
                this.uploadProgress.set(item.id, { done, total });
                this.emit();
              }, this.isSlow(item) ? () => this.pauseForFreePlan() : null)
            : await apiPost(item.path, item.body, item.dev);
        this.uploadProgress.delete(item.id);
        await remove(item.id);
        this.failures = 0;
        this.notifyResult({ item, ok: true, response });
      } catch (err) {
        if (err instanceof ApiError && PERMANENT_STATUSES.has(err.status)) {
          await put({ ...item, state: 'failed', attempts: item.attempts + 1, lastError: err.code });
          this.notifyResult({ item, ok: false, error: err.code });
          continue;
        }
        // Network or server trouble: keep the order, stop here and retry later.
        const code =
          err instanceof NetworkError || err instanceof BlurUnavailableError || (err instanceof ApiError && err.code === BUSY) ? err.code : err instanceof ApiError ? `server_${err.status}` : 'unreachable';
        await put({ ...item, attempts: item.attempts + 1, lastError: code });
        this.failures++;
        const delay = code === BUSY ? BUSY_RETRY_MS : Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (this.failures - 1));
        this.retryTimer = window.setTimeout(() => void this.sync(), delay);
        await this.reload();
        return true;
      }
      await this.reload();
    }
    return false;
  }

  /** A guest's scan with the real AI is sent slowly, to stay within the free plan. */
  isSlow(item: OutboxItem): boolean {
    return item.kind === 'submission' && item.dev?.mode === 'dev' && devSettings.viewOnly() && item.dev.primary?.provider !== 'mock';
  }

  /** Waits between two photos of such a scan, and lets a refill or report made meanwhile go first. */
  private async pauseForFreePlan(): Promise<void> {
    await new Promise((r) => window.setTimeout(r, GUEST_PHOTO_GAP_MS));
    for (const item of await all()) {
      if (item.kind === 'submission' || item.state !== 'pending' || item.attempts > 0) continue;
      try {
        const response = await apiPost(item.path, item.body, item.dev);
        await remove(item.id);
        this.notifyResult({ item, ok: true, response });
        await this.reload();
      } catch {
        // Left for the normal run, which knows what to do with each kind of failure.
        return;
      }
    }
  }

  private notifyResult(r: SyncResult) {
    for (const l of this.resultListeners) l(r);
  }
}

export const outbox = new Outbox();
