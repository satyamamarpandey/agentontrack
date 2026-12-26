// Folders a person has let the phone reach (docs/product/REMOTE_FOLDERS.md, section 1). The grant is `<home>/access.json`, written only by
// actions taken at the computer. A phone names a root by id and a folder by path segments; it never sends or receives an absolute path, and it
// only ever sees folder names. Every path is resolved again at the time of use, and no symbolic link or junction is followed.
// These are checks made before a path is used, not an operating-system sandbox: a program already running as the user can change the disk between them.
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';
import { agentontrackHome, stateDirFor } from '@agentontrack/core';
import * as z from 'zod/v4';

export const DEFAULT_MAX_RUNS = 4;
export const PAGE_SIZE = 200;
const MAX_DEPTH = 64;
const WIN = process.platform === 'win32';
const FOLDS_CASE = WIN || process.platform === 'darwin';

/** Where the grant is kept and whose home folder the rules protect. The defaults are the real ones; tests pass temporary folders. */
export interface FolderEnv { home?: string; userHome?: string }
export interface AccessRoot { id: string; path: string; addedAt: string }
export interface Access { roots: AccessRoot[]; maxRuns: number }
/** What a registry entry must have to be considered. `Registered` from core fits. */
export interface ProjectRef { id: string; root: string }
export type Overlap = 'inside-project' | 'contains-project';
export interface FolderEntry { name: string; project?: string; blocked?: Overlap }
export interface FolderPage { folders: FolderEntry[]; more: boolean }

/** A refusal whose message is safe to show on the phone: it never carries an absolute path. */
export class FolderError extends Error {}

const MaxRuns = z.number().int().min(1).max(10);
const AccessSchema = z.object({
  roots: z.array(z.object({ id: z.string().min(1), path: z.string().refine((p) => isAbsolute(p)), addedAt: z.string() })),
  maxRuns: MaxRuns.default(DEFAULT_MAX_RUNS),
});

const accessPath = (env: FolderEnv) => join(env.home ?? agentontrackHome(), 'access.json');

/** A missing, unreadable or malformed file grants nothing. */
export function loadAccess(env: FolderEnv = {}): Access {
  try { return AccessSchema.parse(JSON.parse(readFileSync(accessPath(env), 'utf8'))); } catch { return { roots: [], maxRuns: DEFAULT_MAX_RUNS }; }
}

function saveAccess(access: Access, env: FolderEnv): void {
  const path = accessPath(env);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(access, null, 2), { mode: 0o600 });
    try { chmodSync(tmp, 0o600); } catch { /* Windows has no file modes */ }
    renameSync(tmp, path);
  } finally { rmSync(tmp, { force: true }); }
}

const fold = (p: string) => (FOLDS_CASE ? p.toLowerCase() : p);
const same = (a: string, b: string) => fold(a) === fold(b);
/** `inner` is `outer` or somewhere below it. */
function within(inner: string, outer: string): boolean {
  const i = fold(inner); const o = fold(outer);
  return i === o || i.startsWith(o.endsWith(sep) ? o : o + sep);
}
/** The real location of a path that may not exist yet. */
function realLocation(path: string): string {
  let cur = resolve(path);
  const tail: string[] = [];
  while (!existsSync(cur)) { const up = dirname(cur); if (up === cur) break; tail.unshift(basename(cur)); cur = up; }
  try { return join(realpathSync.native(cur), ...tail); } catch { return resolve(path); }
}

const BLOCKED_NAMES = new Set(['appdata', 'windows', 'programdata', '$recycle.bin', 'system volume information', 'recovery', 'node_modules']);
const blockedName = (name: string) => { const n = name.toLowerCase(); return n.startsWith('.') || n.startsWith('program files') || BLOCKED_NAMES.has(n); };
const UNIX_SYSTEM = /^\/(etc|bin|sbin|usr|var|proc|sys|dev|boot|lib[^/]*|System|Library|private\/etc|private\/var)(\/|$)/i;

/**
 * Why a real absolute folder is never shown, entered or created, or null. An ancestor of the home folder or of AgentOnTrack's data is not
 * refused here: a drive given as a root has to be walked through it to reach anything. `unopenable` keeps it from becoming a project.
 */
export function blockedReason(path: string, env: FolderEnv = {}): string | null {
  return reasonAt(path, resolved(env));
}

const resolved = (env: FolderEnv) => ({ userHome: realLocation(env.userHome ?? homedir()), dataHome: realLocation(env.home ?? agentontrackHome()) });

/** The same, with the two home folders already resolved and no disk access, so a whole listing costs what one folder does. */
function reasonAt(path: string, { userHome, dataHome }: { userHome: string; dataHome: string }): string | null {
  if (within(path, dataHome)) return 'That is AgentOnTrack\'s own data folder';
  if (path.slice(parse(path).root.length).split(sep).some((part) => part && blockedName(part))) return 'That folder holds settings, sign-ins, system files or installed packages';
  if (!WIN && UNIX_SYSTEM.test(path)) return 'That is a system folder';
  if (process.platform === 'darwin' && within(path, join(userHome, 'Library'))) return 'That folder holds settings and sign-ins';
  return null;
}

