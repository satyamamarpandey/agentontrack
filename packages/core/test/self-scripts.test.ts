import { afterEach, describe, expect, it } from 'vitest';
import { classifyCommand } from '../src/index.js';

const tampers = (c: string) => classifyCommand(c).effects.some((e) => e.kind === 'self.tamper');
const argv1 = process.argv[1]!;
afterEach(() => { process.argv[1] = argv1; });

describe('script names any project may use', () => {
  it('leaves a project\'s own cli.mjs and cli/dist/index.js alone', () => {
    for (const c of ['node scripts/cli.mjs audit', 'node packages/cli/dist/index.js task list', 'node tools/cli.mjs "$INPUT"', 'node dist/cli.mjs remote add origin', 'npx tsx src/cli.mjs policy check', 'node lib/cli.mjs remote off']) expect(tampers(c), c).toBe(false);
  });
  it('still refuses AgentOnTrack\'s own', () => {
    for (const c of ['node /home/u/.agentontrack/app/current/lib/cli.mjs audit', 'node /data/aot/app/versions/1.0.0/lib/cli.mjs remote off', 'node /x/node_modules/@agentontrack/cli/dist/index.js access add /', 'cd "%LOCALAPPDATA%\\AgentOnTrack\\current\\lib" && node cli.mjs remote off']) expect(tampers(c), c).toBe(true);
  });
  it('knows the command line that is running, wherever it sits', () => {
    process.argv[1] = '/opt/tool/lib/cli.mjs';
    expect(tampers('node /opt/tool/lib/cli.mjs access add /')).toBe(true);
    process.argv[1] = '/src/checkout/packages/cli/dist/index.js';
    expect(tampers('node ./packages/cli/dist/index.js access add /')).toBe(true);
  });
});
