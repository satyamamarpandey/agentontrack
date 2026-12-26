// A folder that overlaps a listed project: nothing is written into it, and a person can take the listed one off. The built CLI: run `pnpm build` first.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pty from '@lydell/node-pty';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const CLI = resolve('packages/cli/dist/index.js');
let dir: string; let repo: string; let sub: string; let env: Record<string, string>;
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'aot-remove-')));
  repo = join(dir, 'repo'); sub = join(repo, 'sub'); mkdirSync(sub, { recursive: true });
  env = { ...(process.env as Record<string, string>), AGENTONTRACK_HOME: join(dir, 'home') };
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const cli = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [CLI, ...args, '--root', cwd], { cwd, env, encoding: 'utf8' });
const registry = () => JSON.parse(readFileSync(join(dir, 'home', 'registry.json'), 'utf8')) as { id: string; root: string }[];
/** Runs on a real pseudo-terminal and types back the confirmation code. */
const confirmed = (...args: string[]) => new Promise<{ code: number; output: string }>((ok) => {
  const term = pty.spawn(process.execPath, [CLI, ...args], { cwd: dir, env, cols: 500, rows: 40 });
  let output = ''; let typed = false;
  term.onData((d) => { output += d; const m = /Type ([0-9a-f]{4}) to confirm/.exec(output); if (m && !typed) { typed = true; term.write(`${m[1]}\r`); } });
  const timer = setTimeout(() => term.kill(), 20_000);
  term.onExit((e) => { clearTimeout(timer); ok({ code: e.exitCode, output }); });
});

describe('a folder inside a listed project', () => {
  it('gets no hook files from install, and is told the way out', () => {
    expect(cli(repo, 'project', 'add', repo).status).toBe(0);
    for (const agent of ['claude-code', 'codex']) {
      const r = cli(sub, 'install', agent);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain(`agentontrack project remove ${registry()[0]!.id}`);
    }
    expect(existsSync(join(sub, '.claude'))).toBe(false);
    expect(existsSync(join(sub, '.codex'))).toBe(false);
  });

  it('can be connected after the archived parent is removed, with its files left and its hooks taken out', async () => {
    writeFileSync(join(repo, 'keep.txt'), 'x');
    expect(cli(repo, 'install', 'claude-code').status).toBe(0);
    const settings = join(repo, '.claude', 'settings.local.json');
    expect(readFileSync(settings, 'utf8')).toContain('hook claude-code');
    const { id } = registry()[0]!;
    expect(cli(repo, 'project', 'archive', id).status).toBe(0);
    expect(cli(sub, 'project', 'remove', id).status).toBe(3); // no terminal
    expect(registry()).toHaveLength(1);
    const r = await confirmed('project', 'remove', id);
    expect(r.code, r.output).toBe(0);
    expect(registry()).toEqual([]);
    expect(existsSync(join(repo, 'keep.txt'))).toBe(true);
    expect(existsSync(settings) && readFileSync(settings, 'utf8').includes('hook claude-code')).toBe(false);
    expect(cli(sub, 'install', 'claude-code').status).toBe(0);
  });
});
