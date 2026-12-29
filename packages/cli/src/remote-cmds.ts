import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { autostartEntry, autostartFiles, removeAutostart, writeAutostart, type AutostartDirs } from './autostart.js';
import { runningDashboard } from './dashboard-lock.js';

/** `access` and `remote`: what a person turns on at the computer so that a phone needs nothing switched on later (docs/product/REMOTE_FOLDERS.md). */
export interface AccessStore {
  loadAccess(): { roots: { id: string; path: string; addedAt: string }[]; maxRuns: number };
  addRoot(path: string): { id: string; path: string; addedAt: string };
  removeRoot(idOrPath: string): boolean;
  blockedReason(path: string): string | null;
}

export interface RemoteContext {
  home: string;
  platform: NodeJS.Platform;
  dirs: AutostartDirs;
  /** Claude Code's settings folder (~/.claude unless CLAUDE_CONFIG_DIR says otherwise). */
  claudeDir: string;
  access: AccessStore;
  node: string;
  cli: string;
  /** Registered, existing, unarchived project folders, the preferred one first. */
  projects: string[];
  installed(bin: 'claude' | 'codex'): boolean;
  codex(args: string[]): { ok: boolean; output: string };
  /** Refuses without a real terminal, so an agent's tool call cannot change any of this. */
  requireTty(action: string): void;
  /** A yes/no question; anything but yes is no. */
  ask(question: string): Promise<boolean>;
  print(s: string): void;
  /** Set by `start`, which runs the dashboard itself right after setup. */
  starting?: boolean;
}

interface SetupState {
  keepAwake?: boolean;
  /** Roots that `remote setup` added itself, which `remote off` takes away again. */
  addedRoots?: string[];
  claude?: { had: boolean; value?: unknown };
  codex?: boolean;
}

export const setupPath = (home: string) => join(home, 'remote-setup.json');
export const loadSetup = (home: string): SetupState => { try { return JSON.parse(readFileSync(setupPath(home), 'utf8')); } catch { return {}; } };

/** Replaces a JSON file in one step, writing through a link rather than over it. */
function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const target = existsSync(path) ? realpathSync.native(path) : path;
  const tmp = `${target}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(tmp, target);
}

/** A settings file another program owns: if it cannot be read as an object, it is not overwritten. */
function readSettings(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  let v: unknown;
  try { v = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')); } catch { v = null; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${path} is not valid JSON, so it was not changed. Fix it and run this again.`);
  return v as Record<string, unknown>;
}

async function agreed(c: RemoteContext, action: string, plan: string[]): Promise<boolean> {
  c.requireTty(action);
  c.print(plan.join('\n'));
  if (await c.ask('Do this? [y/N] ')) return true;
  c.print('Nothing was changed.');
  process.exitCode = 3;
  return false;
}

/** `D:` alone means "wherever the shell last was on D:", which is never what was meant. */
const folderArg = (p: string) => resolve(/^[A-Za-z]:$/.test(p) ? `${p}\\` : p);

function checkedFolder(c: RemoteContext, path: string): string {
  let real: string;
  try { real = realpathSync.native(folderArg(path)); } catch { throw new Error(`No such folder: ${path}`); }
  const why = c.access.blockedReason(real);
  if (why) throw new Error(`${real} cannot be given to a phone. ${why}.`);
  return real;
}

const reachNote = (path: string) => `Trusted phones can then list folder names under ${path}, and one allowed to control can create folders there and open them as isolated projects. File names and contents are not listed.`;

export async function accessCommand(sub: string | undefined, arg: string | undefined, c: RemoteContext): Promise<void> {
  if (sub === 'list' || sub === undefined) {
    const a = c.access.loadAccess();
    c.print(a.roots.length ? a.roots.map((r) => `${r.id}  ${r.path}  (added ${r.addedAt})`).join('\n') : 'No folders are given to phones.');
    c.print(`Agent runs at once: ${a.maxRuns}`);
    return;
  }
  if (sub === 'add' && arg) {
    c.requireTty('agentontrack access add');
    const path = checkedFolder(c, arg);
    if (!await agreed(c, 'agentontrack access add', [`Give phones this folder: ${path}`, reachNote(path)])) return;
    const root = c.access.addRoot(path);
    c.print(`Added ${root.path} (${root.id}).`);
    return;
  }
  if (sub === 'remove' && arg) {
    c.requireTty('agentontrack access remove');
    const roots = c.access.loadAccess().roots;
    const wanted = roots.find((r) => r.id === arg) ?? roots.find((r) => resolve(r.path).toLowerCase() === folderArg(arg).toLowerCase());
    if (!wanted) throw new Error(`Not a folder that was given: ${arg}. See: agentontrack access list`);
    if (!await agreed(c, 'agentontrack access remove', [`Stop giving phones this folder: ${wanted.path}`, 'Projects already opened from it stay registered. No files are deleted.'])) return;
    c.access.removeRoot(wanted.id);
    c.print(`Removed ${wanted.path}.`);
    return;
  }
  throw new Error('Usage: agentontrack access add <folder>|remove <folder or id>|list');
}

