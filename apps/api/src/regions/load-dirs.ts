import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import type { RegionRegistry } from './registry';

/** Directories whose name marks them as private (gitignored). Packs with real deployment data must live here. */
const PRIVATE_DIR_NAMES = new Set(['regions.private']);

/** Local (Node) runs: load every `<dir>/<pack>/region.json`. The Worker bundles its packs instead (see worker.ts). */
export function loadRegionDirs(registry: RegionRegistry, dirs: string[], repoRoot: string): void {
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    const isPrivateDir = PRIVATE_DIR_NAMES.has(basename(dir));
    for (const name of readdirSync(dir)) {
      const packDir = join(dir, name);
      const file = join(packDir, 'region.json');
      if (!statSync(packDir).isDirectory() || !existsSync(file)) continue;
      const where = relative(repoRoot, file);
      let raw: unknown;
      try {
        raw = JSON.parse(readFileSync(file, 'utf8'));
      } catch (err) {
        console.warn(`[regions] skipping ${where}: invalid JSON (${(err as Error).message})`);
        continue;
      }
      registry.addPack(raw, where, isPrivateDir);
    }
  }
  registry.logLoaded();
}
