// Start at login, keep-awake and second-dashboard detection. Every directory is a temporary one: nothing here touches the real Startup folder.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pty from '@lydell/node-pty';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { autostartDirs, autostartEntry, autostartFiles, batchQuote, desktopQuote, removeAutostart, shQuote, writeAutostart, type AutostartDirs } from '../src/autostart.js';
import { keepAwakeCommand, keepAwakeWhile } from '../src/keep-awake.js';
import { lockDashboard, lockPath, runningDashboard } from '../src/dashboard-lock.js';

let dir: string;
let dirs: AutostartDirs;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aot-login-'));
  dirs = { startup: join(dir, 'startup'), launchAgents: join(dir, 'agents'), autostart: join(dir, 'auto'), home: join(dir, 'home') };
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const cmd = { node: '/opt/n o/node', cli: "/opt/it's & 100%/index.js", root: '/work/a "b"' };

describe('start-at-login files', () => {
  it('resolves the folders from the given environment', () => {
    const d = autostartDirs('h', { APPDATA: 'A', XDG_CONFIG_HOME: 'X' }, 'u');
    expect(d.startup).toBe(join('A', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup'));
    expect(d.autostart).toBe(join('X', 'autostart'));
    expect(d.launchAgents).toBe(join('u', 'Library', 'LaunchAgents'));
  });

  it('quotes for each system', () => {
    expect(batchQuote('C:\\a & %TEMP%\\x')).toBe('"C:\\a & %%TEMP%%\\x"');
    expect(batchQuote('D:\\')).toBe('"D:\\\\"');
    expect(() => batchQuote('a"b')).toThrow(/quote/);
    expect(() => shQuote('a\nb')).toThrow(/line break/);
    expect(shQuote("it's")).toBe("'it'\\''s'");
    expect(desktopQuote('a $b 5% "c"')).toBe('"a \\\\$b 5%% \\\\"c\\\\""');
  });

  it('writes a Windows Startup entry that opens a minimised console', () => {
    const [f] = autostartFiles('win32', dirs, { node: 'C:/P F/node.exe', cli: 'C:/x/index.js', root: 'D:\\' });
    expect(f!.path).toBe(join(dirs.startup, 'AgentOnTrack.cmd'));
    expect(f!.content).toContain('start "AgentOnTrack" /min "C:\\P F\\node.exe" "C:\\x\\index.js" dashboard --allow-public-site --root "D:\\\\"\r\n');
    expect(autostartFiles('win32', dirs, { node: 'n', cli: 'c', root: null })[0]!.content).toContain('--no-project');
  });

  it('writes a macOS LaunchAgent that opens a .command file, and a Linux desktop entry', () => {
    const [plist, script] = autostartFiles('darwin', dirs, cmd);
    expect(plist!.content).toContain('<string>/usr/bin/open</string>');
    expect(script!.path).toBe(join(dirs.home, 'start-at-login.command'));
    expect(script!.mode).toBe(0o755);
    expect(script!.content).toContain(`exec '/opt/n o/node' '/opt/it'\\''s & 100%/index.js' 'dashboard' '--allow-public-site' '--root' '/work/a "b"'`);
    const [desktop] = autostartFiles('linux', dirs, cmd);
    expect(desktop!.content).toContain('Terminal=true');
    expect(desktop!.content).toContain('100%%');
  });

  it('names a home that is not the default in every launcher', () => {
    const home = join(dir, "it's 100% home");
    const moved = autostartDirs(home, {}, dir);
    const c = { node: 'n', cli: 'c', root: null };
    expect(autostartFiles('win32', moved, c)[0]!.content).toContain(`\r\nset "AGENTONTRACK_HOME=${home.replace(/%/g, '%%')}"\r\nstart `);
    expect(autostartFiles('darwin', moved, c)[1]!.content).toContain(`\nexport AGENTONTRACK_HOME=${shQuote(home)}\nexec `);
    expect(autostartFiles('linux', moved, c)[0]!.content).toContain(`Exec="env" ${desktopQuote(`AGENTONTRACK_HOME=${home}`)} "n" `);
    const usual = autostartDirs(join(dir, '.agentontrack'), {}, dir);
    for (const platform of ['win32', 'darwin', 'linux'] as const) for (const f of autostartFiles(platform, usual, c)) expect(f.content).not.toContain('AGENTONTRACK_HOME');
  });

  it('removes only the entry of this AgentOnTrack home', () => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      writeAutostart(autostartFiles(platform, dirs, { node: 'n', cli: 'c', root: null }));
      const other = { ...dirs, home: join(dir, 'other') };
      expect(autostartEntry(platform, other)).toBeNull();
      expect(removeAutostart(platform, other)).toEqual([]);
      expect(autostartEntry(platform, dirs)).not.toBeNull();
      expect(removeAutostart(platform, dirs).length).toBeGreaterThan(0);
      expect(autostartEntry(platform, dirs)).toBeNull();
    }
  });

  it.runIf(process.platform === 'win32')('a real cmd.exe passes awkward paths to the program unchanged', async () => {
    const odd = join(dir, 'a b & 100% (x) ^ %TEMP% é');
    mkdirSync(odd);
    const out = join(dir, 'argv.json');
    const cli = join(odd, 'cli.cjs');
    writeFileSync(cli, `require('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify([process.env.AGENTONTRACK_HOME, ...process.argv.slice(2)]))`);
    const [f] = autostartFiles('win32', { ...dirs, home: odd }, { node: process.execPath, cli, root: `${odd}\\` });
    writeAutostart([f!]);
    execFileSync('cmd.exe', ['/d', '/c', f!.path], { stdio: 'ignore' });
    for (let i = 0; i < 100 && !existsSync(out); i++) await new Promise((ok) => setTimeout(ok, 100));
    await new Promise((ok) => setTimeout(ok, 200));
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual([odd, 'dashboard', '--allow-public-site', '--root', `${odd}\\`]);
  });
});

