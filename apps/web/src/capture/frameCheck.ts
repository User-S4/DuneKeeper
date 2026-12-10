import type { FrameQuality } from '@app/shared';

/** Long edge of the greyscale copy used for the checks. Large enough to see motion blur, small enough to run every frame. */
const SAMPLE_EDGE = 160;
const CLIP_LUMA = 250;

/**
 * Measures sharpness, brightness and movement of the live camera image on a small greyscale copy.
 * Runs on every animation frame during a guided scan, so it avoids allocations in the hot path.
 */
export class FrameChecker {
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D | null = null;
  private luma: Float32Array | null = null;
  private prev: Float32Array | null = null;

  measure(source: CanvasImageSource, srcW: number, srcH: number): FrameQuality | null {
    if (!srcW || !srcH) return null;
    const scale = SAMPLE_EDGE / Math.max(srcW, srcH);
    const w = Math.max(8, Math.round(srcW * scale));
    const h = Math.max(8, Math.round(srcH * scale));
    if (this.canvas.width !== w || this.canvas.height !== h || !this.ctx) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      this.luma = new Float32Array(w * h);
      this.prev = null;
    }
    const ctx = this.ctx;
    if (!ctx || !this.luma) return null;
    ctx.drawImage(source, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;

    const luma = this.luma;
    let sum = 0;
    let clipped = 0;
    for (let i = 0, j = 0; j < luma.length; i += 4, j++) {
      const y = 0.299 * (px[i] as number) + 0.587 * (px[i + 1] as number) + 0.114 * (px[i + 2] as number);
      luma[j] = y;
      sum += y;
      if (y >= CLIP_LUMA) clipped++;
    }

    // Variance of the 4-neighbour Laplacian over the interior.
    let lapSum = 0;
    let lapSq = 0;
    let n = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const l = 4 * (luma[i] as number) - (luma[i - 1] as number) - (luma[i + 1] as number) - (luma[i - w] as number) - (luma[i + w] as number);
        lapSum += l;
        lapSq += l * l;
        n++;
      }
    }
    const lapMean = n ? lapSum / n : 0;
    const sharpness = n ? lapSq / n - lapMean * lapMean : 0;

    let motion: number | null = null;
    if (this.prev && this.prev.length === luma.length) {
      let diff = 0;
      for (let j = 0; j < luma.length; j++) diff += Math.abs((luma[j] as number) - (this.prev[j] as number));
      motion = diff / luma.length;
      this.prev.set(luma);
    } else {
      this.prev = new Float32Array(luma);
    }

    return { sharpness, meanLuma: sum / luma.length, clipped: clipped / luma.length, motion };
  }

  reset(): void {
    this.prev = null;
  }
}