const phoneSettingPath = (c: RemoteContext) => join(c.home, 'settings.json');

const LINUX_UNTESTED = 'Start at login is NOT TESTED on Linux and may not start: some desktops run it without a terminal, and the dashboard needs one. After your next login, check that "agentontrack remote status" says the dashboard is running; if not, start it yourself: agentontrack start';

async function setup(c: RemoteContext, folder: string | undefined): Promise<void> {
  c.requireTty('agentontrack remote setup');
  const existing = c.access.loadAccess().roots;
  if (folder === undefined && !existing.length) throw new Error('Usage: agentontrack remote setup --folder <folder or drive>');
  const path = folder === undefined ? undefined : checkedFolder(c, folder);
  readSettings(phoneSettingPath(c)); // Refused before the question, not after it.
  const project = c.projects[0] ?? null;
  const files = autostartFiles(c.platform, c.dirs, { node: c.node, cli: c.cli, root: project });
  // `start` is what a new person runs: the same four changes in plain words, with the file named rather than printed.
  const ok = await agreed(c, 'agentontrack remote setup', c.starting ? [
    'This will:',
    path ? `1. Give phones this folder: ${path}\n   ${reachNote(path)}` : `1. Keep the folders already given: ${existing.map((r) => r.path).join(', ')}`,
    '2. Let phones you approve start tasks here while you are away.',
    `3. Start AgentOnTrack each time you log in, using this file: ${files.map((f) => f.path).join(', ')}\n   While it runs, the public AgentOnTrack website can connect to it, only with a code shown on this computer.`,
    '4. Keep this computer from going to sleep on its own while AgentOnTrack runs.',
    ...(c.platform === 'linux' ? [LINUX_UNTESTED] : []),
    'You can undo all of it with: agentontrack remote off',
  ] : [
    'This will:',
    path ? `1. Give phones this folder: ${path}\n   ${reachNote(path)}` : `1. Keep the folders already given: ${existing.map((r) => r.path).join(', ')}`,
    '2. Let phones that you approved to control start agents on this computer, without you at it.',
    `3. Start the dashboard each time you log in, in a minimised terminal that accepts the public AgentOnTrack site with a pairing code. It writes:\n${files.map((f) => `   ${f.path}\n${f.content.replace(/\r/g, '').trimEnd().split('\n').map((l) => `     | ${l}`).join('\n')}`).join('\n')}`,
    '4. While the dashboard runs, ask this computer not to sleep from idleness. A closed lid or a low battery still sleeps it.',
    ...(c.platform === 'linux' ? [LINUX_UNTESTED] : []),
    'The computer must be on, logged in and awake. Linking it to your account and trusting each phone are done separately, as before.',
  ]);
  if (!ok) return;
  const settings = readSettings(phoneSettingPath(c)); // As it is now, not as it was before the question.
  const state = loadSetup(c.home);
  if (path) {
    const before = c.access.loadAccess().roots.map((r) => r.id);
    const root = c.access.addRoot(path);
    if (!before.includes(root.id)) state.addedRoots = [...(state.addedRoots ?? []), root.id];
    writeJson(setupPath(c.home), state);
  }
  writeJson(phoneSettingPath(c), { ...settings, allowMobileExecution: true });
  writeAutostart(files);
  writeJson(setupPath(c.home), { ...state, keepAwake: true });
  c.print(runningDashboard(c.home)
    ? 'Done. The dashboard that is running picks this up.'
    : c.starting
    ? 'Done.'
    : c.platform === 'linux'
      ? `Done. ${LINUX_UNTESTED}`
      : 'Done. It starts at your next login. To start it now: agentontrack start');
}