describe('keep-awake', () => {
  it('names the helper for each system', () => {
    expect(keepAwakeCommand('darwin', 7)).toEqual({ bin: '/usr/bin/caffeinate', args: ['-i', '-w', '7'] });
    expect(keepAwakeCommand('linux', 7)!.args).toContain('--pid=7');
    expect(keepAwakeCommand('win32', 7)!.args.at(-1)).toMatch(/SetThreadExecutionState.*Wait-Process -Id 7$/);
    expect(keepAwakeCommand('aix', 7)).toBeNull();
  });

  it('follows the setting and ends the helper with the dashboard', async () => {
    let wanted = false; let started = 0; let killed = 0;
    const stop = keepAwakeWhile(() => wanted, { platform: 'darwin', everyMs: 5, start: () => { started++; return { kill: () => killed++, on: () => undefined }; } });
    const tick = () => new Promise((ok) => setTimeout(ok, 40));
    await tick(); expect(started).toBe(0);
    wanted = true; await tick(); expect(started).toBe(1);
    wanted = false; await tick(); expect(killed).toBe(1);
    wanted = true; await tick(); stop(); expect([started, killed]).toEqual([2, 2]);
  });

  // Asks for no sleep only while the short-lived process it watches is alive.
  it.runIf(process.platform === 'win32')('the Windows helper script runs and ends with the process it watches', () => {
    const target = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)']); // outlives a slow runner compiling the helper
    const c = keepAwakeCommand('win32', target.pid!)!;
    const r = spawnSync(c.bin, c.args, { encoding: 'utf8', timeout: 60_000 });
    target.kill();
    // A runner can take longer to compile the helper than the watched process lives. Everything before the wait has then still run, and the
    // only complaint is that there is nothing left to wait for. Any earlier failure is reported first, so it does not start like this.
    if (r.stderr.startsWith('Wait-Process : Cannot find a process')) return;
    expect([r.status, r.stderr]).toEqual([0, '']);
  }, 90_000);
});

describe('second dashboard', () => {
  it('is told about the first, and the lock goes when it is released', () => {
    const first = lockDashboard(dirs.home);
    expect('release' in first).toBe(true);
    const second = lockDashboard(dirs.home);
    expect('running' in second && second.running.pid).toBe(process.pid);
    (first as { release(): void }).release();
    expect(existsSync(lockPath(dirs.home))).toBe(false);
  });

  it('ignores a lock left by a dead process, an earlier boot, a silent process or a broken file', () => {
    mkdirSync(dirs.home, { recursive: true });
    const dead = spawnSync(process.execPath, ['-e', '']).pid;
    const write = (v: unknown) => writeFileSync(lockPath(dirs.home), typeof v === 'string' ? v : JSON.stringify(v));
    const taken = lockDashboard(dirs.home) as { release(): void };
    const good = JSON.parse(readFileSync(lockPath(dirs.home), 'utf8'));
    taken.release();
    for (const stale of [{ ...good, pid: dead }, { ...good, bootAt: good.bootAt - 3_600_000 }, '{']) {
      write(stale);
      expect(runningDashboard(dirs.home)).toBeNull();
    }
    write(good);
    expect(runningDashboard(dirs.home)).not.toBeNull();
    const old = new Date(Date.now() - 10 * 60_000);
    utimesSync(lockPath(dirs.home), old, old);
    expect(runningDashboard(dirs.home)).toBeNull();
    const next = lockDashboard(dirs.home);
    expect('release' in next).toBe(true);
    (next as { release(): void }).release();
  });
});

// Real pseudo-terminal and the built CLI: run `pnpm build` first. The lock is held by this test process.
describe('second dashboard, from the command line', () => {
  it('says one is running and does not start', async () => {
    const lock = lockDashboard(dirs.home) as { release(): void };
    const env = { ...(process.env as Record<string, string>), AGENTONTRACK_HOME: dirs.home };
    const term = pty.spawn(process.execPath, [resolve('packages/cli/dist/index.js'), 'dashboard', '--no-project'], { cwd: dir, env, cols: 200, rows: 40 });
    let output = '';
    term.onData((d) => { output += d; });
    const exitCode = await new Promise<number>((ok) => { const timer = setTimeout(() => term.kill(), 20_000); term.onExit((e) => { clearTimeout(timer); ok(e.exitCode); }); });
    lock.release();
    expect(output).toContain('A dashboard is already running');
    expect(exitCode).toBe(1);
  });
});
