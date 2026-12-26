// `access` and `remote` against temporary folders: the home, Claude's settings and the start-at-login folders are all injected.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { accessCommand, remoteCommand, type RemoteContext } from '../src/remote-cmds.js';

let dir: string; let folder: string; let out: string[]; let codex: string[][]; let answer: boolean; let tty: boolean;
let c: RemoteContext;

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'aot-remote-')));
  folder = join(dir, 'work'); mkdirSync(folder); mkdirSync(join(dir, 'home'));
  out = []; codex = []; answer = true; tty = true; process.exitCode = 0;
  let roots: { id: string; path: string; addedAt: string }[] = [];
  c = {
    home: join(dir, 'home'), platform: 'linux', claudeDir: join(dir, 'claude'), node: 'node', cli: 'cli', projects: [],
    dirs: { startup: join(dir, 's'), launchAgents: join(dir, 'l'), autostart: join(dir, 'a'), home: join(dir, 'home') },
    access: {
      loadAccess: () => ({ roots, maxRuns: 4 }),
      addRoot: (path) => roots.find((r) => r.path === path) ?? (roots.push({ id: `root_${roots.length}`, path, addedAt: 'now' }), roots.at(-1)!),
      removeRoot: (id) => { roots = roots.filter((r) => r.id !== id); return true; },
      blockedReason: () => null,
    },
    installed: () => true,
    codex: (args) => { codex.push(args); return { ok: true, output: '' }; },
    requireTty: () => { if (!tty) throw new Error('needs an interactive terminal'); },
    ask: async () => answer,
    print: (s) => out.push(s),
  };
});
afterEach(() => { process.exitCode = 0; rmSync(dir, { recursive: true, force: true }); });

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const entry = () => join(dir, 'a', 'agentontrack.desktop');