function status(c: RemoteContext): void {
  const roots = c.access.loadAccess().roots;
  const read = (name: string): any => { try { return JSON.parse(readFileSync(join(c.home, name), 'utf8')); } catch { return null; } };
  const remote = read('remote.json');
  const entry = autostartEntry(c.platform, c.dirs);
  c.print([
    `Folders given to phones: ${roots.length ? roots.map((r) => r.path).join(', ') : 'none'}`,
    `Phones may start agents: ${read('settings.json')?.allowMobileExecution === true ? 'on' : 'off'}`,
    `Start at login: ${entry ? `on (${entry})${c.platform === 'linux' ? ', NOT TESTED on Linux and may not start' : ''}` : 'off'}`,
    `Keep awake while the dashboard runs: ${loadSetup(c.home).keepAwake ? 'on' : 'off'}`,
    `Dashboard running now: ${runningDashboard(c.home) ? 'yes' : 'no'}`,
    `Computer linked to an account: ${remote?.link ? 'yes' : 'no'}`,
    `Trusted phones: ${(remote?.devices ?? []).filter((d: { revokedAt?: string }) => !d.revokedAt).length}`,
  ].join('\n'));
}

async function off(c: RemoteContext): Promise<void> {
  c.requireTty('agentontrack remote off');
  let state = loadSetup(c.home);
  readSettings(phoneSettingPath(c));
  const all = c.access.loadAccess().roots;
  const added = all.filter((r) => state.addedRoots?.includes(r.id));
  const kept = all.filter((r) => !state.addedRoots?.includes(r.id));
  const entry = autostartEntry(c.platform, c.dirs);
  const ok = await agreed(c, 'agentontrack remote off', [
    'This will:',
    `1. ${added.length ? `Stop giving phones: ${added.map((r) => r.path).join(', ')}` : 'Remove no folders (setup added none that are still given)'}${kept.length ? `\n   Still given, remove with "agentontrack access remove": ${kept.map((r) => r.path).join(', ')}` : ''}`,
    '2. Stop phones from starting agents.',
    `3. ${entry ? `Remove the start-at-login entry: ${entry}` : 'Remove no start-at-login entry (there is none for this installation)'}`,
    '4. Stop keeping the computer awake.',
    'A dashboard that is running keeps running, and the account link and trusted phones stay.',
  ]);
  if (!ok) return;
  // Read again: a grant revoked in the dashboard while the question was open must stay revoked.
  const settings = readSettings(phoneSettingPath(c));
  state = loadSetup(c.home);
  for (const r of added) c.access.removeRoot(r.id);
  writeJson(phoneSettingPath(c), { ...settings, allowMobileExecution: false });
  removeAutostart(c.platform, c.dirs);
  writeJson(setupPath(c.home), { ...state, keepAwake: false, addedRoots: [] });
  c.print('Done.');
}

const CODEX_ON = ['app-server', 'daemon', 'enable-remote-control'];
const CODEX_OFF = ['app-server', 'daemon', 'disable-remote-control'];

/** Puts Claude Code's setting back, only if it still holds the value set here. Read now, so nothing written since is lost. */
function restoreClaude(file: string, before: NonNullable<SetupState['claude']>): void {
  const settings = readSettings(file);
  if (settings.remoteControlAtStartup !== true) return;
  if (before.had) settings.remoteControlAtStartup = before.value; else delete settings.remoteControlAtStartup;
  writeJson(file, settings);
}

/** For uninstall: undoes what `remote providers` turned on while the record of it still exists, and says what could not be undone. */
export function undoProviderRemote(c: Pick<RemoteContext, 'home' | 'claudeDir' | 'codex' | 'print'>): void {
  const state = loadSetup(c.home);
  if (!state.claude && !state.codex) return;
  if (state.claude) {
    const file = join(c.claudeDir, 'settings.json');
    const before = state.claude;
    try {
      restoreClaude(file, before);
      delete state.claude;
      c.print(`Claude Code: the Remote Control setting that AgentOnTrack turned on in ${file} is no longer on because of it.`);
    } catch (e) {
      c.print(`Claude Code Remote Control may STILL BE ON: ${(e as Error).message}\nTo turn it off, ${before.had ? `set "remoteControlAtStartup" to ${JSON.stringify(before.value)}` : 'remove "remoteControlAtStartup"'} in ${file}`);
    }
  }
  if (state.codex) {
    const r = c.codex(CODEX_OFF);
    if (r.ok) { delete state.codex; c.print('Codex: remote control turned off.'); }
    else c.print(`Codex remote control may STILL BE ON: ${r.output}\nTo turn it off, run: codex ${CODEX_OFF.join(' ')}`);
  }
  writeJson(setupPath(c.home), state);
}

