import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { awkProgramSafe, sedScriptSafe } from './isolation-programs.js';

/*
 * What a tool call in an isolated project reaches for outside its folder (docs/product/REMOTE_FOLDERS.md, section 2). It reads the call and the file
 * system's links; it runs nothing. Anything it cannot read in a shell command is a reason to refuse. It is not an operating-system sandbox: what a
 * script does once it is running is not seen here.
 */

export interface IsolationCall {
  runtime: string;
  tool: string;
  /** The tool's input as the host gave it. ACP calls pass {name, title, kind, input, paths}. */
  rawInput?: unknown;
  effects: { kind: string; target: string }[];
  cwd: string;
}

type Dialect = 'bash' | 'ps' | 'cmd';
type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {});
const WIN = process.platform === 'win32';
const FOLD = WIN || process.platform === 'darwin';
const fold = (p: string) => (FOLD ? p.toLowerCase() : p);
const MAX_COMMAND = 50_000;

export function isWithin(path: string, root: string): boolean {
  const p = fold(path); const r = fold(root);
  return p === r || p.startsWith(r.endsWith(sep) ? r : `${r}${sep}`);
}

/** Why a path cannot be judged as written, or null. */
const badForm = (p: string): string | null => {
  if (p.includes('\0')) return 'it holds a zero byte';
  if (p.startsWith('~')) return 'it names a home folder';
  if (WIN && /^[A-Za-z]:(?![\\/])/.test(p)) return 'it is relative to a drive\'s own current folder';
  // Windows drops trailing dots and spaces, so ".. " can be "..". "..." stays (it is how Go names a tree).
  if (p.split(/[\\/]/).some((s) => (s !== '..' && s !== '...' && /^\.\.[ .]*$/.test(s)) || s.startsWith('..:'))) return 'it spells ".." in another way';
  return null;
};

/** Follows links one part at a time, the way the system does, so "link/.." is the parent of the link's target. */
function physical(abs: string): string | null {
  const top = parse(abs).root;
  let cur = top;
  const parts = abs.slice(top.length).split(WIN ? /[\\/]+/ : /\/+/).filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i]!;
    if (seg === '.') continue;
    if (seg === '..') { cur = dirname(cur); continue; }
    if (/[*?[]/.test(seg)) {
      // ".*" can match "..", and a ".." after a wildcard starts from a folder nobody can name here.
      if (seg.startsWith('.') || parts.slice(i).includes('..')) return null;
      return join(cur, ...parts.slice(i));
    }
    const next = join(cur, seg);
    try { cur = realpathSync.native(next); } catch {
      // A link whose target does not exist yet still sends a write to that target.
      try { if (lstatSync(next).isSymbolicLink()) return null; } catch { /* does not exist */ }
      cur = next;
    }
  }
  return cur;
}

/** Why `raw`, used from `cwd`, is not inside any of `roots`, or null when it is. */
export function outsideReason(raw: string, cwd: string, roots: string[]): string | null {
  let p = raw;
  const long = /^[\\/]{2}\?[\\/]([A-Za-z]:[\\/].*)$/.exec(p);
  if (long) p = long[1]!;
  else if (WIN && /^[\\/]{2}/.test(p) && !roots.some((r) => r.startsWith('\\\\'))) return `${raw} is a network or device path`;
  const bad = badForm(p);
  if (bad) return `${raw}: ${bad}`;
  const glued = isAbsolute(p) ? p : `${cwd}${sep}${p}`;
  // Windows collapses ".." in the text before following links; other systems follow first. Both readings must stay inside.
  for (const abs of [resolve(glued), isAbsolute(p) ? p : `${resolve(cwd)}${sep}${p}`]) {
    const real = physical(abs);
    if (real === null) return `${raw} cannot be followed to one place`;
    if (!roots.some((r) => isWithin(real, r))) return `${raw} is outside the project folder`;
  }
  return null;
}

/** Git Bash spells D:\x as /d/x and the temp folder as /tmp. */
const msys = (p: string): string => {
  if (!WIN) return p;
  const d = /^\/(?:cygdrive\/)?([a-zA-Z])(?=\/|$)(.*)$/.exec(p);
  if (d) return `${d[1]!.toUpperCase()}:${d[2] || '/'}`;
  const t = /^\/tmp(?=\/|$)(.*)$/.exec(p);
  return t ? `${tmpdir()}${t[1]}` : p;
};

// Shell ------------------------------------------------------------------------------------------

interface Word { v: string; quoted: boolean; here?: boolean }
interface Segment { words: Word[]; redirects: Word[]; next: string; pipedFrom: boolean; stdin: boolean }
class Unreadable extends Error {}
const no = (why: string): never => { throw new Unreadable(why); };