/** Why a folder that may be walked through cannot be a project (mirrors `unsuitableProjectRoot` in index.ts). */
function unopenable(path: string, env: FolderEnv): string | null {
  const refused = blockedReason(path, env);
  if (refused) return refused;
  if (dirname(path) === path) return 'A whole drive cannot be a project; choose a folder in it';
  if (within(realLocation(env.userHome ?? homedir()), path)) return 'The home folder, and a folder that contains it, cannot be a project';
  if (within(realLocation(env.home ?? agentontrackHome()), path)) return 'That folder contains AgentOnTrack\'s own data';
  return null;
}

/** Whether a folder is inside a registered project, or has one inside it. The project's own folder is neither. */
export function projectAt(path: string, registered: readonly ProjectRef[]): { project?: string; blocked?: Overlap } {
  return overlapOf(realLocation(path), realRoots(registered));
}

const realRoots = (registered: readonly ProjectRef[]) => registered.map((r) => ({ id: r.id, root: realLocation(r.root) }));

function overlapOf(real: string, roots: { id: string; root: string }[]): { project?: string; blocked?: Overlap } {
  const exact = roots.find((r) => same(r.root, real));
  if (exact) return { project: exact.id };
  if (roots.some((r) => within(real, r.root))) return { blocked: 'inside-project' };
  if (roots.some((r) => within(r.root, real))) return { blocked: 'contains-project' };
  return {};
}

function folderAt(path: string): string {
  let real: string;
  try {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new FolderError('Links and junctions are not followed');
    if (!stat.isDirectory()) throw new FolderError('No such folder');
    real = realpathSync.native(path);
  } catch (e) {
    if (e instanceof FolderError) throw e;
    throw new FolderError('No such folder');
  }
  // A link higher up, or a short 8.3 spelling, shows as a different real location.
  if (!same(real, path)) throw new FolderError('Links, junctions and other spellings of a folder are not followed');
  return real;
}

/** Why a single path segment is not a plain folder name, or null. */
function badSegment(name: string): string | null {
  if (typeof name !== 'string' || !name || name.length > 255) return 'A folder name has 1 to 255 characters';
  if (/^\.+$/.test(name)) return 'A folder name cannot be only dots';
  // eslint-disable-next-line no-control-regex
  if (/[/\\\x00-\x1f\x7f]/.test(name)) return 'A folder name cannot contain separators or control characters';
  if (!WIN) return null;
  if (/[:*?"<>|]/.test(name)) return 'A folder name cannot contain : * ? " < > |';
  if (/[. ]$/.test(name)) return 'A folder name cannot end with a dot or a space';
  if (/^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i.test(name)) return 'Windows reserves that name';
  return null;
}

function rootFolder(rootId: string, env: FolderEnv): string {
  const root = loadAccess(env).roots.find((r) => r.id === rootId);
  if (!root) throw new FolderError('No such folder root on this computer');
  const real = folderAt(resolve(root.path));
  const refused = blockedReason(real, env);
  if (refused) throw new FolderError(refused);
  return real;
}

/** The real folder for `segments` under a root, checked now. Call it again at each use; do not keep the result. */
export function resolveUnder(rootId: string, segments: readonly string[], env: FolderEnv = {}): string {
  if (!Array.isArray(segments) || segments.length > MAX_DEPTH) throw new FolderError('That path is not a list of folder names');
  const root = rootFolder(rootId, env);
  let cur = root;
  for (const segment of segments) {
    const bad = badSegment(segment);
    if (bad) throw new FolderError(bad);
    cur = folderAt(join(cur, segment));
    const refused = blockedReason(cur, env);
    if (refused) throw new FolderError(refused);
  }
  if (!within(cur, root)) throw new FolderError('That folder is outside the root');
  return cur;
}

/** One level of folder names under a root, 200 to a page, with the registered projects marked. Pages count from 0. */
export function listFolders(rootId: string, segments: readonly string[], opts: FolderEnv & { page?: number; registered?: readonly ProjectRef[] } = {}): FolderPage {
  const page = opts.page ?? 0;
  if (!Number.isInteger(page) || page < 0) throw new FolderError('No such page');
  const dir = resolveUnder(rootId, segments, opts);
  let names: string[];
  try {
    names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.isSymbolicLink()).map((e) => e.name);
  } catch { throw new FolderError('The computer cannot read that folder'); }
  // A phone may ask often, and a folder may hold many thousands: both home folders and the projects are resolved once, not once for each name.
  const homes = resolved(opts);
  names = names.filter((n) => !badSegment(n) && !reasonAt(join(dir, n), homes)).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }) || (a < b ? -1 : 1));
  const start = page * PAGE_SIZE;
  const roots = realRoots(opts.registered ?? []);
  return {
    // `dir` is a real path and no name here is a link, so each is real as it stands.
    folders: names.slice(start, start + PAGE_SIZE).map((name) => ({ name, ...overlapOf(join(dir, name), roots) })),
    more: names.length > start + PAGE_SIZE,
  };
}