async function providers(c: RemoteContext, turnOff: boolean): Promise<void> {
  const state = loadSetup(c.home);
  const claudeFile = join(c.claudeDir, 'settings.json');
  const claude = c.installed('claude');
  const codex = c.installed('codex');
  if (turnOff) {
    if (!state.claude && !state.codex) { c.print('AgentOnTrack turned on no provider remote control, so there is nothing to undo.'); return; }
    c.requireTty('agentontrack remote providers off');
    const settings = state.claude ? readSettings(claudeFile) : {};
    // A value the person has changed since is theirs, and stays.
    const restore = !!state.claude && settings.remoteControlAtStartup === true;
    const plan = ['This will:'];
    if (state.claude) plan.push(restore ? `- Claude Code: ${state.claude.had ? `set "remoteControlAtStartup" back to ${JSON.stringify(state.claude.value)}` : 'remove "remoteControlAtStartup"'} in ${claudeFile}` : `- Claude Code: leave ${claudeFile} as it is, because the setting was changed since`);
    if (state.codex) plan.push(`- Codex: run "codex ${CODEX_OFF.join(' ')}" (NOT TESTED)`);
    if (!await agreed(c, 'agentontrack remote providers off', plan)) return;
    if (restore) restoreClaude(claudeFile, state.claude!);
    delete state.claude;
    if (state.codex) {
      const r = c.codex(CODEX_OFF);
      if (r.ok) delete state.codex; else { c.print(`Codex did not turn it off: ${r.output}`); process.exitCode = 1; }
    }
    writeJson(setupPath(c.home), state);
    c.print('Done.');
    return;
  }
  const claudeOn = claude && (() => { try { return readSettings(claudeFile).remoteControlAtStartup === true; } catch { return false; } })();
  c.print([
    "Each provider's own remote control, used through their apps. It is separate from AgentOnTrack, which does not see or gate what you do there beyond its hooks.",
    `- Claude Code: ${claude ? `Remote Control for every terminal session, ${claudeOn ? 'already on' : 'off'}` : 'not installed'}`,
    `- Codex: ${codex ? `remote control through its app server daemon${state.codex ? ', turned on here before' : ''}. Not verified on Windows` : 'not installed'}`,
    '- Other agents: none was found that offers this.',
  ].join('\n'));
  const doClaude = claude && !claudeOn;
  const doCodex = codex && !state.codex;
  if (!doClaude && !doCodex) return;
  c.requireTty('agentontrack remote providers');
  if (doClaude) readSettings(claudeFile); // Refused before the question, not after it.
  const plan = ['This will:'];
  if (doClaude) plan.push(`- Claude Code: set "remoteControlAtStartup": true in ${claudeFile}`);
  if (doCodex) plan.push(`- Codex: run "codex ${CODEX_ON.join(' ')}"`);
  if (!await agreed(c, 'agentontrack remote providers', plan)) return;
  if (doClaude) {
    // Read again: the file may have changed while the question was open.
    const settings = readSettings(claudeFile);
    if (settings.remoteControlAtStartup === true) c.print('Claude Code: already on, so nothing was changed there.');
    else {
      state.claude = 'remoteControlAtStartup' in settings ? { had: true, value: settings.remoteControlAtStartup } : { had: false };
      // Recorded first, so an interrupted run can still be undone.
      writeJson(setupPath(c.home), state);
      writeJson(claudeFile, { ...settings, remoteControlAtStartup: true });
      c.print('Claude Code: turned on for sessions started from now on.');
    }
  }
  if (doCodex) {
    const r = c.codex(CODEX_ON);
    if (r.ok) { state.codex = true; writeJson(setupPath(c.home), state); c.print('Codex: the command succeeded. Whether a phone can then reach it is NOT TESTED.'); }
    else { c.print(`Codex did not turn it on: ${r.output}`); process.exitCode = 1; }
  }
  c.print('Undo with: agentontrack remote providers off');
}

export async function remoteCommand(sub: string | undefined, arg: string | undefined, folder: string | undefined, c: RemoteContext): Promise<void> {
  if (sub === 'setup') return setup(c, folder);
  if (sub === 'status' || sub === undefined) return status(c);
  if (sub === 'off') return off(c);
  if (sub === 'providers' && (arg === undefined || arg === 'off')) return providers(c, arg === 'off');
  throw new Error('Usage: agentontrack remote setup --folder <folder>|status|off|providers [off]');
}
