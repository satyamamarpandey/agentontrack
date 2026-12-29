import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { runningDashboard } from './dashboard-lock.js';
import { remoteCommand, type RemoteContext } from './remote-cmds.js';

/** `start`: the one command a new person runs. It asks for a folder the first time, then runs the dashboard and opens the site. */
export const SITE_DASHBOARD = 'https://pandeysatyam.com/agentontrack/dashboard/';
/** The code goes after `#`, which a browser does not send to the web server. */
export const pairLink = (code: string) => `${SITE_DASHBOARD}#pair=${encodeURIComponent(code)}`;
/** On macOS and Linux other users of the computer can read a program's arguments, so the code is not given to the browser there. */
export const browserUrl = (code: string, platform: NodeJS.Platform = process.platform) => (platform === 'win32' ? pairLink(code) : SITE_DASHBOARD);

/** What `start` prints once the dashboard runs. */
export function startMessage(code: string, localUrl: string, platform: NodeJS.Platform = process.platform): string {
  const where = platform === 'win32' ? `  ${pairLink(code)}` : `  ${SITE_DASHBOARD}\nThen type the pairing code there.`;
  return `\nYour browser should open. If it does not, go to:\n${where}\nPairing code (one use, 5 minutes): ${code}\nSafari cannot use the public site. In Safari, open ${localUrl} and type the code.\nKeep this window open. Press Enter for a new code. Press Ctrl+C to stop.`;
}

export interface StartContext extends RemoteContext {
  cwd: string;
  userHome: string;
  /** A free-text question; an empty answer means the suggestion. */
  askText(question: string): Promise<string>;
  open(url: string): void;
  /** Why a folder cannot be a project, or null. */
  unsuitable(path: string): string | null;
}

/** A project the person is standing in, else a usual projects folder, else a new one. Never a drive or the home folder. */
export function suggestFolder(c: Pick<StartContext, 'cwd' | 'userHome' | 'unsuitable' | 'access'>): string {
  const fine = (p: string) => !c.unsuitable(p) && !c.access.blockedReason(p);
  if (existsSync(join(c.cwd, '.git')) && fine(c.cwd)) return c.cwd;
  const usual = ['Projects', 'projects', join('source', 'repos'), 'code', 'dev', 'repos'].map((n) => join(c.userHome, n));
  return usual.find((p) => existsSync(p) && fine(p)) ?? usual[0]!;
}

async function giveFirstFolder(c: StartContext): Promise<boolean> {
  const suggestion = suggestFolder(c);
  c.print('Which folder holds your projects? Your phone will be able to start work only inside it.');
  const typed = (await c.askText(`Folder [${suggestion}]: `)).trim().replace(/^(["'])(.*)\1$/, '$2');
  const folder = !typed ? suggestion : typed === '~' || typed.startsWith(`~${sep}`) || typed.startsWith('~/') ? join(c.userHome, typed.slice(1)) : resolve(c.cwd, /^[A-Za-z]:$/.test(typed) ? `${typed}\\` : typed);
  let made = false;
  if (!existsSync(folder)) {
    const why = c.access.blockedReason(folder); // Before it is made: a refused folder is not left behind.
    if (why) throw new Error(`${folder} cannot be given to a phone. ${why}.`);
    // The parent must exist, so a typing mistake does not build a whole path.
    if (!existsSync(dirname(folder))) throw new Error(`No such folder: ${folder}`);
    if (!await c.ask(`${folder} does not exist. Create it? [y/N] `)) { c.print('Nothing was changed.'); return false; }
    mkdirSync(folder);
    made = true;
  }
  await remoteCommand('setup', undefined, folder, { ...c, starting: true });
  if (c.access.loadAccess().roots.length) return true;
  if (made) c.print(`The empty folder ${folder} was created and is still there.`);
  return false;
}

/**
 * Everything before the dashboard runs. `run` is false when there is nothing left to start. `root` is the project to open with it: only a
 * code project the person is standing in, so a general folder is never turned into one.
 */
export async function prepareStart(c: StartContext): Promise<{ run: boolean; root: string | null }> {
  c.requireTty('agentontrack start');
  if (!c.access.loadAccess().roots.length && !await giveFirstFolder(c)) { process.exitCode = 3; return { run: false, root: null }; }
  if (runningDashboard(c.home)) {
    c.print(`AgentOnTrack is already running. Opening ${SITE_DASHBOARD}\nIf the site asks for a code, press Enter in the window where AgentOnTrack is running, then type that code.\nIf it cannot connect, close that window and run: agentontrack start`);
    c.open(SITE_DASHBOARD);
    return { run: false, root: null };
  }
  return { run: true, root: existsSync(join(c.cwd, '.git')) && !c.unsuitable(c.cwd) ? c.cwd : null };
}

/** Best effort: the address and code are printed as well, so a computer with no browser is not stuck. */
export function openInBrowser(url: string, platform: NodeJS.Platform = process.platform): void {
  // The full path: by name alone, Windows would first run a rundll32.exe lying in the current folder.
  const rundll32 = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe');
  const [bin, args] = platform === 'win32' ? [rundll32, ['url.dll,FileProtocolHandler', url]] : platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(bin as string, args as string[], { detached: true, stdio: 'ignore' });
  child.on('error', () => { /* the printed address still works */ });
  child.unref();
}
