import { existsSync, readFileSync } from 'node:fs';
import { delimiter, dirname, extname, isAbsolute, join } from 'node:path';

/*
 * Starting an agent's own program on Windows without a shell. Many agent programs are installed by npm as a `.cmd` launcher, which Node
 * cannot start directly ("spawn codex ENOENT"), and which cmd.exe would start only by reading the person's prompt as shell syntax. So:
 *   1. a real program (.exe, .com) is started directly;
 *   2. an npm launcher is read, and the script it launches is started with Node directly;
 *   3. anything else is refused with a plain message, rather than guessed at or handed to a shell.
 * Everywhere but Windows the command is returned unchanged.
 */

/** Where Windows would find this program: each PATH folder, with each extension PATHEXT lists. Null if it is nowhere. */
export function resolveOnWindows(bin: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const exts = (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const pathVar = env.PATH ?? env.Path ?? '';
  const dirs = isAbsolute(bin) || /[\\/]/.test(bin) ? [''] : pathVar.split(delimiter).filter(Boolean);
  for (const d of dirs) {
    const base = d ? join(d, bin) : bin;
    if (extname(base) && existsSync(base)) return base;
    for (const e of exts) for (const ext of [e, e.toLowerCase()]) if (existsSync(base + ext)) return base + ext;
  }
  return null;
}

/** The script an npm launcher starts, and the Node it would use, or null if this file is not one. */
export function npmShimTarget(shim: string): { node: string; script: string } | null {
  let text: string;
  try { text = readFileSync(shim, 'utf8'); } catch { return null; }
  // npm writes: "%_prog%"  "%dp0%\node_modules\pkg\bin\cli.js" %*
  const m = /"%_prog%"\s+"%dp0%\\([^"\r\n]+?)"\s+%\*/i.exec(text) ?? /"%~dp0\\?([^"\r\n]+?\.(?:c|m)?js)"\s+%\*/i.exec(text);
  if (!m) return null;
  const dir = dirname(shim);
  const script = join(dir, m[1]!);
  if (!existsSync(script)) return null;
  const beside = join(dir, 'node.exe');
  return { node: existsSync(beside) ? beside : process.execPath, script };
}

/** The program an npm launcher starts when the package ships a real one (OpenCode does), or null. The launcher must do nothing else with it. */
export function npmShimProgram(shim: string): string | null {
  let text: string;
  try { text = readFileSync(shim, 'utf8'); } catch { return null; }
  const m = /^\s*"%dp0%\\([^"\r\n%]+\.exe)"\s+%\*\s*$/im.exec(text);
  if (!m) return null;
  const program = join(dirname(shim), m[1]!);
  return existsSync(program) ? program : null;
}

/** The program and arguments to hand to `spawn` (no shell) so that this agent really starts. Throws a plain error for a launcher it cannot run safely. */
export function launchCommand(bin: string, args: string[], env: NodeJS.ProcessEnv = process.env): { command: string; args: string[] } {
  if (process.platform !== 'win32') return { command: bin, args };
  const found = resolveOnWindows(bin, env);
  if (!found) return { command: bin, args }; // not found: let the system say so
  if (/\.(exe|com)$/i.test(found)) return { command: found, args };
  const shim = npmShimTarget(found);
  if (shim) return { command: shim.node, args: [shim.script, ...args] };
  const program = npmShimProgram(found);
  if (program) return { command: program, args };
  throw new Error(`${bin} is installed here as a launcher file (${found}) that AgentOnTrack cannot start safely with a prompt. Install it as an npm package or a program (.exe), then press Check again.`);
}
