/**
 * Batch evaluation: run a folder of labelled photos through a vision provider and score the outcomes.
 *
 *   npm run eval -- [--dir eval-data] [--provider anthropic] [--model <id>] [--limit 20] [--out data/eval]
 *                   [--scene desert|outdoor|any] [--rpm 12]
 *
 * --scene uses dev mode's wider ground settings; --rpm caps model calls per minute (free tiers).
 *
 * Dataset layout (folder names are the expected outcome):
 *   eval-data/
 *     clean/           site-01.jpg        one photo = one case
 *     light_litter/    site-07/           a folder of photos = one multi-photo scan
 *     heavy_litter/
 *     not_campsite/
 *     unusable/
 */
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { EVAL_LABELS, LAB_MAX_FRAMES, SCENE_MODES, VISION_PROVIDER_IDS, isEvalLabel, type EvalLabel, type LabFrame, type SceneMode, type VisionProviderId } from '@app/shared';
import { createVisionProvider, frameInstructions, type VisionProvider } from '@app/vlm';
import { loadConfig } from '../src/config';
import { REPO_ROOT } from '../src/node-env';
import { actualLabel, renderReport, scoreEval, type EvalCase } from '../src/eval/score';
import { runLab } from '../src/verification/lab';

/** Same size and quality as frames captured by the app, so results match live scans. */
const MAX_EDGE = 1024;
const JPEG_QUALITY = 72;
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.tif', '.tiff']);
const CASE_CONCURRENCY = 2;

const { values: args } = parseArgs({
  options: {
    dir: { type: 'string', default: 'eval-data' },
    provider: { type: 'string' },
    model: { type: 'string' },
    limit: { type: 'string' },
    out: { type: 'string', default: 'data/eval' },
    scene: { type: 'string', default: 'desert' },
    rpm: { type: 'string' },
  },
});

interface CaseSpec {
  id: string;
  expected: EvalLabel;
  files: string[];
}

function listImages(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => IMAGE_EXT.has(extname(f).toLowerCase()))
    .sort()
    .map((f) => join(dir, f));
}

function findCases(root: string): CaseSpec[] {
  const cases: CaseSpec[] = [];
  for (const entry of readdirSync(root).sort()) {
    const labelDir = join(root, entry);
    if (!statSync(labelDir).isDirectory()) continue;
    if (!isEvalLabel(entry)) {
      console.warn(`[eval] skipping folder "${entry}": not one of ${EVAL_LABELS.join(', ')}`);
      continue;
    }
    for (const item of readdirSync(labelDir).sort()) {
      const p = join(labelDir, item);
      if (statSync(p).isDirectory()) {
        const files = listImages(p);
        if (files.length === 0) continue;
        if (files.length > LAB_MAX_FRAMES) console.warn(`[eval] ${relative(root, p)}: using the first ${LAB_MAX_FRAMES} of ${files.length} photos`);
        cases.push({ id: relative(root, p), expected: entry, files: files.slice(0, LAB_MAX_FRAMES) });
      } else if (IMAGE_EXT.has(extname(item).toLowerCase())) {
        cases.push({ id: relative(root, p), expected: entry, files: [p] });
      }
    }
  }
  return cases;
}

async function toFrame(file: string, root: string): Promise<LabFrame> {
  const buf = await sharp(file).rotate().resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: JPEG_QUALITY }).toBuffer();
  return { imageBase64: buf.toString('base64'), mimeType: 'image/jpeg', label: relative(root, file) };
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i] as T, i);
      }
    }),
  );
  return out;
}

