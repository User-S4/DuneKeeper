#!/usr/bin/env node
// Scans project files for words listed in the local, gitignored `.leakwords.local`.
// Ignored paths mirror .gitignore so only files that would be published are checked.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const listPath = join(root, '.leakwords.local');

if (!existsSync(listPath)) {
  console.log('No .leakwords.local found - nothing to check.');
  process.exit(0);
}

const words = readFileSync(listPath, 'utf8')
  .split('\n')
  .map((l) => l.trim().toLowerCase())
  .filter((l) => l && !l.startsWith('#'));

const IGNORED_DIRS = new Set(['node_modules', 'dist', 'dev-dist', '.wrangler', 'coverage', 'data', 'regions.private', 'private-docs', '.git', '.vscode', '.idea']);
const IGNORED_FILES = new Set(['.leakwords.local', '.env', 'package-lock.json']);
const BINARY_EXT = /\.(png|jpe?g|webp|gif|ico|pmtiles|db|woff2?|ttf)$/i;

const hits = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (!IGNORED_DIRS.has(name)) walk(full);
      continue;
    }
    if (IGNORED_FILES.has(name) || (name.startsWith('.env.') && name !== '.env.example') || BINARY_EXT.test(name)) continue;
    const lines = readFileSync(full, 'utf8').split('\n');
    lines.forEach((line, i) => {
      const lower = line.toLowerCase();
      for (const w of words) {
        if (lower.includes(w)) hits.push(`${relative(root, full)}:${i + 1}  [${w}]`);
      }
    });
  }
}

walk(root);

if (hits.length) {
  console.error(`Found ${hits.length} deny-listed term(s):\n` + hits.join('\n'));
  process.exit(1);
}
console.log(`OK - no deny-listed terms found (${words.length} terms checked).`);
