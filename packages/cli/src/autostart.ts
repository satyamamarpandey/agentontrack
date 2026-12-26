import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';

/**
 * Start at login: one small file per system, no service and no administrator rights. It opens a terminal that runs the dashboard, so the
 * dashboard's terminal requirement and its typed codes are unchanged. Every directory is passed in, so a test never writes into the real one.
 */
export interface AutostartDirs {
  /** Windows: the user's Startup folder. */
  startup: string;
  /** macOS: ~/Library/LaunchAgents. */
  launchAgents: string;
  /** Linux: the XDG autostart folder. */
  autostart: string;
  /** The AgentOnTrack home: holds the macOS .command file, and marks whose entry a file is. */
  home: string;
  /** The home used when AGENTONTRACK_HOME is not set. Any other home is named in the launcher. */
  defaultHome?: string;
}
export interface AutostartCommand { node: string; cli: string; root: string | null }
export interface AutostartFile { path: string; content: string; mode: number }

export function autostartDirs(home: string, env: NodeJS.ProcessEnv = process.env, user: string = homedir()): AutostartDirs {
  return {
    startup: join(env.APPDATA || join(user, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup'),
    launchAgents: join(user, 'Library', 'LaunchAgents'),
    autostart: join(env.XDG_CONFIG_HOME || join(user, '.config'), 'autostart'),
    home,
    defaultHome: join(user, '.agentontrack'),
  };
}

const dashboardArgs = (c: AutostartCommand) => [c.cli, 'dashboard', '--allow-public-site', ...(c.root === null ? ['--no-project'] : ['--root', c.root])];

function checked(s: string): string {
  // None of these can be carried safely through a one-line command in every format below.
  if (/[\r\n\0]/.test(s)) throw new Error(`A path with a line break cannot be used to start at login: ${JSON.stringify(s)}`);
  return s;
}

/**
 * One argument inside a batch file. Within quotes cmd.exe reads & | < > ^ ( ) as text; % is still expanded and is doubled. A Windows path cannot
 * hold a quote, so one is refused. Trailing backslashes are doubled, or the program would read `"D:\"` as an unfinished quote.
 */
export function batchQuote(s: string): string {
  if (checked(s).includes('"')) throw new Error(`A path with a quote mark cannot be used to start at login: ${s}`);
  return `"${s.replace(/%/g, '%%').replace(/(\\+)$/, '$1$1')}"`;
}
export const shQuote = (s: string) => `'${checked(s).replace(/'/g, `'\\''`)}'`;
export const xmlEscape = (s: string) => checked(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
/** An Exec argument in a desktop entry: quoted for the Exec rules, then escaped again as a string value; % starts a field code, so it is doubled. */
export const desktopQuote = (s: string) => `"${checked(s).replace(/[\\"`$]/g, '\\$&').replace(/\\/g, '\\\\').replace(/%/g, '%%')}"`;

const ownerLine = (home: string) => `AgentOnTrack home: ${checked(home)}`;

/** The files that make the dashboard start at login, the entry the system reads first. */
export function autostartFiles(platform: NodeJS.Platform, dirs: AutostartDirs, cmd: AutostartCommand): AutostartFile[] {
  const note = 'Written by "agentontrack remote setup". Remove it with "agentontrack remote off".';
  // The login session does not have this shell's variables, so the launcher sets the one that decides where everything is.
  const same = dirs.defaultHome !== undefined && (platform === 'win32' ? dirs.home.toLowerCase() === dirs.defaultHome.toLowerCase() : dirs.home === dirs.defaultHome);
  const home = same ? null : isAbsolute(dirs.home) ? dirs.home : resolve(dirs.home);
  if (platform === 'win32') {
    const win = (p: string) => p.replace(/\//g, '\\');
    const [cli, ...rest] = dashboardArgs(cmd);
    return [{
      path: join(dirs.startup, 'AgentOnTrack.cmd'), mode: 0o644,
      content: ['@echo off', 'setlocal DisableDelayedExpansion', 'chcp 65001 >nul', `rem ${note}`, `rem ${ownerLine(dirs.home).replace(/%/g, '%%')}`,
        // Inside `set "..."` cmd reads everything but % as text; batchQuote refuses a quote or a line break.
        ...(home === null ? [] : [(batchQuote(home), `set "AGENTONTRACK_HOME=${home.replace(/%/g, '%%')}"`)]),
        `start "AgentOnTrack" /min ${batchQuote(win(cmd.node))} ${batchQuote(win(cli!))} ${rest.map((a) => (a.startsWith('--') || a === 'dashboard' ? a : batchQuote(a))).join(' ')}`, ''].join('\r\n'),
    }];
  }
  if (platform === 'darwin') {
    const script = join(dirs.home, 'start-at-login.command');
    return [{
      path: join(dirs.launchAgents, 'com.agentontrack.dashboard.plist'), mode: 0o644,
      content: ['<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">', `<!-- ${xmlEscape(ownerLine(dirs.home)).replace(/--/g, '-&#45;')} -->`, '<plist version="1.0"><dict>',
        '<key>Label</key><string>com.agentontrack.dashboard</string>', '<key>RunAtLoad</key><true/>', '<key>ProgramArguments</key><array>',
        ...['/usr/bin/open', '-a', 'Terminal', script].map((a) => `<string>${xmlEscape(a)}</string>`), '</array>', '</dict></plist>', ''].join('\n'),
    }, {
      path: script, mode: 0o755,
      content: `#!/bin/sh\n# ${note}\n# ${ownerLine(dirs.home)}\n${home === null ? '' : `export AGENTONTRACK_HOME=${shQuote(home)}\n`}exec ${[cmd.node, ...dashboardArgs(cmd)].map(shQuote).join(' ')}\n`,
    }];
  }
  return [{
    path: join(dirs.autostart, 'agentontrack.desktop'), mode: 0o644,
    content: ['[Desktop Entry]', `# ${note}`, `# ${ownerLine(dirs.home)}`, 'Type=Application', 'Name=AgentOnTrack', 'Terminal=true', `Exec=${[...(home === null ? [] : ['env', `AGENTONTRACK_HOME=${home}`]), cmd.node, ...dashboardArgs(cmd)].map(desktopQuote).join(' ')}`, ''].join('\n'),
  }];
}

export function writeAutostart(files: AutostartFile[]): void {
  for (const f of files) {
    mkdirSync(dirname(f.path), { recursive: true });
    writeFileSync(f.path, f.content, { mode: f.mode });
    try { chmodSync(f.path, f.mode); } catch { /* not supported on this file system */ }
  }
}

const anyCommand: AutostartCommand = { node: 'node', cli: 'cli', root: null };
/** The entry that belongs to this AgentOnTrack home, or null. An entry written for another home is left alone. */
export function autostartEntry(platform: NodeJS.Platform, dirs: AutostartDirs): string | null {
  const entry = autostartFiles(platform, dirs, anyCommand)[0]!.path;
  if (!existsSync(entry)) return null;
  const text = readFileSync(entry, 'utf8');
  const mine = platform === 'win32' ? ownerLine(dirs.home).replace(/%/g, '%%') : platform === 'darwin' ? xmlEscape(ownerLine(dirs.home)).replace(/--/g, '-&#45;') : ownerLine(dirs.home);
  return text.split(/\r?\n/).some((l) => l === `rem ${mine}` || l === `<!-- ${mine} -->` || l === `# ${mine}`) ? entry : null;
}

/** Returns what was removed. */
export function removeAutostart(platform: NodeJS.Platform, dirs: AutostartDirs): string[] {
  if (!autostartEntry(platform, dirs)) return [];
  const paths = autostartFiles(platform, dirs, anyCommand).map((f) => f.path).filter((p) => existsSync(p));
  for (const p of paths) rmSync(p, { force: true });
  return paths;
}
