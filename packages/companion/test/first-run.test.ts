import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startCompanion, terminalRequestText, type Companion } from '../src/index.js';
import { snapshotOf } from '../src/remote-actions.js';
import { Project, registerProject } from '@agentontrack/core';

const SITE = 'https://pandeysatyam.com';
let dir: string;
let open: Companion[] = [];
const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, AGENTONTRACK_HOME: process.env.AGENTONTRACK_HOME };
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'aot-first-')); process.env.AGENTONTRACK_HOME = join(dir, 'data'); mkdirSync(join(dir, 'me')); mkdirSync(join(dir, 'repo')); });
afterEach(async () => {
  for (const c of open.splice(0)) await c.close();
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** A companion paired from the site, as a first-time user has it. */
const start = async (root: string) => {
  const codes: { code: string; action: string }[] = [];
  const c = await startCompanion({ root, uiDir: join(dir, 'ui'), allowedOrigins: [SITE], onTerminalChallenge: (code, action) => codes.push({ code, action }) });
  open.push(c);
  const base = c.url.slice(0, -1);
  const pr = await (await fetch(`${base}/api/pair`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json' }, body: JSON.stringify({ code: c.newPairingCode() }) })).json();
  const call = (path: string, body?: object) => fetch(`${base}${path}`, { method: body ? 'POST' : 'GET', headers: { origin: SITE, authorization: `Bearer ${pr.token}`, 'x-agentontrack-csrf': pr.csrf, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { call, codes };
};

describe('a first run', () => {
  it('started in the home folder, adds no project and still works', async () => {
    process.env.HOME = process.env.USERPROFILE = join(dir, 'me');
    const { call } = await start(join(dir, 'me'));
    expect(await (await call('/api/projects')).json()).toEqual([]);
    expect((await call('/api/remote/status')).status).toBe(200);
    expect((await call('/api/challenge', {})).status).toBe(200);
  });

  it('prepares for a phone without a code, and the link code never shows the password but is tied to it', async () => {
    const { call, codes } = await start(join(dir, 'repo'));
    expect((await call('/api/remote/prepare', {})).status).toBe(200);
    expect(codes).toHaveLength(0);
    expect((await (await call('/api/remote/status')).json()).allowMobileExecution).toBe(false);
    const link = { uid: 'owner1', computerUid: 'pc1', email: 'pc@example.com', password: 'sup3r-secret-pw', firebase: { apiKey: 'k', projectId: 'p' } };
    const first = await (await call('/api/remote/link', link)).json();
    expect(codes).toHaveLength(1);
    for (const shown of [first.action, codes[0]!.action]) {
      expect(shown).toMatch(/^link this computer to the account whose id starts with owner1 in the Firebase project p,/);
      expect(shown).not.toContain('sup3r-secret-pw');
      expect(shown).toContain('(hidden)');
    }
    const other = await call('/api/remote/link', { ...link, password: 'another-password', challengeId: first.challengeId, confirm: codes[0]!.code });
    expect(other.status).toBe(403);
  });

  it('asks in words, names the project only where there is one', () => {
    expect(terminalRequestText('/api/settings/mobile-execution', { allow: true }, 'repo')).toBe('let phones start agents on this computer:\n  allow: true');
    expect(terminalRequestText('/api/remote/unlink', {}, 'repo')).toBe('unlink this computer and remove every phone');
    expect(terminalRequestText('/api/runs', { prompt: 'x' }, 'repo')).toBe('start an agent in project repo:\n  prompt: "x"');
  });

  it('sends a phone a short answer whole', () => {
    mkdirSync(join(dir, 'data'), { recursive: true });
    const entry = registerProject(join(dir, 'repo'));
    const p = new Project(entry.root);
    const answer = 'a'.repeat(700);
    const s = snapshotOf(entry, p, { isRunning: () => false, recentRuns: () => [{ id: 'run_1', status: 'finished', started: 0, events: [answer] }] } as never);
    expect(s.runs[0]!.tail).toEqual([answer]);
    p.close();
  });
});
