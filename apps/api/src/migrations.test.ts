import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { DDL } from './db/schema';
import { REPO_ROOT } from './node-env';

const MIGRATIONS = join(REPO_ROOT, 'apps/api/migrations');

/** Tables with their columns, and index names: enough to tell two schemas apart. */
function shape(db: Database.Database) {
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).all() as Array<{ name: string }>;
  const indexes = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all();
  return {
    tables: Object.fromEntries(
      tables.map(({ name }) => [name, (db.prepare(`PRAGMA table_info(${name})`).all() as Array<{ name: string; type: string; notnull: number; pk: number }>).map((c) => `${c.name} ${c.type} ${c.notnull} ${c.pk}`)]),
    ),
    indexes,
  };
}

describe('D1 migrations', () => {
  it('build the same schema as the local database', () => {
    const fromMigrations = new Database(':memory:');
    for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
      fromMigrations.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
    }
    const local = new Database(':memory:');
    local.exec(DDL);
    expect(shape(fromMigrations)).toEqual(shape(local));
  });
});
