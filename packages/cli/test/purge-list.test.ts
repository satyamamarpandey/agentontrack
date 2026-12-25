// "Delete all data" has to mean all of it: every name the code writes in the home folder must be on the list --purge deletes.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { DATA_FILES, DATA_FOLDERS } from '../src/self.js';

const PACKAGES = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const sources = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : []; });

it('--purge names everything the code writes in the home folder', () => {
  const written = new Set<string>();
  for (const pkg of ['core', 'adapters', 'companion', 'cli', 'mcp-server', 'remote']) {
    for (const f of sources(join(PACKAGES, pkg, 'src'))) for (const m of readFileSync(f, 'utf8').matchAll(/agentontrackHome\(\), '([^']+)'/g)) written.add(m[1]!);
  }
  written.delete('app'); // the program itself, removed by every uninstall
  expect(written.size).toBeGreaterThan(5);
  expect([...written].filter((n) => ![...DATA_FILES, ...DATA_FOLDERS].includes(n))).toEqual([]);
});
