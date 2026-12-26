// Folder access from the phone, against a real file system with temporary home folders. On Windows the links are real junctions.
// The temporary folder is made next to this file, not in the system one: that is under AppData (or /var), which the rules refuse.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, parse, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addRoot, blockedReason, createFolder, DEFAULT_MAX_RUNS, FolderError, listFolders, loadAccess, projectAt, removeRoot, resolveForOpen, resolveUnder, rootLabels, setMaxRuns, type FolderEnv } from '../src/folders.js';

const WIN = process.platform === 'win32';
let tmp: string; let env: Required<FolderEnv>; let work: string;
const make = (...parts: string[]) => { const p = join(tmp, ...parts); mkdirSync(p, { recursive: true }); return p; };
const link = (target: string, at: string) => symlinkSync(target, at, 'junction');
const names = (id: string, segments: string[] = [], page?: number) => listFolders(id, segments, { ...env, page }).folders.map((f) => f.name);

beforeEach(() => {
  tmp = realpathSync.native(mkdtempSync(join(dirname(fileURLToPath(import.meta.url)), 'tmp-folders-')));
  env = { userHome: make('users', 'me'), home: make('users', 'me', '.agentontrack') };
  work = make('work');
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe('access.json', () => {
  it('has no roots by default, and adds, labels and removes them', () => {
    expect(loadAccess(env)).toEqual({ roots: [], maxRuns: DEFAULT_MAX_RUNS });
    const root = addRoot(work, env);
    expect(addRoot(work, env)).toEqual(root);
    setMaxRuns(7, env);
    expect(loadAccess(env)).toEqual({ roots: [root], maxRuns: 7 });
    expect(rootLabels(env)).toEqual([{ id: root.id, label: 'work' }]);
    expect(readdirSync(env.home)).toEqual(['access.json']);
    expect(() => setMaxRuns(11, env)).toThrow(FolderError);
    expect(removeRoot(work, env)).toBe(true);
    expect(removeRoot(root.id, env)).toBe(false);
    expect(() => resolveUnder(root.id, [], env)).toThrow(FolderError);
  });

  it('grants nothing when the file is corrupt or malformed', () => {
    for (const text of ['{', 'null', '{"roots":[{"id":"a","path":"relative","addedAt":""}]}', `{"roots":[],"maxRuns":99}`, JSON.stringify({ roots: [{ path: work }] })]) {
      writeFileSync(join(env.home, 'access.json'), text);
      expect(loadAccess(env)).toEqual({ roots: [], maxRuns: DEFAULT_MAX_RUNS });
    }
  });

  it('refuses a root that is blocked or missing', () => {
    for (const p of [env.home, make('work', '.ssh'), make('AppData'), make('work', 'node_modules'), join(tmp, 'nowhere')]) expect(() => addRoot(p, env)).toThrow(FolderError);
    expect(loadAccess(env).roots).toEqual([]);
  });
});

describe('listing and blocked folders', () => {
  it('returns folder names only, without the blocked ones', () => {
    for (const n of ['b', 'A', '.git', '.anything', 'node_modules', 'AppData', 'Windows', 'Program Files (x86)', 'ProgramData', '$Recycle.Bin', 'System Volume Information', 'Recovery']) make('work', n);
    writeFileSync(join(work, 'secret.txt'), 'x');
    const root = addRoot(work, env);
    expect(listFolders(root.id, [], env)).toEqual({ folders: [{ name: 'A' }, { name: 'b' }], more: false });
    for (const n of ['.git', 'node_modules', 'appdata', 'PROGRAM FILES (x86)']) expect(() => resolveUnder(root.id, [n], env)).toThrow(FolderError);
  });

  it('walks through the home folder and its parents but does not open them or show AgentOnTrack\'s data', () => {
    make('users', 'me', 'code');
    const root = addRoot(tmp, env);
    expect(names(root.id, ['users', 'me'])).toEqual(['code']);
    expect(() => resolveUnder(root.id, ['users', 'me', '.agentontrack'], env)).toThrow(FolderError);
    for (const segments of [[], ['users'], ['users', 'me']]) expect(() => resolveForOpen(root.id, segments, env)).toThrow(/home folder/);
    expect(resolveForOpen(root.id, ['users', 'me', 'code'], env).path).toBe(join(env.userHome, 'code'));
  });

  it('hides a data folder that is not a dot folder, and will not open what contains it', () => {
    const data = make('work', 'holder', 'aot-data');
    const custom = { ...env, home: data };
    const root = addRoot(work, custom);
    expect(listFolders(root.id, ['holder'], custom).folders).toEqual([]);
    expect(() => resolveUnder(root.id, ['holder', 'aot-data'], custom)).toThrow(FolderError);
    expect(() => resolveForOpen(root.id, ['holder'], custom)).toThrow(/own data/);
  });

  it('refuses a drive root as a project', () => {
    expect(blockedReason(parse(tmp).root, env)).toBeNull();
    const root = addRoot(parse(tmp).root, env);
    expect(() => resolveForOpen(root.id, [], env)).toThrow(/whole drive/);
  });

  it('pages 200 at a time', () => {
    for (let i = 0; i < 201; i++) make('work', `f${String(i).padStart(3, '0')}`);
    const root = addRoot(work, env);
    expect(listFolders(root.id, [], env)).toMatchObject({ more: true, folders: { length: 200 } });
    expect(listFolders(root.id, [], { ...env, page: 1 })).toEqual({ folders: [{ name: 'f200' }], more: false });
    expect(() => listFolders(root.id, [], { ...env, page: -1 })).toThrow(FolderError);
  });

  it('marks registered projects and refuses an overlapping one', () => {
    const app = make('work', 'group', 'app'); make('work', 'group', 'app', 'src'); make('work', 'other');
    const registered = [{ id: 'p1', root: app }];
    const root = addRoot(work, env);
    const list = (segments: string[]) => listFolders(root.id, segments, { ...env, registered }).folders;
    expect(list([])).toEqual([{ name: 'group', blocked: 'contains-project' }, { name: 'other' }]);
    expect(list(['group'])).toEqual([{ name: 'app', project: 'p1' }]);
    expect(list(['group', 'app'])).toEqual([{ name: 'src', blocked: 'inside-project' }]);
    expect(resolveForOpen(root.id, ['group', 'app'], { ...env, registered })).toEqual({ path: app, project: 'p1' });
    expect(() => resolveForOpen(root.id, ['group'], { ...env, registered })).toThrow(/contains a project/);
    expect(() => resolveForOpen(root.id, ['group', 'app', 'src'], { ...env, registered })).toThrow(/inside a project/);
    expect(resolveForOpen(root.id, ['other'], { ...env, registered })).toEqual({ path: join(work, 'other') });
    expect(projectAt(app + sep, registered)).toEqual({ project: 'p1' });
  });
});

describe('paths under a root', () => {
  it('takes plain segments only', () => {
    make('work', 'a', 'b');
    const root = addRoot(work, env);
    for (const bad of ['..', '.', '...', '', 'a/b', `..${sep}users`, 'a\0', tmp]) expect(() => resolveUnder(root.id, [bad], env), bad).toThrow(FolderError);
    expect(resolveUnder(root.id, ['a', 'b'], env)).toBe(join(work, 'a', 'b'));
  });

  it.runIf(WIN)('ignores case and refuses other Windows spellings', () => {
    make('work', 'Alpha Folder', 'Beta');
    const root = addRoot(work.toUpperCase(), env);
    expect(resolveUnder(root.id, ['alpha folder', 'BETA'], env).toLowerCase()).toBe(join(work, 'Alpha Folder', 'Beta').toLowerCase());
    for (const bad of ['Alpha Folder.', 'Alpha Folder ', 'Alpha Folder::$INDEX_ALLOCATION', 'ALPHAF~1', 'C:', 'nul']) expect(() => resolveUnder(root.id, [bad], env), bad).toThrow(FolderError);
    expect(projectAt(join(work, 'ALPHA FOLDER', 'beta'), [{ id: 'p', root: join(work, 'Alpha Folder') }])).toEqual({ blocked: 'inside-project' });
  });

  it('does not list, enter or add to a link or junction', () => {
    const outside = make('outside'); make('outside', 'private'); make('work', 'real');
    link(outside, join(work, 'out'));
    link(join(work, 'real'), join(work, 'alias'));
    const root = addRoot(work, env);
    expect(names(root.id)).toEqual(['real']);
    for (const segments of [['out'], ['out', 'private'], ['alias']]) {
      expect(() => resolveUnder(root.id, segments, env)).toThrow(/not followed/);
      expect(() => resolveForOpen(root.id, segments, env)).toThrow(FolderError);
      expect(() => createFolder(root.id, segments, 'x', env)).toThrow(FolderError);
    }
    expect(existsSync(join(outside, 'x'))).toBe(false);
  });

  it('checks again at each use when a folder or the root is swapped for a junction', () => {
    const outside = make('outside'); make('outside', 'sub'); make('work', 'a', 'sub');
    const root = addRoot(work, env);
    expect(resolveUnder(root.id, ['a', 'sub'], env)).toBe(join(work, 'a', 'sub'));
    renameSync(join(work, 'a'), join(work, 'a-old'));
    link(outside, join(work, 'a'));
    expect(() => resolveUnder(root.id, ['a', 'sub'], env)).toThrow(FolderError);
    renameSync(work, join(tmp, 'work-old'));
    link(outside, work);
    expect(() => listFolders(root.id, [], env)).toThrow(FolderError);
  });
});

describe('creating a folder', () => {
  it('creates exactly one folder with a plain name', () => {
    const root = addRoot(work, env);
    expect(createFolder(root.id, [], 'new app', env)).toBe(join(work, 'new app'));
    expect(createFolder(root.id, ['new app'], 'src', env)).toBe(join(work, 'new app', 'src'));
    expect(() => createFolder(root.id, [], 'new app', env)).toThrow(/already there/);
    expect(() => createFolder(root.id, ['missing'], 'x', env)).toThrow(FolderError);
    for (const bad of ['a/b', 'a\\b', '.', '..', '....', '.ssh', 'node_modules', 'AppData', 'trail.', 'trail ', '', 'x'.repeat(256)]) expect(() => createFolder(root.id, [], bad, env), bad).toThrow(FolderError);
    expect(readdirSync(work)).toEqual(['new app']);
  });

  it.runIf(WIN)('refuses reserved Windows names', () => {
    const root = addRoot(work, env);
    for (const bad of ['CON', 'nul', 'Aux.txt', 'com1', 'LPT9.old', 'a:b', 'what?']) expect(() => createFolder(root.id, [], bad, env), bad).toThrow(FolderError);
    expect(readdirSync(work)).toEqual([]);
  });
});

describe('the home folder and the cost of listing', () => {
  it('is not given to a phone, and nothing is made directly in it or above it', () => {
    make('users', 'me', 'code');
    expect(() => addRoot(env.userHome, env)).toThrow(/home folder/);
    const root = addRoot(tmp, env);
    for (const segments of [[], ['users'], ['users', 'me']]) expect(() => createFolder(root.id, segments, 'made', env), segments.join('/')).toThrow(/home folder/);
    expect(existsSync(join(env.userHome, 'made'))).toBe(false);
    expect(createFolder(root.id, ['users', 'me', 'code'], 'made', env)).toBe(join(env.userHome, 'code', 'made'));
  });

  it('asks the disk no more for many folders than for one', () => {
    make('work', 'one', 'f0');
    for (let i = 0; i < 300; i++) make('work', 'many', `f${i}`);
    const root = addRoot(work, env);
    const registered = [{ id: 'p', root: make('elsewhere') }];
    const native = realpathSync.native;
    let calls = 0;
    realpathSync.native = ((p: string) => { calls++; return native(p); }) as typeof native;
    try {
      const cost = (name: string) => { calls = 0; listFolders(root.id, [name], { ...env, registered }); return calls; };
      expect(cost('many')).toBe(cost('one'));
    } finally { realpathSync.native = native; }
  });
});
