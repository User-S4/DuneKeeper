import { describe, expect, it } from 'vitest';
import { MockVisionProvider, VisionOutputError, toFrameAnalysis } from './index';

const frame = (data: string) => ({ imageBase64: data, mimeType: 'image/jpeg' as const });

describe('MockVisionProvider', () => {
  it('is deterministic for the same bytes', async () => {
    const p = new MockVisionProvider({ latencyMs: 0 });
    const a = await p.analyzeFrame(frame('abc123'));
    const b = await p.analyzeFrame(frame('abc123'));
    expect(a).toEqual(b);
  });

  it('honours scenario hints only when enabled', async () => {
    const withHints = new MockVisionProvider({ latencyMs: 0, honourHints: true });
    const heavy = await withHints.analyzeFrame({ ...frame('x'), simScenario: 'heavy_litter' });
    expect(heavy.litter.length).toBeGreaterThan(0);

    const noHints = new MockVisionProvider({ latencyMs: 0, honourHints: false });
    const a = await noHints.analyzeFrame({ ...frame('x'), simScenario: 'heavy_litter' });
    const b = await noHints.analyzeFrame(frame('x'));
    expect(a).toEqual(b);
  });
});

describe('toFrameAnalysis', () => {
  it('drops zero counts and empty descriptions', () => {
    const out = toFrameAnalysis(
      {
        isCampsiteScene: true,
        imageQuality: 'good',
        litter: [
          { category: 'can', count: 0, description: '' },
          { category: 'plastic_bag', count: 2, description: '' },
        ],
        notes: 'ok',
      },
      'anthropic',
    );
    expect(out.litter).toEqual([{ category: 'plastic_bag', count: 2, description: undefined }]);
  });

  it('rejects malformed output', () => {
    expect(() => toFrameAnalysis({ isCampsiteScene: 'yes' }, 'openai')).toThrow(VisionOutputError);
  });
});
