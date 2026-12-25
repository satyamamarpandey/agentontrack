// The first agent check after a start must not hold up the rest of the page: a newly paired browser asks for agents and projects together.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { startCompanion, type Companion } from '../src/index.js';

let dir: string; let c: Companion; let origin: string;
const savedPath = process.env.PATH;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'aot-probe-'));
  process.env.AGENTONTRACK_HOME = join(dir, 'home');
  const bin = join(dir, 'bin'); const root = join(dir, 'repo');
  mkdirSync(bin); mkdirSync(root);
  // A "claude" that takes two seconds to answer, as a real one can on a busy computer.
  const slow = join(dir, 'slow.mjs');
  writeFileSync(slow, `setTimeout(() => console.log(process.argv.includes('auth') ? '{"loggedIn":true,"authMethod":"claude.ai"}' : '9.9.9 (fake)'), 2000);\n`);
  if (process.platform === 'win32') writeFileSync(join(bin, 'claude.cmd'), `@"${process.execPath}" "${slow}" %*\r\n`);
  else { writeFileSync(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${slow}" "$@"\n`); chmodSync(join(bin, 'claude'), 0o755); }
  process.env.PATH = `${bin}${delimiter}${savedPath}`;
  c = await startCompanion({ root, uiDir: join(dir, 'ui') });
  origin = c.url.slice(0, -1);
});
afterEach(async () => { process.env.PATH = savedPath; await c.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

it('answers other requests while the first agent check is still running, then reports what it found', async () => {
  const r = await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: c.newPairingCode() }) });
  const headers = { cookie: r.headers.get('set-cookie')!.split(';')[0]!, 'x-agentontrack-csrf': (await r.json()).csrf as string };
  let agentsDone = false;
  const agents = fetch(`${origin}/api/runtimes`, { headers }).then(async (x) => { agentsDone = true; return x.json(); });
  await new Promise((ok) => setTimeout(ok, 300));
  expect((await fetch(`${origin}/api/projects`, { headers })).status).toBe(200);
  expect(agentsDone).toBe(false);
  expect((await agents).find((x: any) => x.id === 'claude-code')).toMatchObject({ installed: true, authenticated: true });
}, 30_000);
