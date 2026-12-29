// `agentontrack start` against temporary folders: no dashboard is started and no browser is opened.
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lockDashboard } from '../src/dashboard-lock.js';
import { browserUrl, pairLink, prepareStart, SITE_DASHBOARD, startMessage, suggestFolder, type StartContext } from '../src/start.js';

let dir: string; let user: string; let out: string[]; let opened: string[]; let asked: string[]; let typed: string; let yes: boolean;
let c: StartContext;

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'aot-start-')));
  user = join(dir, 'user'); mkdirSync(user); mkdirSync(join(dir, 'home'));
  out = []; opened = []; asked = []; typed = ''; yes = true; process.exitCode = 0;
  const roots: { id: string; path: string; addedAt: string }[] = [];
  c = {
    home: join(dir, 'home'), platform: 'linux', claudeDir: join(dir, 'claude'), node: 'node', cli: 'cli', projects: [],
    dirs: { startup: join(dir, 's'), launchAgents: join(dir, 'l'), autostart: join(dir, 'a'), home: join(dir, 'home') },
    access: {
      loadAccess: () => ({ roots, maxRuns: 4 }),
      addRoot: (path) => (roots.push({ id: `root_${roots.length}`, path, addedAt: 'now' }), roots.at(-1)!),
      removeRoot: () => true,
      blockedReason: () => null,
    },
    installed: () => false, codex: () => ({ ok: true, output: '' }),
    requireTty: () => {}, ask: async (q) => { asked.push(q); return yes; }, print: (s) => out.push(s),
    cwd: user, userHome: user, askText: async (q) => { asked.push(q); return typed; }, open: (u) => opened.push(u),
    unsuitable: (p) => (p === user || resolve(p, '..') === p ? 'no' : null),
  };
});
afterEach(() => { process.exitCode = 0; rmSync(dir, { recursive: true, force: true }); });

describe('agentontrack start', () => {
  it('suggests a project folder, never the home folder or a drive', () => {
    expect(suggestFolder(c)).toBe(join(user, 'Projects'));
    mkdirSync(join(user, 'code'));
    expect(suggestFolder(c)).toBe(join(user, 'code'));
    const repo = join(user, 'app'); mkdirSync(join(repo, '.git'), { recursive: true });
    expect(suggestFolder({ ...c, cwd: repo })).toBe(repo);
    mkdirSync(join(user, '.git'));
    expect(suggestFolder(c)).toBe(join(user, 'code'));
  });

  it('the first time, asks for the folder, shows the remote setup plan and runs only after a yes', async () => {
    expect(await prepareStart(c)).toEqual({ run: true, root: null });
    expect(asked[0]).toContain(join(user, 'Projects'));
    expect(asked[1]).toContain('Create it?');
    expect(asked[2]).toBe('Do this? [y/N] ');
    expect(out.join('\n')).toContain(`Give phones this folder: ${join(user, 'Projects')}`);
    expect(out.join('\n')).not.toContain('To start it now');
    expect(c.access.loadAccess().roots.map((r) => r.path)).toEqual([join(user, 'Projects')]);
    // Later runs just start.
    asked.length = 0;
    expect((await prepareStart(c)).run).toBe(true);
    expect(asked).toEqual([]);
  });

  it('does not create a folder that could not be given to a phone', async () => {
    c.access.blockedReason = () => 'That is a system folder';
    await expect(prepareStart(c)).rejects.toThrow(/system folder/);
    expect(existsSync(join(user, 'Projects'))).toBe(false);
  });

  it('a "no" to the plan grants nothing and starts nothing', async () => {
    typed = join(dir, 'user');
    yes = false;
    expect((await prepareStart(c)).run).toBe(false);
    expect(process.exitCode).toBe(3);
    expect(c.access.loadAccess().roots).toEqual([]);
    expect(existsSync(join(c.home, 'settings.json'))).toBe(false);
  });

  it('opens only a code project the person is standing in', async () => {
    const repo = join(user, 'app'); mkdirSync(join(repo, '.git'), { recursive: true });
    expect(await prepareStart({ ...c, cwd: repo })).toEqual({ run: true, root: repo });
    expect((await prepareStart(c)).root).toBeNull();
  });

  it('with a dashboard already running, says so and opens the site', async () => {
    c.access.addRoot(user);
    const lock = lockDashboard(c.home) as { release: () => void };
    try {
      expect((await prepareStart(c)).run).toBe(false);
      expect(out.join('\n')).toContain('already running');
      expect(opened).toEqual([SITE_DASHBOARD]);
    } finally { lock.release(); }
  });

  it('puts the pairing code after #, where the web server does not get it', () => {
    expect(pairLink('ABCD2345')).toBe('https://pandeysatyam.com/agentontrack/dashboard/#pair=ABCD2345');
  });

  it('gives the code to the browser only on Windows, and always prints the local address', () => {
    expect(browserUrl('ABCD2345', 'win32')).toBe(pairLink('ABCD2345'));
    for (const p of ['darwin', 'linux'] as const) {
      expect(browserUrl('ABCD2345', p)).toBe(SITE_DASHBOARD);
      const text = startMessage('ABCD2345', 'http://127.0.0.1:47631/', p);
      expect(text).not.toContain('#pair=');
      expect(text).toContain('type the pairing code');
      expect(text).toContain('http://127.0.0.1:47631/');
    }
  });

  it('refuses without a terminal (built CLI)', () => {
    const r = spawnSync(process.execPath, [resolve('packages/cli/dist/index.js'), 'start'], { cwd: dir, encoding: 'utf8', input: '\ny\n', env: { ...process.env, AGENTONTRACK_HOME: c.home } });
    expect(r.status).toBe(3);
    expect(r.stderr).toContain('interactive terminal');
    expect(existsSync(join(c.home, 'access.json'))).toBe(false);
  });

  it('checking agent versions prints no DEP0190 warning (built CLI)', () => {
    const r = spawnSync(process.execPath, [resolve('packages/cli/dist/index.js'), 'agents', 'list'], { cwd: dir, encoding: 'utf8', env: { ...process.env, AGENTONTRACK_HOME: c.home } });
    expect(r.status).toBe(0);
    expect(r.stderr).not.toContain('DEP0190');
  });
});