async function main() {
  const config = loadConfig(process.env);
  const root = resolve(REPO_ROOT, args.dir!);
  if (!existsSync(root)) {
    console.error(`[eval] dataset folder not found: ${root}\nCreate it with sub-folders named ${EVAL_LABELS.join(', ')}.`);
    process.exit(1);
  }

  const providerId = (args.provider ?? config.vision.provider) as VisionProviderId;
  if (!(VISION_PROVIDER_IDS as readonly string[]).includes(providerId)) {
    console.error(`[eval] unknown provider "${providerId}". Use one of ${VISION_PROVIDER_IDS.join(', ')}.`);
    process.exit(1);
  }
  if (providerId !== 'mock' && !config.vision.apiKeys[providerId]) {
    console.error(`[eval] no API key for ${providerId} in .env.`);
    process.exit(1);
  }
  if (!(SCENE_MODES as readonly string[]).includes(args.scene!)) {
    console.error(`[eval] unknown scene "${args.scene}". Use one of ${SCENE_MODES.join(', ')}.`);
    process.exit(1);
  }
  const baseVision = await createVisionProvider({
    provider: providerId,
    model: args.model ?? (providerId === 'mock' ? undefined : (config.vision.models[providerId] ?? (providerId === config.vision.provider ? config.vision.model : undefined))),
    effort: config.vision.effort,
    apiKeys: config.vision.apiKeys,
    mock: { honourHints: false },
  });
  // Same instructions the app sends for this scene; calls spaced out when --rpm is set.
  const scene = args.scene as SceneMode;
  const instructions = scene === 'desert' ? undefined : frameInstructions(scene);
  const gapMs = args.rpm ? 60_000 / Number(args.rpm) : 0;
  let nextSlot = 0;
  const vision: VisionProvider = {
    id: baseVision.id,
    model: baseVision.model,
    async analyzeFrame(frame, opts) {
      if (gapMs) {
        const wait = Math.max(0, nextSlot - Date.now());
        nextSlot = Math.max(nextSlot, Date.now()) + gapMs;
        if (wait) await new Promise((r) => setTimeout(r, wait));
      }
      return baseVision.analyzeFrame({ ...frame, instructions }, opts);
    },
  };

  let specs = findCases(root);
  if (args.limit) specs = specs.slice(0, Number(args.limit));
  if (specs.length === 0) {
    console.error('[eval] no photos found.');
    process.exit(1);
  }
  if (vision.id === 'mock') console.warn('[eval] the mock provider ignores photo content; use --provider to evaluate a real model.');

  const startedAt = new Date().toISOString();
  console.log(`[eval] ${specs.length} case(s) with ${vision.id}/${vision.model}, scene ${scene}`);

  let done = 0;
  const cases: EvalCase[] = await mapLimit(specs, CASE_CONCURRENCY, async (spec) => {
    let c: EvalCase;
    try {
      const frames = await Promise.all(spec.files.map((f) => toFrame(f, root)));
      c = { id: spec.id, expected: spec.expected, result: await runLab(vision, frames, config.profile) };
    } catch (err) {
      c = { id: spec.id, expected: spec.expected, result: null, error: err instanceof Error ? err.message : String(err) };
    }
    done++;
    const actual = actualLabel(c);
    const mark = actual === null ? 'ERR ' : actual === c.expected ? ' ok ' : 'MISS';
    console.log(`  [${String(done).padStart(3)}/${specs.length}] ${mark} ${c.id}  expected=${c.expected} actual=${actual ?? c.error}`);
    return c;
  });

  const score = scoreEval(cases);
  const report = renderReport({ provider: vision.id, model: vision.model, dataset: relative(REPO_ROOT, root) || '.', startedAt, cases, score });

  const outDir = resolve(REPO_ROOT, args.out!);
  mkdirSync(outDir, { recursive: true });
  const stamp = startedAt.replace(/[:.]/g, '-');
  const base = join(outDir, `${stamp}-${vision.id}`);
  writeFileSync(`${base}.md`, report);
  writeFileSync(`${base}.json`, JSON.stringify({ provider: vision.id, model: vision.model, startedAt, score, cases }, null, 2));

  const pct = (v: number | null) => (v === null ? 'n/a' : `${Math.round(v * 100)}%`);
  console.log(`\n[eval] accuracy ${pct(score.accuracy)} (${score.correct}/${score.ran}), litter recall ${pct(score.litter.recall)}, ` + `${score.litter.missedLitter} littered passed as clean, ${score.errors} error(s)`);
  console.log(`[eval] report: ${relative(REPO_ROOT, base)}.md`);
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