const EXPANDS = /[A-Za-z0-9_{(?@*#$!'"-]/;

function lex(cmd: string, d: Dialect, winPaths: boolean): Segment[] {
  const out: Segment[] = [];
  let words: Word[] = []; let redirects: Word[] = [];
  let v = ''; let has = false; let quoted = false; let redirect = false; let stdin = false; let piped = false;
  let heredocs: { end: string; literal: boolean; tabs: boolean }[] = [];
  const end = () => {
    if (!has) return;
    (redirect ? redirects : words).push({ v, quoted });
    redirect = false; v = ''; has = false; quoted = false;
  };
  const cut = (next: string) => {
    end();
    if (words.length || redirects.length) out.push({ words, redirects, next, pipedFrom: piped, stdin });
    else if (out.length && next !== ';') out[out.length - 1]!.next = next;
    words = []; redirects = []; stdin = false; redirect = false; piped = next === '|';
  };
  // PowerShell and cmd end a line, and so a comment, at a carriage return on its own.
  if (d !== 'bash') cmd = cmd.replace(/\r\n?/g, '\n');
  const dollar = (i: number) => { if (EXPANDS.test(cmd[i + 1] ?? '')) no('it uses a variable or a substitution, whose value cannot be known'); };

  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!;
    if (d === 'ps' && /[‘-‟]/.test(c)) no('it uses typographic quotes');
    if (c === "'" && d !== 'cmd') {
      has = true; quoted = true;
      let j = i + 1;
      for (; j < cmd.length; j++) {
        if (cmd[j] !== "'") { v += cmd[j]; continue; }
        if (d === 'ps' && cmd[j + 1] === "'") { v += "'"; j++; continue; }
        break;
      }
      if (j >= cmd.length) no('a quote is not closed');
      i = j; continue;
    }
    if (c === '"') {
      has = true; quoted = true;
      let j = i + 1;
      for (; j < cmd.length; j++) {
        const q = cmd[j]!;
        if (q === '"') { if (d === 'ps' && cmd[j + 1] === '"') { v += '"'; j++; continue; } break; }
        if (d === 'bash' && q === '\\' && '$`"\\\n'.includes(cmd[j + 1] ?? ' ')) { if (cmd[j + 1] !== '\n') v += cmd[j + 1]; j++; continue; }
        if (q === '`') no('it uses a backtick');
        // "$(cat <<'EOF' ... EOF)" is how agents write a long message. With the delimiter quoted it is plain text and runs nothing but cat.
        const text = d === 'bash' && q === '$' ? /^\$\(cat <<'(\w+)'(\r?)\n/.exec(cmd.slice(j)) : null;
        if (text) {
          const after = cmd.slice(j + text[0].length);
          const stop = new RegExp(`(^|\\n)${text[1]}${text[2]}\\n[ \\t]*\\)(?=")`).exec(after);
          // The first line that is the delimiter ends the text; anything but ")" after it is another command.
          const first = new RegExp(`(^|\\n)${text[1]}${text[2]}(?=\\n|$)`).exec(after);
          if (stop && first && first.index === stop.index) { v += after.slice(0, stop.index); j += text[0].length + stop.index + stop[0].length - 1; continue; }
        }
        if (q === '$' && d !== 'cmd' && cmd[j + 1] !== '"') dollar(j);
        v += q;
      }
      if (j >= cmd.length) no('a quote is not closed');
      i = j; continue;
    }
    if (d === 'ps' && c === '@' && !has && (cmd[i + 1] === "'" || cmd[i + 1] === '"')) {
      const q = cmd[i + 1]!;
      const close = cmd.indexOf(`\n${q}@`, i + 2);
      if (close < 0) no('a here-string is not closed');
      const body = cmd.slice(i + 2, close);
      if (q === '"' && /[$`]/.test(body)) no('a here-string uses a variable');
      words.push({ v: body.replace(/^\r?\n/, ''), quoted: true, here: true });
      i = close + 2; continue;
    }
    if (d === 'cmd' && c === '^') no('it uses a cmd escape');
    if (c === '`') no('it uses a backtick');
    if (c === '$' && d !== 'cmd') { dollar(i); v += c; has = true; continue; }
    if (c === '\\' && d === 'bash') {
      if (cmd[i + 1] === '\n') { i++; continue; }
      if (cmd[i + 1] === '\r' && cmd[i + 2] === '\n') { i += 2; continue; }
      // Where the shell is not known, a Windows path keeps its separators.
      if (winPaths && /^[A-Za-z]:|^\.{1,2}$/.test(v)) { v += c; continue; }
      if (i + 1 < cmd.length) { v += cmd[++i]; has = true; quoted = true; continue; }
    }
    if (c === '#' && !has && d !== 'cmd') { while (i + 1 < cmd.length && cmd[i + 1] !== '\n') i++; continue; }
    if (c === '\n') {
      cut(';');
      for (const h of heredocs) {
        let j = i + 1;
        for (;;) {
          if (j >= cmd.length) no('a here-document is not closed');
          const stop = cmd.indexOf('\n', j); const line = cmd.slice(j, stop < 0 ? cmd.length : stop);
          j = stop < 0 ? cmd.length : stop + 1;
          // Only the exact line ends it, as in the shell: " EOF" is still part of the text.
          if ((h.tabs ? line.replace(/^\t+/, '') : line) === h.end) break;
          if (!h.literal && /\$\(|`/.test(line)) no('a here-document runs a command');
        }
        i = j - 1;
      }
      heredocs = []; continue;
    }
    // To cmd, ";" and "," only separate words.
    if (/\s/.test(c) || (d === 'cmd' && (c === ';' || c === ','))) { end(); continue; }
    if (c === '{') { if (cmd[i + 1] === '}') { v += '{}'; has = true; i++; continue; } no('it uses braces, which can spell other paths'); }
    if (c === '}' || c === '(' || c === ')') no('it groups or computes values with brackets');
    if (c === ';') { cut(';'); continue; }
    if (c === '&') {
      if (cmd[i + 1] === '&') { i++; cut('&&'); continue; }
      if (cmd[i + 1] === '>') continue;
      cut('&'); continue;
    }
    if (c === '|') { if (cmd[i + 1] === '|') { i++; cut('||'); } else { if (cmd[i + 1] === '&') i++; cut('|'); } continue; }
    if (c === '<') {
      if (cmd[i + 1] === '#' && d === 'ps') no('it uses a block comment');
      if (cmd[i + 1] === '(') no('it substitutes a command');
      end(); stdin = true;
      if (cmd[i + 1] === '<' && cmd[i + 2] !== '<') {
        const m = /^<<-?[ \t]*(['"\\]?)([A-Za-z_][\w-]*)['"]?(?=[\s;&|<>]|$)/.exec(cmd.slice(i));
        if (!m) no('a here-document cannot be read');
        heredocs.push({ end: cmd[i + m![0].length] === '\r' ? `${m![2]}\r` : m![2]!, literal: !!m![1], tabs: cmd[i + 2] === '-' });
        i += m![0].length - 1; continue;
      }
      if (cmd[i + 1] === '<') { i += 2; continue; }
      if (cmd[i + 1] === '>') i++;
      redirect = true; continue;
    }
    if (c === '>') {
      if (/^(\d|\*)$/.test(v) && !quoted) { v = ''; has = false; }
      end();
      if (cmd[i + 1] === '(') no('it substitutes a command');
      if (cmd[i + 1] === '>' || cmd[i + 1] === '|') i++;
      if (cmd[i + 1] === '&') { const m = /^&(\d|-)(?![^\s;&|<>])/.exec(cmd.slice(i + 1)); if (m) { i += m[0].length; continue; } i++; }
      redirect = true; continue;
    }
    v += c; has = true;
  }
  cut(';');
  return out;
}

const nameOf = (w: string) => w.replace(/^.*[\\/]/, '').toLowerCase().replace(/\.(exe|cmd|bat|com|ps1)$/, '');
const list = (s: string) => new Set(s.split(' '));
const REFUSED = list('ed ex vi vim nvim emacs gdb lldb expect tclsh wish m4 script flock setsid watch chroot unshare nsenter strace ltrace at batch tmux screen busybox lua luajit rscript osascript eval iex invoke-expression invoke-command icm xargs wsl mklink ln subst net new-psdrive setx reg regedit schtasks crontab alias set-alias new-alias doskey trap coproc parallel if then else elif fi for foreach foreach-object % ? while until do done case esac function select filter switch');
const PREFIX = list('sudo command time nohup nice exec env stdbuf timeout ! builtin');
const SHELL_PROGRAMS = list('bash sh zsh dash ksh fish');
const INTERPRETERS: Record<string, RegExp> = {
  node: /^(-[a-z]*[ep][a-z]*|--eval|--print)(=|$)/, bun: /^(-e|-p|--eval|--print)(=|$)/, deno: /^(eval|repl)$/,
  python: /^-[A-Za-z]*c/, python3: /^-[A-Za-z]*c/, py: /^-[A-Za-z]*c/, ruby: /^-[a-z]*e/, perl: /^-[A-Za-z0-9]*[eE]/, php: /^-[rRBE]/,
};
const CD = list('cd chdir set-location sl pushd push-location');
const SEARCHERS = list('grep egrep fgrep rg findstr select-string');
const AWKS = list('awk gawk mawk nawk');
const SEDS = list('sed gsed');
/** What find may hand each file it found to. Each is judged again as a command of its own. */
const FIND_RUNS = list('cat head tail wc ls stat file grep egrep fgrep rg sed awk gawk rm cp mv chmod touch md5sum sha1sum sha256sum du basename dirname echo printf dos2unix prettier eslint gofmt');
/** Commands that only look. Anything else that names a hook folder is refused. */
const LOOKS = list('cat head tail less more ls dir grep egrep fgrep rg findstr select-string wc stat file diff cmp type get-content gc get-childitem gci get-item gi test-path resolve-path du md5sum sha256sum echo printf write-output write-host cd chdir set-location sl pushd push-location [ test realpath readlink tree');
const MOVES = list('mv move move-item mi ren rename rename-item rni rm remove-item ri del erase rd rmdir unlink');
const HOOK_DIRS = list('.claude .codex .hermes .cursor .gemini .devin .opencode .kiro .cline .clinerules .continue .roo .qwen .kimi .vibe .goose .junie .augment .agents');
const HOOK_GITHUB = list('hooks copilot');
const HOOK_FILES = ['.claude', '.codex', 'settings.json', 'settings.local.json', 'hooks.json', 'config.toml'];

/** Whether a path is, or is inside, a folder an agent's hooks are set in. */
function inHookFolder(rel: string): boolean {
  const parts = rel.split(/[\\/]+/).filter(Boolean).map((p) => p.toLowerCase().replace(/:.*$/, '').replace(/(?<=[^. ])[. ]+$/, ''));
  for (let i = 0; i < parts.length; i++) {
    // Claude Code keeps its own worktrees under .claude; the files in one are ordinary files.
    if (parts[i] === '.claude' && parts[i + 1] === 'worktrees' && parts.length > i + 3) { i += 2; continue; }
    if (HOOK_DIRS.has(parts[i]!) || (parts[i] === '.github' && (parts.length === i + 1 || HOOK_GITHUB.has(parts[i + 1]!)))) return true;
  }
  return false;
}

/** Whether the last part of a path is a wildcard that the name of a hook folder fits. */
function takesHookFolder(path: string): boolean {
  const last = /[^\\/]*$/.exec(path)![0];
  if (!/[*?]/.test(last)) return false;
  const re = new RegExp(`^${last.replace(/\.\*$/, '*').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
  return [...HOOK_DIRS, '.github'].some((d) => re.test(d));
}

/** Why changing `path` could remove or rewrite the gate, or null. `moving` also covers a folder that holds the whole project. */
function hookReason(path: string, cwd: string, roots: string[], moving: boolean): string | null {
  const why = `${path} is where the hooks that keep this project isolated are set`;
  if (path.split(/[\\/]/).some((s) => s.startsWith('.') && s !== '.' && s !== '..' && /[*?[]/.test(s))) return why;
  const abs = resolve(cwd, path);
  const real = physical(abs) ?? abs;
  const root = roots.filter((r) => isWithin(real, r)).sort((a, b) => b.length - a.length)[0];
  if (root && inHookFolder(real.slice(root.length))) return why;
  if (moving && roots.some((r) => isWithin(r, real))) return `${path} holds the hooks that keep this project isolated`;
  return null;
}

/** git finds a repository above the folder it runs in, and would then read and write files outside the project. */
function inOuterRepository(root: string): boolean {
  if (existsSync(join(root, '.git'))) return false;
  for (let dir = dirname(root); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return true;
    if (dirname(dir) === dir) return false;
  }
}
const PRINTERS = list('echo printf write-output write-host');
const WIN_SWITCHES = list('dir del erase rd rmdir copy move xcopy robocopy findstr type ren rename md mkdir cmd msbuild tasklist taskkill where attrib fc sort more');
const URL_RE = /^[a-z][a-z0-9+.-]+:\/\//i;
const DEVICE = /^(\/dev\/(null|stdin|stdout|stderr)|nul)$/i;
/** A piece of text that reads as a way out: absolute, a home folder, or "..". */
const ESCAPES = /^([\\/]|~|[A-Za-z]:|\.\.([\\/]|$))|[\\/]\.\.([\\/]|$)/;

interface Ctx { roots: string[]; dialect: Dialect; winPaths: boolean; depth: number; /** The pipeline so far began with a listing, whose items are inside the folder it listed. */ listed?: boolean; /** That listing was of the project folder itself, hook folders included. */ listedRoot?: boolean }
/** PowerShell commands that take a piped string as a path. */
const BINDS_PATHS = new Set('remove-item rm del ri rd rmdir erase get-childitem gci ls dir get-item gi copy-item cp copy cpi move-item mv move mi'.split(' '));
const LISTS = new Set('get-childitem gci ls dir get-item gi'.split(' '));

/** Where programs are installed. Only the program being run may live there. */
function isProgram(path: string): boolean {
  if (/^\/(usr|bin|opt|sbin)\//.test(path)) return true;
  if (!isAbsolute(path)) return false;
  const dirs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.SystemRoot, dirname(process.execPath), ...(process.env.PATH ?? process.env.Path ?? '').split(WIN ? ';' : ':')];
  const real = physical(path);
  return !!real && dirs.some((d) => !!d && isAbsolute(d) && parse(d).root !== resolve(d) && isWithin(real, resolve(d)));
}

/** PowerShell and cmd take "\" as a separator on every system; outside Windows the file system calls do not. */
const slashed = (p: string, d: Dialect): string => (WIN || d === 'bash' ? p : p.replace(/\\/g, '/'));

function check(path: string, cwds: string[], ctx: Ctx): void {
  const p = slashed(ctx.dialect === 'ps' ? path : msys(path), ctx.dialect);
  for (const cwd of cwds) {
    const why = outsideReason(p, cwd, ctx.roots);
    if (why) no(why);
  }
}

/** One argument of a command: the whole of it, and any path carried inside it. */
function checkWord(word: string, head: string, cwds: string[], ctx: Ctx): void {
  if (!word || DEVICE.test(word)) return;
  if (/^file:/i.test(word) || /[=@]file:/i.test(word)) no(`${word} is a file address`);
  if (URL_RE.test(word)) return;
  if (ctx.dialect === 'ps' && (/::/.test(word) || /^(env|variable|function|alias|temp|hklm|hkcu|cert|wsman):/i.test(word) || /^[A-Za-z]{2,}:\\/.test(word))) no(`${word} is not a file in this folder`);
  if (ctx.dialect !== 'bash' && WIN_SWITCHES.has(head) && /^\/{1,2}[A-Za-z?]+(:[^\\/]*)?$/.test(word)) return;
  if (word.startsWith('-')) {
    const glued = /^-[A-Za-z](.+)$/.exec(word)?.[1];
    if (glued && (/^([\\/~]|[A-Za-z]:[\\/])/.test(glued) || /(^|[\\/])\.\.([\\/]|$)/.test(glued))) check(glued, cwds, ctx);
  } else check(word.replace(/^@(?=.)/, ''), cwds, ctx);
  // One path under the project, spaces and all, was judged whole above; cut at its spaces it would read as some other folder.
  const flat = (p: string) => fold(p.replace(/\\/g, '/'));
  if (!/["'=;<>|]/.test(word) && ctx.roots.some((r) => flat(msys(word)).startsWith(`${flat(r)}/`))) return;
  for (const piece of word.split(/[\s"'=,;()<>|]+|(?<!(?:^|[\s"'=@,])[A-Za-z]):/)) {
    const q = piece.replace(/^@/, '');
    if (q !== word && ESCAPES.test(q) && !DEVICE.test(q)) check(q, cwds, ctx);
  }
}

function analyze(command: string, start: string[], ctx: Ctx): void {
  if (command.length > MAX_COMMAND) no('it is too long to read');
  if (ctx.depth > 4) no('it nests shells too deeply');
  for (const m of command.matchAll(/%([A-Za-z_(][\w()]*)(:[^%\n]*)?%([\\/]?)/g)) {
    const name = m[1]!.toLowerCase();
    if (m[3] || ['cd', 'appdata', 'localappdata', 'userprofile', 'homedrive', 'homepath'].includes(name) || Object.keys(process.env).some((k) => k.toLowerCase() === name)) no(`%${m[1]}% is an environment variable`);
  }
  let cwds = [...start];
  const before = new Set(start);
  let listed = false;
  let listedRoot = false;
  let previous = ';';
  for (const seg of lex(command, ctx.dialect, ctx.winPaths)) {
    // A quoted string that starts a pipeline was checked as a path itself.
    if (!seg.pipedFrom) {
      listed = LISTS.has(nameOf(seg.words[0]?.v ?? '')) || !!seg.words[0]?.quoted;
      const where = seg.words.slice(1).filter((w) => !w.v.startsWith('-')).map((w) => w.v);
      listedRoot = listed && !seg.words[0]?.quoted && (where.length ? where : ['.']).some((p) => cwds.some((c) => ctx.roots.some((r) => isWithin(r, resolve(c, slashed(p, ctx.dialect))))));
    }
    ctx = { ...ctx, listed, listedRoot };
    // A cd that may not run, or runs in a shell of its own, adds a folder the next command may be in; it does not replace the one before.
    const sure = !seg.pipedFrom && previous !== '||' && seg.next !== '|' && seg.next !== '&' && CD.has(nameOf(seg.words[0]?.v ?? ''));
    previous = seg.next;
    one(seg, cwds, ctx, (next) => { for (const c of cwds) before.add(c); cwds = sure ? next : [...new Set([...cwds, ...next])]; });
    // Only "&&" proves the folder was changed. Anything else may run from where it was before.
    if (seg.next !== '&&') cwds = [...new Set([...cwds, ...before])];
  }
}

function one(seg: Segment, cwds: string[], ctx: Ctx, moveTo: (next: string[]) => void): void {
  for (const r of seg.redirects) checkWord(r.v, '', cwds, ctx);
  const words = [...seg.words];
  for (;;) {
    const w = words[0];
    if (!w) return;
    const assign = /^[A-Za-z_]\w*=(.*)$/s.exec(w.v);
    if (assign) { if (assign[1]) checkWord(assign[1], '', cwds, ctx); words.shift(); continue; }
    if (PREFIX.has(nameOf(w.v))) {
      if (/[\\/]/.test(w.v) && !isProgram(msys(w.v))) check(w.v, cwds, ctx);
      words.shift();
      while (words[0] && (words[0].v.startsWith('-') || /^\d+[smhd]?$/.test(words[0].v))) {
        // An option that takes a word of its own would leave that word looking like the program.
        const flag = words.shift()!.v;
        if (flag.startsWith('-') && !/^(-[0-9inpE]+|--)$/.test(flag)) no(`"${nameOf(w.v)} ${flag}" cannot be read`);
      }
      continue;
    }
    break;
  }
  const first = words[0]!;
  let head = first.v;
  if (ctx.dialect === 'cmd') head = head.replace(/^@/, '');
  const rest = words.slice(1);
  if (head === '.' || head.toLowerCase() === 'source') { if (!rest.length) no('it sources nothing that can be read'); for (const w of rest) checkWord(w.v, '', cwds, ctx); return; }
  const name = nameOf(head).replace(/^(python|pypy)w?[\d.]*$/, 'python');
  if (/^(cd|chdir|sl)[.\\/]/i.test(head)) no(`"${head}" leaves the folder`);
  // cmd reads "dir.." as "dir ..".
  if (ctx.dialect === 'cmd' && /^(dir|type|del|erase|copy|move|md|mkdir|rd|rmdir|ren|rename|start|pushd|more|tree)(\.|\\|\/[./]|[=+[\]])/i.test(head)) no(`"${head}" hides the folder it works on`);
  if (REFUSED.has(name)) no(`"${name}" hides which files it touches`);
  if (/^[A-Za-z]:$/.test(head)) no('it changes drive');
  if (/[*?[]/.test(head) && head !== '[' && head !== '[[') no('the program name is a wildcard');
  // A quoted string handed to a pipe is a value, not a program: "..\x" | Get-Content reads it.
  if (first.here || (first.quoted && seg.next === '|' && ctx.dialect === 'ps')) checkWord(head, '', cwds, ctx);
  else if (/[\\/]/.test(head) && !isProgram(slashed(ctx.dialect === 'ps' ? head : msys(head), ctx.dialect))) check(head, cwds, ctx);

  const args = rest.map((w) => w.v);
  const operands = args.filter((a) => !a.startsWith('-'));
  const inner = (text: string, dialect: Dialect) => analyze(text, cwds, { ...ctx, dialect, depth: ctx.depth + 1 });

  // A wrapper this does not know (cross-env, npx) in front of a shell or an interpreter that is handed code.
  if (!PRINTERS.has(name)) args.forEach((a, k) => {
    const n = nameOf(a); const flag = args[k + 1] ?? '';
    if ((SHELL_PROGRAMS.has(n) && /^-[a-z]*c$/.test(flag)) || (Object.hasOwn(INTERPRETERS, n) && INTERPRETERS[n]!.test(flag))) no(`${n} is given code behind another program, which cannot be read`);
  });
  if (ctx.dialect === 'ps' && seg.pipedFrom && BINDS_PATHS.has(name) && !ctx.listed) no(`"${name}" would take its paths from a pipeline that cannot be read`);
  if (SHELL_PROGRAMS.has(name)) {
    const i = args.findIndex((a) => /^-[a-z]*c$/.test(a));
    if (i >= 0 && rest[i + 1]) {
      if (rest[i + 1]!.quoted) { inner(args[i + 1]!, 'bash'); for (const a of args.slice(i + 2)) checkWord(a, name, cwds, ctx); }
      else inner(args.slice(i + 1).join(' '), 'bash');
      return;
    }
    if (args.length === 1 && /^--(version|help)$/.test(args[0]!)) return;
    if (!operands.length || seg.stdin) no(`${name} would read its commands from somewhere unseen`);
  }
  if (name === 'powershell' || name === 'pwsh') {
    for (let i = 0; i < args.length; i++) {
      const a = args[i]!.toLowerCase();
      if (/^[-/](e|ec|en[a-z]*)$/.test(a)) no('the command is encoded');
      if (/^-(c|co[a-z]*)$/.test(a)) { inner(args.slice(i + 1).join(' '), 'ps'); return; }
      if (/^-(f|fi[a-z]*)$/.test(a)) { for (const x of args.slice(i + 1)) checkWord(x, name, cwds, ctx); return; }
      if (/^-(ex[a-z]*|ep|w[a-z]*|v[a-z]*|outputformat|of|inputformat|if)$/.test(a)) { i++; continue; }
      if (!a.startsWith('-')) { inner(args.slice(i).join(' '), 'ps'); return; }
    }
    no(`${name} would read its commands from somewhere unseen`);
  }
  if (name === 'cmd') {
    if (args.some((a) => /^\/{1,2}v(:|$)/i.test(a))) no('cmd would expand variables later');
    const i = args.findIndex((a) => /^\/{1,2}[ck]$/i.test(a));
    if (i < 0 || !args[i + 1]) no('cmd would read its commands from somewhere unseen');
    inner(args.slice(i + 1).join(' '), 'cmd');
    return;
  }
  if (Object.hasOwn(INTERPRETERS, name)) {
    const flag = INTERPRETERS[name]!;
    for (const a of args) {
      if (flag.test(a)) no(`${name} is given code on the command line, which cannot be read`);
      if (a === '-') no(`${name} would read its code from input`);
      if (/(^|=)data:/i.test(a)) no(`${name} is given code on the command line, which cannot be read`);
      if (!a.startsWith('-')) break;
    }
    // "node --test" and "node --run" find the project's own files by themselves.
    const selfDirected = (name === 'node' || name === 'bun') && args.some((a) => a === '--test' || a === '--run');
    if (!selfDirected && !operands.length && !(args.length && args.every((a) => /^(--version|--help|-v|-V|-h)$/.test(a)))) if (!args.includes('-m')) no(`${name} would read its code from input`);
  }
  if (name === 'find') {
    if (args.some((a) => a === '-L' || a === '-follow' || a === '-files0-from')) no('find would follow links or a list to places this cannot see');
    let deletes = args.includes('-delete');
    for (let i = 0; i < rest.length; i++) {
      if (!/^-(exec|execdir|ok|okdir)$/.test(rest[i]!.v)) continue;
      let j = i + 1;
      while (j < rest.length && rest[j]!.v !== ';' && rest[j]!.v !== '+') j++;
      const run = rest.slice(i + 1, j);
      const program = nameOf(run[0]?.v ?? '');
      if (!FIND_RUNS.has(program)) no(`find starts "${program}", which cannot be judged`);
      if (MOVES.has(program)) deletes = true;
      one({ ...seg, words: run, redirects: [], next: ';', pipedFrom: false, stdin: false }, cwds, { ...ctx, depth: ctx.depth + 1 }, moveTo);
      i = j;
    }
    // Removing what a search of the whole project turns up must name files that are not the hooks'.
    const starts = args.slice(0, Math.max(0, args.findIndex((a) => a.startsWith('-'))));
    if (deletes && (starts.length ? starts : ['.']).some((p) => cwds.some((c) => hookReason(slashed(msys(p), ctx.dialect), c, ctx.roots, true)))) {
      const names = args.flatMap((a, i) => (a === '-name' || a === '-iname' ? [args[i + 1] ?? '*'] : []));
      const hits = (glob: string) => { const re = new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i'); return HOOK_FILES.some((h) => re.test(h)); };
      if (!names.length || names.some(hits) || args.some((a) => a === '-o' || a === '-or' || a === '!' || a === '-not')) no('find could remove the hooks that keep this project isolated');
    }
  }
  if (name === 'git') {
    if (args.some((a) => /^alias\./i.test(a) || /^-calias\./i.test(a))) no('a git alias hides what it runs');
    if (args.includes('config') && args.some((a) => a === '--global' || a === '--system')) no('git\'s global settings are outside the project folder');
    if (args.some((a, i) => (args[i - 1] === '-c' || /^-c./.test(a)) && /(pager|command|cmd|editor|hook|fsmonitor|external|textconv|driver|program|helper|worktree|include)[^=]*=/i.test(a))) no('the git setting names a program or folder of its own');
    if (args.some((a) => /^(-O|--open-files-in-pager|--exec|--extcmd|--upload-pack|--receive-pack|--config-env|--exec-path=)/.test(a)) || args.includes('filter-branch') || args.includes('foreach') || (args.includes('bisect') && args.includes('run')) || (args.includes('rebase') && args.some((a) => a.startsWith('-x')))) no('git would run a command of its own');
    if (!args.every((a) => /^(--version|--help|init)$/.test(a)) && cwds.some((c) => { const r = ctx.roots.find((x) => isWithin(c, x)); return !!r && inOuterRepository(r); })) no('the project folder sits inside a larger repository, so git would reach files outside it');
  }
  if ((name === 'jq' || name === 'gojq') && args.some((a) => /^(-[a-zA-Z]*f|--from-file)$/.test(a) || /\b(import|include)\b\s*\\?"/.test(a))) no('jq would load a program that cannot be read');
  if (name === 'yq' && args.some((a) => /\bload\w*\s*\(/.test(a))) no('the yq expression opens files of its own');
  if (/^(g|bsd)?tar$/.test(name) && args.some((a, i) => /^--(to-command|checkpoint-action|use-compress-program|rsh-command|info-script|new-volume-script|absolute-names|files-from|remove-files|dereference)/.test(a) || (i === 0 && /^-?[A-Za-z]*[IFPTh]/.test(a) && !/[-./\\]/.test(a.slice(1))) || /^-[A-Za-z]*[IFPTh]/.test(a))) no('tar is given a program, a list of files or links to follow');
  if (/^g?make$/.test(name) && args.some((a, i) => /[$`]/.test(a) || /^(--eval|-E|SHELL=|\.SHELLFLAGS=|MAKEFLAGS=|MAKEFILES=)/.test(a) || a === '-f-' || (a === '-' && args[i - 1] === '-f'))) no('make is given commands on the command line, which cannot be read');
  if (name === 'sqlite3' && (operands.length < 2 || args.some((a) => /(^|[\n;])\s*\.(shell|system|read|output|once|import|open|backup|restore|clone|load|save|excel)\b|\battach\b|\b(readfile|writefile|load_extension)\s*\(/i.test(a)))) no('sqlite3 would run commands or open files this cannot see');
  if (args.some((a) => /^--(compress-program|files0-from|pre)(=|$)/.test(a)) || (name === 'rg' && args.some((a) => a === '--follow' || /^-[A-Za-z]*L/.test(a)))) no(`"${name}" is given a program, a list of files or links to follow`);
  if (/^(npm|pnpm|yarn|bun)$/.test(name) && args.some((a) => a === '-g' || a === '--global' || a === '--location=global' || a === 'global')) no('a global install is outside the project folder');
  if ((name === 'npm' || name === 'npx' || name === 'pnpm') && args.some((a) => a === '-c' || a === '--call')) no(`${name} is given a command line of its own`);
  if (name === 'new-item' && args.some((a) => /^(symboliclink|junction|hardlink)$/i.test(a))) no('it makes a link, which can lead anywhere');
  if (name === 'start-process' || name === 'saps' || name === 'start') {
    const inside = args.filter((a) => !a.startsWith('-') && !/^\/(b|wait|min|max)$/i.test(a)).join(' ');
    if (inside) inner(inside.replace(/,/g, ' '), ctx.dialect);
  }

  if (CD.has(name)) {
    const to = args.filter((a) => a === '-' || (!a.startsWith('-') && !/^\/d$/i.test(a)));
    if (!to.length || to.includes('-')) no(`"${name}" without a folder leaves the project`);
    for (const a of to) checkWord(a, name, cwds, ctx);
    const target = slashed(ctx.dialect === 'ps' ? to[0]! : msys(to[0]!), ctx.dialect);
    moveTo(cwds.map((c) => (isAbsolute(target) ? resolve(target) : resolve(c, target))));
    return;
  }

  // The words that are text and not paths: a commit message, a search pattern, what is printed. One that names something that exists is still a path.
  const text = new Set<number>();
  if (name === 'git' && args.some((a) => a === 'commit' || a === 'tag')) args.forEach((a, i) => { if (a === '-m' || a === '-am' || a === '--message') text.add(i + 1); if (a.startsWith('--message=')) text.add(i); });
  const harmless = (a: string) => a.startsWith('/') && !/(^|[\\/])\.\.([\\/]|$)/.test(a) && !/[*?~]/.test(a) && !existsSync(msys(a));
  if (SEARCHERS.has(name) && !args.some((a) => a === '--files' || /^(-[A-Za-z]*[ef]|--file|--regexp|--expression)/.test(a))) {
    const i = args.findIndex((a) => !a.startsWith('-') && !(name === 'findstr' && /^\/[A-Za-z]/.test(a)));
    if (i >= 0 && harmless(args[i]!)) text.add(i);
  }
  if (PRINTERS.has(name) && seg.next !== '|') args.forEach((a, i) => { if (harmless(a)) text.add(i); });
  // sed and awk are handed a program. It is read here, and then it is text, not a path.
  let editsInPlace = false;
  if (SEDS.has(name)) {
    const scripts: number[] = []; let explicit = false; let first = -1; let options = true;
    for (let i = 0; i < args.length; i++) {
      const a = args[i]!;
      if (options && a === '--') { options = false; continue; }
      if (!options || !a.startsWith('-') || a === '-') { if (first < 0) first = i; continue; }
      if (/^--(quiet|silent|posix|regexp-extended|separate|unbuffered|null-data|debug|version|help|sandbox)$/.test(a)) continue;
      if (a.startsWith('--expression=')) { explicit = true; scripts.push(i); continue; }
      if (a === '--expression') { explicit = true; scripts.push(++i); continue; }
      const short = /^-([nErsuz]*)(?:([ei])(.*))?$/s.exec(a);
      const suffix = a.startsWith('--in-place') ? a.slice('--in-place'.length).replace(/^=/, '') : short?.[2] === 'i' ? short[3]! : null;
      // A backup suffix holding "/" or "*" puts the backup wherever it says.
      if (suffix !== null) { if (/[\\/*]/.test(suffix)) no('the sed backup name leads elsewhere'); editsInPlace = true; continue; }
      if (!short) no(`"sed ${a}" cannot be read`);
      if (short![2] === 'e') { explicit = true; scripts.push(short![3] ? i : ++i); }
    }
    if (!explicit && first >= 0) scripts.push(first);
    const source = scripts.map((i) => (args[i] ?? '').replace(/^(--expression=|-[nErsuz]*e(?=.))/, '')).join('\n');
    if (!sedScriptSafe(source)) no('the sed script reads, writes or runs something of its own, or cannot be read');
    for (const i of scripts) text.add(i);
  }
  if (AWKS.has(name)) {
    let program = -1;
    for (let i = 0; i < args.length && program < 0; i++) {
      const a = args[i]!;
      if (a === '--') program = i + 1;
      else if (a === '-F' || a === '-v') i++;
      else if (/^(-F.|-v.|--posix$|--version$|--help$)/.test(a)) continue;
      else if (a.startsWith('-')) no(`"awk ${a}" cannot be read`);
      else program = i;
    }
    if (program >= 0 && args[program] !== undefined) {
      if (!awkProgramSafe(args[program]!)) no('the awk program opens files or starts programs of its own');
      text.add(program);
    }
  }

  // Whatever is not known to only look may not touch the folders the hooks are set in.
  const gitVerb = name === 'git' ? args.find((a, i) => !a.startsWith('-') && !/^-[cC]$/.test(args[i - 1] ?? '')) ?? '' : '';
  if ((gitVerb === 'clean' && !args.some((a) => a === '--dry-run' || /^-[a-z]*n/.test(a))) || (gitVerb === 'stash' && args.some((a) => /^(--all|--include-untracked|-[a-z]*[au][a-z]*)$/.test(a)))) no('it would take the untracked hook files with it');
  const looks = LOOKS.has(name) || (name === 'find' && !args.some((a) => /^-(delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)$/.test(a))) || (SEDS.has(name) && !editsInPlace) || AWKS.has(name)
    || /^(status|log|diff|show|blame|ls-files|ls-tree|grep|rev-parse|check-ignore|add|commit)$/.test(gitVerb);
  const moving = MOVES.has(name) || gitVerb === 'mv' || gitVerb === 'rm' || (name === 'robocopy' && args.some((a) => /^\/{1,2}(mov|move|mir|purge)$/i.test(a)));
  if (moving && ctx.dialect === 'ps' && seg.pipedFrom && ctx.listedRoot) no('it moves or removes what a listing of the whole project returns, hooks included');
  for (const cwd of cwds) {
    for (const r of seg.redirects) { const why = DEVICE.test(r.v) ? null : hookReason(slashed(msys(r.v), ctx.dialect), cwd, ctx.roots, false); if (why) no(why); }
    if (!looks) rest.forEach((w, i) => {
      if (text.has(i) || w.here) return;
      // The value of an option may be glued to it: -t.claude, --target=.claude, -Path:.claude.
      // dd spells it of=.claude/x.
      const value = w.v.startsWith('-') ? /^(?:--?[\w-]+[=:]|-[A-Za-z])(.+)$/.exec(w.v)?.[1] : w.v.replace(/^[a-z]+=/, '');
      // In PowerShell and cmd a wildcard takes the dot folders too.
      const all = moving && ctx.dialect !== 'bash' && value && takesHookFolder(value) ? value.replace(/[^\\/]*$/, '') || '.' : null;
      const why = value ? hookReason(slashed(msys(all ?? value), ctx.dialect), cwd, ctx.roots, moving) : null;
      if (why) no(why);
    });
  }
  rest.forEach((w, i) => {
    if (text.has(i)) return;
    // A here-string handed on through a pipe can be a list of paths; otherwise it is the content being written.
    if (w.here && seg.next !== '|') return;
    checkWord(w.v, name, cwds, ctx);
  });
}

/** Why this shell command is refused in a project whose folders are `roots`, or null. */
export function shellOutside(command: string, cwd: string, roots: string[], shell: 'bash' | 'ps' | 'unknown'): string | null {
  const here = outsideReason(cwd, cwd, roots);
  if (here) return `the command runs in a folder outside the project (${cwd})`;
  const dialects: Dialect[] = shell !== 'unknown' ? [shell] : WIN ? ['ps', 'bash'] : ['bash'];
  let unread: string | null = null; let read = 0;
  for (const dialect of dialects) {
    try { analyze(command, [resolve(cwd)], { roots, dialect, winPaths: shell === 'unknown', depth: 0 }); read++; } catch (err) {
      if (!(err instanceof Unreadable)) return `the command could not be checked (${(err as Error).message})`;
      // Where the shell is not known, a quote that only one of the two shells leaves open is that reading being the wrong one.
      if (/quote is not closed|here-string is not closed/.test(err.message)) unread = err.message; else return err.message;
    }
  }
  return read ? null : unread;
}

// Tool calls -------------------------------------------------------------------------------------

const PATH_KEYS = list('file_path filepath path paths notebook_path target_file target_directory absolute_path old_path new_path oldpath newpath source destination directory dir dir_path cwd workdir working_directory root folder file files filename uri include_dirs');
const TEXT_KEYS = list('content contents new_string old_string new_str old_str file_text text prompt description title query pattern regex patch diff code instructions message thought todos plan');
const COMMAND_KEYS = ['command', 'cmd', 'commands', 'script'];
const SHELL_NAMES = list('bash powershell shell terminal run_shell_command exec execute_bash execute_pwsh execute_command run_commands monitor run_terminal_cmd local_shell exec_command');
const FILE_TOOLS = list('slashcommand str_replace_editor read write edit multiedit notebookedit notebookread grep glob ls lsp view create read_file read_files write_file replace read_many_files list_directory grep_search search_files search_codebase list_files file_search str_replace fs_write fs_append delete_file write_to_file replace_in_file editor apply_patch patch list skill task agent todowrite todoread webfetch websearch web_fetch web_search');
const UNREADABLE_TOOLS = list('execute_code delegate_task repl write_stdin');
const PATTERN_IS_PATH = list('glob file_search');

function commandsIn(i: Rec): string[] {
  const out: string[] = [];
  for (const k of COMMAND_KEYS) {
    const v = i[k];
    if (typeof v === 'string' && v) out.push(v);
    else if (Array.isArray(v) && v.length && v.every((x) => typeof x === 'string')) out.push((v as string[]).join(k === 'commands' ? '\n' : ' '));
  }
  if (typeof i.command === 'string' && Array.isArray(i.args) && i.args.length) out[0] = [i.command, ...i.args.map(String)].join(' ');
  return [...new Set(out)];
}

const patchPaths = (text: string): string[] => [...text.matchAll(/^[ \t]*\*\*\* (?:Add File|Update File|Delete File|Move to): (.+?)[ \t\r]*$/gm)].map((m) => m[1]!);

/** A glob is judged by its fixed start; braces can hide a way out. */
function globReason(pattern: string, base: string, roots: string[]): string | null {
  if (/\{[^}]*(\.\.|[\\/~:])[^}]*\}/.test(pattern) || pattern.startsWith('{')) return `the pattern ${pattern} can spell a path outside the project folder`;
  return outsideReason(msys(pattern), base, roots);
}

function inputPaths(input: unknown, scan: boolean, out: string[], key = '', depth = 0): void {
  if (depth > 6) return;
  if (typeof input === 'string') {
    if (!input) return;
    if (/^file:/i.test(input)) out.push(input);
    else if (PATH_KEYS.has(key)) { if (!URL_RE.test(input)) out.push(input); }
    else if (scan && !TEXT_KEYS.has(key) && input.length < 1000 && !input.includes('\n') && ESCAPES.test(input)) out.push(input);
  } else if (Array.isArray(input)) for (const x of input) inputPaths(x, scan, out, key, depth + 1);
  else for (const [k, v] of Object.entries(rec(input))) inputPaths(v, scan, out, k.toLowerCase(), depth + 1);
}

/** The working folder's own name can hold spaces, which must not cut a title naming a file in it into pieces that look like other places. */
function hereAsDot(title: string, cwd: string): string {
  let out = title;
  for (const form of new Set([cwd, cwd.replaceAll('\\', '/')])) out = out.replace(new RegExp(`${form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\\\/"'\`)\\]:,])`, FOLD ? 'gi' : 'g'), '.');
  return out;
}

/** Every reason this call must be refused in a project whose folders are `roots` (the project and its worktrees). Empty when there is none. */
export function isolationViolations(roots: string[], call: IsolationCall): string[] {
  const real = roots.map((r) => { try { return realpathSync.native(r); } catch { return resolve(r); } });
  const out = new Set<string>();
  const add = (why: string | null) => { if (why) out.add(why); };
  const cwd = call.cwd;

  const visit = (toolName: string, input: unknown, depth: number): void => {
    const acp = toolName.startsWith('acp:') ? rec(input) : null;
    const i = acp ? rec(acp.input) : rec(input);
    const tool = (acp ? String(acp.name ?? '') : toolName).toLowerCase();
    const kind = acp ? String(acp.kind ?? '') : '';
    // Hermes wraps several calls in one.
    if (tool === 'tool_call' && Array.isArray(i.calls) && depth < 3) { for (const c of i.calls) visit(String(rec(c).name ?? ''), rec(c).arguments, depth + 1); return; }
    if (UNREADABLE_TOOLS.has(tool)) { add(`what "${tool}" would do cannot be read, so it cannot be kept inside the project folder`); return; }

    const commands = commandsIn(i);
    const acpPaths = acp && Array.isArray(acp.paths) ? (acp.paths as unknown[]).filter((p): p is string => typeof p === 'string') : [];
    const patches = [...commands.filter((c) => /^\s*\*\*\* Begin Patch/.test(c)), ...(typeof i.patch === 'string' ? [i.patch] : [])];
    const isShell = toolName === 'acp:shell' || kind === 'execute' || (!acp && SHELL_NAMES.has(tool) && !patches.length) || (commands.length > 0 && !patches.length && !FILE_TOOLS.has(tool) && kind !== 'edit');

    const bases = [cwd];
    for (const k of ['workdir', 'cwd', 'directory', 'dir_path', 'working_directory']) {
      const v = i[k];
      if (isShell && typeof v === 'string' && v) { add(outsideReason(msys(v), cwd, real)); bases.push(resolve(cwd, msys(v))); }
    }
    if (isShell) {
      if (!commands.length) add('there is no command to read');
      const shell = tool === 'powershell' || tool === 'execute_pwsh' ? 'ps' : (tool === 'bash' || tool === 'execute_bash') && call.runtime !== 'codex' && !acp ? 'bash' : 'unknown';
      for (const command of commands) {
        for (const base of bases.slice(-1)) add(shellOutside(command, base, real, shell));
        for (const p of patchPaths(command)) add(outsideReason(msys(p), cwd, real) ?? hookReason(msys(p), cwd, real, true));
      }
    }
    for (const patch of patches) for (const p of patchPaths(patch)) add(outsideReason(msys(p), cwd, real) ?? hookReason(msys(p), cwd, real, true));

    const paths = [...acpPaths];
    const known = FILE_TOOLS.has(tool) || isShell || /^(read|search|edit|delete|move|fetch|think)$/.test(kind);
    inputPaths(i, !known, paths);
    const base = typeof i.path === 'string' && i.path ? resolve(cwd, msys(i.path)) : cwd;
    if (PATTERN_IS_PATH.has(tool) && typeof i.pattern === 'string') add(globReason(i.pattern, base, real));
    for (const k of ['glob', 'include', 'file_glob']) if (typeof i[k] === 'string') add(globReason(i[k] as string, base, real));
    if (typeof i.url === 'string' && /^file:/i.test(i.url)) paths.push(i.url);
    for (const p of paths) add(/^file:/i.test(p) ? `${p} is a file address` : outsideReason(msys(p), cwd, real));
    const reads = /^(read|grep|glob|ls|lsp|view|read_file|read_files|read_many_files|list_directory|list_files|grep_search|search_files|search_codebase|file_search|notebookread)$/.test(tool) || /^(read|search|fetch|think)$/.test(kind);
    if (!isShell && !reads && known) for (const p of paths) add(hookReason(msys(p), cwd, real, false));
    // A title is all some agents say about a read. A way out named there counts.
    if (acp && !isShell) for (const piece of hereAsDot(String(acp.title ?? ''), cwd).split(/[\s"'`()[\],]+/)) if (/^(~|[A-Za-z]:[\\/]|\\\\|\.\.[\\/])|^\/[^/]+\//.test(piece) || /[\\/]\.\.[\\/]/.test(piece)) add(outsideReason(msys(piece.replace(/[.:]+$/, '')), cwd, real));
  };

  visit(call.tool, call.rawInput, 0);
  for (const e of call.effects) if (e.kind === 'fs.read' || e.kind === 'fs.write' || e.kind === 'fs.delete' || e.kind === 'fs.delete.recursive') {
    // A shell command is judged from its own words above; its effects are a looser reading of the same words.
    const t = call.tool.toLowerCase();
    if (!SHELL_NAMES.has(t) && t !== 'acp:shell' && e.target) add(outsideReason(msys(e.target), cwd, real));
  }
  return [...out].slice(0, 5);
}
