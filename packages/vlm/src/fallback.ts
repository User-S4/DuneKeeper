import type { FrameAnalysis } from '@app/shared';
import type { AnalyzeOptions, FrameInput, VisionProvider } from './types';

/**
 * Tries the primary provider first and, if that call fails for any reason (outage, rate limit,
 * refusal, invalid output), sends the same frame to the backup provider. Reports itself as the
 * primary, so results and the config endpoint stay keyed to the provider normally in charge.
 */
export class FallbackVisionProvider implements VisionProvider {
  readonly id: VisionProvider['id'];
  readonly model: string;

  constructor(
    readonly primary: VisionProvider,
    readonly backup: VisionProvider,
    private readonly log: (msg: string) => void = (m) => console.warn(m),
  ) {
    this.id = primary.id;
    this.model = primary.model;
  }

  async analyzeFrame(frame: FrameInput, opts?: AnalyzeOptions): Promise<FrameAnalysis> {
    try {
      return await this.primary.analyzeFrame(frame, opts);
    } catch (err) {
      // The caller's time limit has run out: the backup would fail at once, so don't try it.
      if (opts?.signal?.aborted) throw err;
      const why = err instanceof Error ? err.message.slice(0, 160) : String(err);
      this.log(`[vision] ${this.primary.id} failed (${why}); using backup ${this.backup.id}/${this.backup.model}`);
      return this.backup.analyzeFrame(frame, opts);
    }
  }
}
