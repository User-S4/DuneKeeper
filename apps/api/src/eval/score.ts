import { EVAL_LABELS, outcomeLabel, type EvalLabel, type LabResult } from '@app/shared';

export interface EvalCase {
  /** Path of the photo or scan folder, relative to the dataset root. */
  id: string;
  expected: EvalLabel;
  result: LabResult | null;
  /** Set when the case could not be run at all (unreadable image, provider error). */
  error?: string;
}

export interface EvalScore {
  total: number;
  ran: number;
  errors: number;
  correct: number;
  accuracy: number | null;
  perLabel: Record<EvalLabel, { n: number; correct: number }>;
  /** confusion[expected][actual] = count */
  confusion: Record<EvalLabel, Record<EvalLabel, number>>;
  litter: {
    /** Littered sites (light or heavy) correctly flagged as needing cleanup. */
    truePositives: number;
    /** Littered sites that were passed as clean: the costliest mistake. */
    missedLitter: number;
    /** Clean sites wrongly flagged as littered. */
    falseAlarms: number;
    precision: number | null;
    recall: number | null;
  };
  meanSecondsPerCase: number | null;
}

const LITTERED: ReadonlySet<EvalLabel> = new Set(['light_litter', 'heavy_litter']);

const ratio = (a: number, b: number) => (b === 0 ? null : a / b);

export function actualLabel(c: EvalCase): EvalLabel | null {
  return c.result ? outcomeLabel(c.result.decision) : null;
}

export function scoreEval(cases: EvalCase[]): EvalScore {
  const perLabel = Object.fromEntries(EVAL_LABELS.map((l) => [l, { n: 0, correct: 0 }])) as EvalScore['perLabel'];
  const confusion = Object.fromEntries(EVAL_LABELS.map((e) => [e, Object.fromEntries(EVAL_LABELS.map((a) => [a, 0]))])) as EvalScore['confusion'];
  let ran = 0;
  let correct = 0;
  let tp = 0;
  let missed = 0;
  let falseAlarms = 0;
  let predictedPositive = 0;
  let actualPositive = 0;
  let seconds = 0;

  for (const c of cases) {
    const actual = actualLabel(c);
    if (actual === null) continue;
    ran++;
    seconds += (c.result?.elapsedMs ?? 0) / 1000;
    perLabel[c.expected].n++;
    confusion[c.expected][actual]++;
    if (actual === c.expected) {
      correct++;
      perLabel[c.expected].correct++;
    }
    const isLittered = LITTERED.has(c.expected);
    const flagged = LITTERED.has(actual);
    if (isLittered) actualPositive++;
    if (flagged) predictedPositive++;
    if (isLittered && flagged) tp++;
    if (isLittered && actual === 'clean') missed++;
    if (c.expected === 'clean' && flagged) falseAlarms++;
  }

  return {
    total: cases.length,
    ran,
    errors: cases.length - ran,
    correct,
    accuracy: ratio(correct, ran),
    perLabel,
    confusion,
    litter: {
      truePositives: tp,
      missedLitter: missed,
      falseAlarms,
      precision: ratio(tp, predictedPositive),
      recall: ratio(tp, actualPositive),
    },
    meanSecondsPerCase: ratio(seconds, ran),
  };
}

const pct = (v: number | null) => (v === null ? 'n/a' : `${Math.round(v * 100)}%`);

/** A Markdown report the team can read or paste into a discussion. */
export function renderReport(opts: { provider: string; model: string; dataset: string; startedAt: string; cases: EvalCase[]; score: EvalScore }): string {
  const { score, cases } = opts;
  const lines: string[] = [];
  lines.push(`# Vision evaluation: ${opts.provider} / ${opts.model}`, '');
  lines.push(`- Dataset: \`${opts.dataset}\``);
  lines.push(`- Run: ${opts.startedAt}`);
  lines.push(`- Cases: ${score.total} (${score.ran} ran, ${score.errors} could not run)`);
  lines.push(`- **Outcome accuracy: ${pct(score.accuracy)}** (${score.correct}/${score.ran})`);
  lines.push(
    `- Litter detection: recall ${pct(score.litter.recall)}, precision ${pct(score.litter.precision)}; ` +
      `**${score.litter.missedLitter} littered site(s) passed as clean**, ${score.litter.falseAlarms} clean site(s) flagged`,
  );
  if (score.meanSecondsPerCase !== null) lines.push(`- Mean time per case: ${score.meanSecondsPerCase.toFixed(1)} s`);
  lines.push('', '## Per label', '', '| Expected | Cases | Correct | Accuracy |', '|---|---:|---:|---:|');
  for (const l of EVAL_LABELS) {
    const p = score.perLabel[l];
    if (p.n) lines.push(`| ${l} | ${p.n} | ${p.correct} | ${pct(ratio(p.correct, p.n))} |`);
  }
  lines.push('', '## Confusion (rows: expected, columns: actual)', '', `| | ${EVAL_LABELS.join(' | ')} |`, `|---|${EVAL_LABELS.map(() => '---:').join('|')}|`);
  for (const e of EVAL_LABELS) {
    if (!score.perLabel[e].n) continue;
    lines.push(`| **${e}** | ${EVAL_LABELS.map((a) => score.confusion[e][a] || '·').join(' | ')} |`);
  }

  const misses = cases.filter((c) => c.result && actualLabel(c) !== c.expected);
  if (misses.length) {
    lines.push('', '## Mistakes', '');
    for (const c of misses) {
      const d = c.result!.decision;
      const litter = d.litter.map((l) => `${l.count}× ${l.category}`).join(', ') || 'none';
      lines.push(`### \`${c.id}\``, `Expected **${c.expected}**, got **${actualLabel(c)}** (${d.status}${d.rating ? `, ${d.rating}` : ''}; reasons: ${d.reasons.join(', ')}; litter: ${litter})`, '');
      for (const f of c.result!.frames) {
        const a = f.analysis;
        const name = f.label ?? `frame ${f.index + 1}`;
        if (!a) {
          lines.push(`- ${name}: analysis failed (${f.error ?? 'unknown'})`);
          continue;
        }
        const items = a.litter.map((l) => `${l.count}× ${l.category}${l.description ? ` (${l.description})` : ''}`).join(', ') || 'no litter';
        lines.push(`- ${name}: ${a.isCampsiteScene ? 'campsite' : 'not campsite'}, ${a.imageQuality}; ${items}. ${a.notes}`);
      }
      lines.push('');
    }
  }

  const failed = cases.filter((c) => !c.result);
  if (failed.length) {
    lines.push('', '## Could not run', '');
    for (const c of failed) lines.push(`- \`${c.id}\`: ${c.error ?? 'unknown error'}`);
  }
  return lines.join('\n') + '\n';
}