describe('access and remote', () => {
  it('changes nothing without a terminal', async () => {
    tty = false;
    for (const run of [() => accessCommand('add', folder, c), () => accessCommand('remove', folder, c), () => remoteCommand('setup', undefined, folder, c), () => remoteCommand('off', undefined, undefined, c), () => remoteCommand('providers', undefined, undefined, c)]) {
      await expect(run()).rejects.toThrow(/terminal/);
    }
    expect(c.access.loadAccess().roots).toEqual([]);
    expect(existsSync(entry())).toBe(false);
  });

  it('changes nothing on "no"', async () => {
    answer = false;
    await remoteCommand('setup', undefined, folder, c);
    expect(process.exitCode).toBe(3);
    expect(out.join('\n')).toContain(folder);
    expect(c.access.loadAccess().roots).toEqual([]);
    expect(existsSync(entry())).toBe(false);
    expect(existsSync(join(c.home, 'settings.json'))).toBe(false);
  });

  it('adds, lists and removes a folder', async () => {
    await accessCommand('add', folder, c);
    await accessCommand('list', undefined, c);
    expect(out.join('\n')).toContain(`root_0  ${folder}`);
    await accessCommand('remove', 'root_0', c);
    expect(c.access.loadAccess().roots).toEqual([]);
    await expect(accessCommand('add', join(dir, 'missing'), c)).rejects.toThrow(/No such folder/);
  });

  it('sets up, reports and undoes, keeping other settings and folders', async () => {
    writeFileSync(join(c.home, 'settings.json'), '{"keepTranscripts":true}');
    const earlier = join(dir, 'earlier'); mkdirSync(earlier);
    await accessCommand('add', earlier, c);
    await remoteCommand('setup', undefined, folder, c);
    expect(json(join(c.home, 'settings.json'))).toEqual({ keepTranscripts: true, allowMobileExecution: true });
    expect(readFileSync(entry(), 'utf8')).toContain('--no-project');
    out.length = 0;
    await remoteCommand('status', undefined, undefined, c);
    expect(out.join('\n')).toMatch(/Phones may start agents: on\nStart at login: on .*\nKeep awake while the dashboard runs: on/);
    await remoteCommand('off', undefined, undefined, c);
    expect(c.access.loadAccess().roots.map((r) => r.path)).toEqual([earlier]);
    expect(json(join(c.home, 'settings.json')).allowMobileExecution).toBe(false);
    expect(json(join(c.home, 'remote-setup.json')).keepAwake).toBe(false);
    expect(existsSync(entry())).toBe(false);
  });

  it('says that start at login is not tested on Linux, in setup and in status, and not elsewhere', async () => {
    await remoteCommand('setup', undefined, folder, c);
    expect(out.at(-1)).toContain('NOT TESTED on Linux');
    out.length = 0;
    await remoteCommand('status', undefined, undefined, c);
    expect(out.join('\n')).toContain('may not start');
    out.length = 0;
    c.platform = 'darwin';
    await remoteCommand('setup', undefined, folder, c);
    await remoteCommand('status', undefined, undefined, c);
    expect(out.join('\n')).not.toContain('NOT TESTED on Linux');
  });

  it('turns provider remote control on and back to what it was', async () => {
    const file = join(c.claudeDir, 'settings.json');
    mkdirSync(c.claudeDir);
    writeFileSync(file, '{"model":"x","remoteControlAtStartup":false}');
    await remoteCommand('providers', undefined, undefined, c);
    expect(json(file)).toEqual({ model: 'x', remoteControlAtStartup: true });
    expect(codex).toEqual([['app-server', 'daemon', 'enable-remote-control']]);
    await remoteCommand('providers', 'off', undefined, c);
    expect(json(file)).toEqual({ model: 'x', remoteControlAtStartup: false });
    expect(codex.at(-1)).toEqual(['app-server', 'daemon', 'disable-remote-control']);
  });

  it('keeps what was written while a question was open', async () => {
    const claude = join(c.claudeDir, 'settings.json');
    const own = join(c.home, 'settings.json');
    mkdirSync(c.claudeDir);
    writeFileSync(claude, '{}');
    writeFileSync(own, '{"unattended":true}');
    /** The file is rewritten by someone else before the answer arrives. */
    const meanwhile = (file: string, value: unknown) => { c.ask = async () => { writeFileSync(file, JSON.stringify(value)); return true; }; };
    meanwhile(claude, { permissions: { deny: ['x'] } });
    await remoteCommand('providers', undefined, undefined, c);
    expect(json(claude)).toEqual({ permissions: { deny: ['x'] }, remoteControlAtStartup: true });
    meanwhile(claude, { hooks: {}, remoteControlAtStartup: true });
    await remoteCommand('providers', 'off', undefined, c);
    expect(json(claude)).toEqual({ hooks: {} });
    meanwhile(own, { unattended: true, keepTranscripts: true });
    await remoteCommand('setup', undefined, folder, c);
    expect(json(own)).toEqual({ unattended: true, keepTranscripts: true, allowMobileExecution: true });
    meanwhile(own, { allowMobileExecution: true }); // the unattended grant is revoked
    await remoteCommand('off', undefined, undefined, c);
    expect(json(own)).toEqual({ allowMobileExecution: false });
  });

  it('leaves a value changed during the "providers off" question', async () => {
    const claude = join(c.claudeDir, 'settings.json');
    await remoteCommand('providers', undefined, undefined, c);
    c.ask = async () => { writeFileSync(claude, '{"remoteControlAtStartup":false}'); return true; };
    await remoteCommand('providers', 'off', undefined, c);
    expect(json(claude)).toEqual({ remoteControlAtStartup: false });
  });

  it('does not overwrite a settings file it cannot read', async () => {
    mkdirSync(c.claudeDir);
    writeFileSync(join(c.claudeDir, 'settings.json'), '{ // mine');
    await expect(remoteCommand('providers', undefined, undefined, c)).rejects.toThrow(/not changed/);
    expect(readFileSync(join(c.claudeDir, 'settings.json'), 'utf8')).toBe('{ // mine');
    expect(codex).toEqual([]);
  });
});
