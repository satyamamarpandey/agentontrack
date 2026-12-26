// `self uninstall` undoes provider remote control. Every folder is temporary, and no program is started: both ways of starting one are replaced.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lockDashboard } from '../src/dashboard-lock.js';
import { runSelf } from '../src/self.js';

const codex = vi.hoisted(() => ({ calls: [] as string[][], status: 0 }));
vi.mock('node:child_process', async (original) => ({ ...(await original<object>()), spawnSync: () => ({ status: 0, stdout: '', stderr: '' }) }));
vi.mock('../src/spawn-agent.js', () => ({ spawnAgent: (_: string, args: string[]) => { codex.calls.push(args); return { status: codex.status, stdout: '', stderr: 'no daemon' }; } }));

let dir: string; let said: string[];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aot-uninstall-'));
  for (const n of ['HOME', 'USERPROFILE', 'APPDATA', 'XDG_CONFIG_HOME']) vi.stubEnv(n, join(dir, 'user'));
  vi.stubEnv('AGENTONTRACK_HOME', join(dir, 'home'));
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(dir, 'claude'));
  vi.stubEnv('AOT_LAUNCHER', 'cmd');
  mkdirSync(join(dir, 'home', 'app'), { recursive: true });
  mkdirSync(join(dir, 'claude'));
  codex.calls = []; codex.status = 0; said = [];
  vi.spyOn(console, 'log').mockImplementation((s) => { said.push(String(s)); });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }); });

const claude = () => join(dir, 'claude', 'settings.json');
const record = () => join(dir, 'home', 'remote-setup.json');
const uninstall = (purge: boolean) => runSelf('uninstall', { opt: () => undefined, has: (n) => purge && n === 'purge', confirm: async () => undefined });

describe('self uninstall and provider remote control', () => {
  it('refuses while a dashboard is running, and changes nothing', async () => {
    writeFileSync(record(), '{"codex":true}');
    const lock = lockDashboard(join(dir, 'home')) as { release(): void };
    try {
      for (const purge of [false, true]) await expect(uninstall(purge)).rejects.toThrow(/dashboard is still running/);
    } finally { lock.release(); }
    expect(codex.calls).toEqual([]);
    expect(existsSync(join(dir, 'home', 'app', 'uninstall-pending'))).toBe(false);
  });

  it('puts back what was there, before --purge removes the record', async () => {
    writeFileSync(record(), '{"claude":{"had":false},"codex":true}');
    writeFileSync(claude(), '{"model":"x","remoteControlAtStartup":true}');
    await uninstall(true);
    expect(JSON.parse(readFileSync(claude(), 'utf8'))).toEqual({ model: 'x' });
    expect(codex.calls).toEqual([['app-server', 'daemon', 'disable-remote-control']]);
    expect(said.join('\n')).not.toContain('STILL BE ON');
  });

  it('says what is still on, and how to turn it off', async () => {
    writeFileSync(record(), '{"claude":{"had":true,"value":false},"codex":true}');
    writeFileSync(claude(), '{ // mine');
    codex.status = 1;
    await uninstall(false);
    const text = said.join('\n');
    expect(text).toContain(`set "remoteControlAtStartup" to false in ${claude()}`);
    expect(text).toContain('run: codex app-server daemon disable-remote-control');
    expect(readFileSync(claude(), 'utf8')).toBe('{ // mine');
    expect(existsSync(record())).toBe(true);
  });
});
