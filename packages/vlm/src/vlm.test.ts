import { describe, expect, it, vi } from 'vitest';
import { FallbackVisionProvider, MockVisionProvider, VisionOutputError, toFrameAnalysis } from './index';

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

describe('FallbackVisionProvider', () => {
  const frame = { imageBase64: 'AAAA', mimeType: 'image/jpeg' as const };
  const ok = { isCampsiteScene: true, imageQuality: 'good' as const, litter: [], notes: '' };
  const provider = (id: 'gemini' | 'anthropic', impl: () => Promise<typeof ok>) => ({ id, model: `${id}-m`, analyzeFrame: vi.fn(impl) });

  it('uses the primary when it answers', async () => {
    const primary = provider('gemini', async () => ok);
    const backup = provider('anthropic', async () => ok);
    const fb = new FallbackVisionProvider(primary, backup, () => {});
    await expect(fb.analyzeFrame(frame)).resolves.toEqual(ok);
    expect(backup.analyzeFrame).not.toHaveBeenCalled();
    expect(fb.id).toBe('gemini');
  });

  it('sends the frame to the backup when the primary fails', async () => {
    const primary = provider('gemini', async () => {
      throw new Error('503 overloaded');
    });
    const backup = provider('anthropic', async () => ok);
    const logs: string[] = [];
    const fb = new FallbackVisionProvider(primary, backup, (m) => logs.push(m));
    await expect(fb.analyzeFrame(frame)).resolves.toEqual(ok);
    expect(backup.analyzeFrame).toHaveBeenCalledOnce();
    expect(logs[0]).toContain('backup anthropic');
  });

  it('does not try the backup once the time limit has run out', async () => {
    const ctrl = new AbortController();
    const primary = provider('gemini', async () => {
      ctrl.abort();
      throw new Error('aborted');
    });
    const backup = provider('anthropic', async () => ok);
    const fb = new FallbackVisionProvider(primary, backup, () => {});
    await expect(fb.analyzeFrame(frame, { signal: ctrl.signal })).rejects.toThrow('aborted');
    expect(backup.analyzeFrame).not.toHaveBeenCalled();
  });
});
