import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// docs/release/BINARY_README.md ships inside the release as README.md, so it must name the version being built.
const read = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');

describe('the README inside the release', () => {
  it('is titled with and installs the version of the program', () => {
    const version = /export const VERSION = '([^']+)'/.exec(read('packages/cli/src/self.ts'))?.[1];
    const readme = read('docs/release/BINARY_README.md');
    expect(version).toBeTruthy();
    expect(/^# AgentOnTrack (\S+)/.exec(readme)?.[1]).toBe(version);
    const installed = [...readme.matchAll(/(?:--version |AOT_VERSION = ')(\d[\w.-]*)/g)].map((m) => m[1]);
    expect(installed.length).toBeGreaterThanOrEqual(2);
    for (const v of installed) expect(v).toBe(version);
  });
});
