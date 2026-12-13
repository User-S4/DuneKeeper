import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Local (Node) runs only: the repo root, with the root .env loaded into process.env. */
export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const envFile = resolve(REPO_ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

export const fromRoot = (p: string) => resolve(REPO_ROOT, p);