/** Creates one folder inside an existing one and returns its real path. */
export function createFolder(rootId: string, segments: readonly string[], name: string, env: FolderEnv = {}): string {
  const bad = badSegment(name) ?? (WIN ? null : /[. ]$/.test(name) ? 'A folder name cannot end with a dot or a space' : null);
  if (bad) throw new FolderError(bad);
  const parent = resolveUnder(rootId, segments, env);
  if (within(realLocation(env.userHome ?? homedir()), parent)) throw new FolderError('A folder cannot be made from a phone directly in the home folder, or in a folder that contains it');
  const target = join(parent, name);
  const refused = blockedReason(target, env);
  if (refused) throw new FolderError(refused);
  try { mkdirSync(target); } catch (e) {
    throw new FolderError((e as NodeJS.ErrnoException).code === 'EEXIST' ? 'Something with that name is already there' : 'The computer could not create that folder');
  }
  try { return resolveUnder(rootId, [...segments, name], env); } catch (e) {
    try { rmdirSync(target); } catch { /* only an empty folder is removed */ }
    throw e;
  }
}

/** The folder to open as a project, checked now. `project` is set when it already is one; otherwise the caller registers `path`. */
export function resolveForOpen(rootId: string, segments: readonly string[], opts: FolderEnv & { registered?: readonly ProjectRef[] } = {}): { path: string; project?: string } {
  const path = resolveUnder(rootId, segments, opts);
  const refused = unopenable(path, opts);
  if (refused) throw new FolderError(refused);
  const at = projectAt(path, opts.registered ?? []);
  if (at.blocked) throw new FolderError((at.blocked === 'inside-project' ? 'That folder is inside a project that is already registered' : 'That folder contains a project that is already registered') + '. At your computer, "agentontrack project remove" takes one off the list');
  return at.project ? { path, project: at.project } : { path };
}

/** For a command or dashboard action at the computer only. Adding a root that is already there returns it. */
export function addRoot(path: string, env: FolderEnv = {}): AccessRoot {
  let real: string;
  try { real = realpathSync.native(resolve(path)); if (!lstatSync(real).isDirectory()) throw new Error(); } catch { throw new FolderError('No such folder'); }
  const refused = blockedReason(real, env);
  if (refused) throw new FolderError(refused);
  if (same(real, realLocation(env.userHome ?? homedir()))) throw new FolderError('The home folder cannot be given to a phone; give a folder inside it');
  const access = loadAccess(env);
  const existing = access.roots.find((r) => same(r.path, real));
  if (existing) return existing;
  const root = { id: `root_${randomBytes(6).toString('hex')}`, path: real, addedAt: new Date().toISOString() };
  saveAccess({ ...access, roots: [...access.roots, root] }, env);
  return root;
}

/** For a command or dashboard action at the computer only. Takes a root id or its path. */
export function removeRoot(idOrPath: string, env: FolderEnv = {}): boolean {
  const access = loadAccess(env);
  const real = realLocation(idOrPath);
  const roots = access.roots.filter((r) => r.id !== idOrPath && !same(r.path, real));
  if (roots.length === access.roots.length) return false;
  saveAccess({ ...access, roots }, env);
  return true;
}

export function setMaxRuns(maxRuns: number, env: FolderEnv = {}): void {
  if (!MaxRuns.safeParse(maxRuns).success) throw new FolderError('The number of runs at once is 1 to 10');
  saveAccess({ ...loadAccess(env), maxRuns }, env);
}

/** Kept in the project's state folder: this project was opened from a phone, and which agents have been connected for it without being asked. */
const openedPath = (root: string) => join(stateDirFor(root), 'phone-opened.json');
export function phoneOpened(root: string): { connected: string[] } | null {
  try { const o = JSON.parse(readFileSync(openedPath(root), 'utf8')); return { connected: Array.isArray(o.connected) ? o.connected : [] }; } catch { return null; }
}
export function markPhoneOpened(root: string, connected: string[] = phoneOpened(root)?.connected ?? []): void {
  mkdirSync(stateDirFor(root), { recursive: true });
  writeFileSync(openedPath(root), JSON.stringify({ connected: [...new Set(connected)] }), { mode: 0o600 });
}

/** Whether a folder is still under a root the person granted. Removing the root ends this at once. */
export function underAccessRoot(path: string, env: FolderEnv = {}): boolean {
  return !blockedReason(path, env) && loadAccess(env).roots.some((r) => within(realLocation(path), realLocation(r.path)));
}

/** What the phone is told about the roots: an id and a short name, never the path. */
export function rootLabels(env: FolderEnv = {}): { id: string; label: string }[] {
  return loadAccess(env).roots.map((r) => ({ id: r.id, label: basename(r.path) || r.path }));
}
