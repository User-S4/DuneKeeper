import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import * as schema from './schema';

/**
 * The database handle used everywhere in the API. It is either better-sqlite3 (local dev, tests)
 * or Cloudflare D1 (the deployed Worker). Every query is awaited, which works for both: awaiting
 * a better-sqlite3 result simply returns it.
 *
 * This module must not import better-sqlite3, so the Worker bundle stays free of native code.
 * The local driver lives in ./node.ts.
 */
export type Db = BaseSQLiteDatabase<'sync' | 'async', unknown, typeof schema>;

/** A built query (insert, update, delete) that has not been run yet. */
type Runnable = { run: () => unknown };

/**
 * Run several write queries all-or-nothing. D1 has no interactive transactions, so it uses a
 * batch; better-sqlite3 runs them in a transaction.
 */
export async function atomic(db: Db, queries: Runnable[]): Promise<void> {
  if (queries.length === 0) return;
  const maybeBatch = (db as unknown as { batch?: (q: unknown[]) => Promise<unknown> }).batch;
  if (typeof maybeBatch === 'function') {
    await maybeBatch.call(db, queries);
    return;
  }
  (db as unknown as { transaction: (fn: () => void) => void }).transaction(() => {
    for (const q of queries) q.run();
  });
}

/** Rows changed by a run(), for both drivers (better-sqlite3: `changes`; D1: `meta.changes`). */
export function changes(result: unknown): number {
  const r = result as { changes?: number; meta?: { changes?: number } } | undefined;
  return r?.changes ?? r?.meta?.changes ?? 0;
}

export { schema };
