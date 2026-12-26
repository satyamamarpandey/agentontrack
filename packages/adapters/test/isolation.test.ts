import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { classifyCommand, Project, registerProject, setProjectIsolated } from '@agentontrack/core';
import { handleHook, handleProviderHook, hooksInstalled, installHooks, PROVIDERS, refreshIsolationHooks } from '../src/index.js';

let base = ''; let root = ''; let id = ''; const oldHome = process.env.AGENTONTRACK_HOME;
beforeAll(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'aot-iso-a-')));
  process.env.AGENTONTRACK_HOME = join(base, 'home');
  root = join(base, 'proj'); mkdirSync(root);
  id = registerProject(root).id;
});
afterAll(() => { if (oldHome === undefined) delete process.env.AGENTONTRACK_HOME; else process.env.AGENTONTRACK_HOME = oldHome; rmSync(base, { recursive: true, force: true }); });
const matcher = () => JSON.parse(readFileSync(join(root, '.claude', 'settings.local.json'), 'utf8')).hooks.PreToolUse[0].matcher as string;

describe('isolation through the adapters', () => {
  it('sends read tools to Claude\'s hook only for an isolated project', () => {
    installHooks('claude-code', root, '"x"');
    expect(new RegExp(matcher()).test('Read')).toBe(false);
    expect(hooksInstalled('claude-code', root)).toBe(true);
    setProjectIsolated(id, true);
    expect(hooksInstalled('claude-code', root)).toBe(false);
    expect(refreshIsolationHooks(root)).toBe(true);
    expect(new RegExp(matcher()).test('Read')).toBe(true);
    expect(hooksInstalled('claude-code', root)).toBe(true);
    setProjectIsolated(id, false);
    refreshIsolationHooks(root);
    expect(new RegExp(matcher()).test('Grep')).toBe(false);
    setProjectIsolated(id, true);
    installHooks('claude-code', root, '"x"');
    expect(matcher()).toBe('.*');
  });
  it('refuses the commands that widen what a phone may do, and the files behind them, in any project', () => {
    setProjectIsolated(id, false);
    const p = new Project(root);
    const pre = (tool_name: string, tool_input: unknown) => handleHook(p, 'claude-code', JSON.stringify({ hook_event_name: 'PreToolUse', cwd: root, tool_name, tool_input })).stdout ?? '';
    const home = process.env.AGENTONTRACK_HOME!.replace(/\\/g, '/');
    for (const command of ['agentontrack access add C:/', 'aot remote setup --folder /', 'agentontrack --root . remote off', 'agentontrack remote providers', 'agentontrack "access" add x', 'agent""ontrack access add x', 'agentontrack.cmd access list',
      'node /opt/agentontrack/lib/cli.mjs remote status', 'node /src/agentontrack/packages/cli/dist/index.js access add x', 'npx -y agentontrack@latest access add x', 'npm exec @agentontrack/cli -- remote setup --folder x', '"/c/Users/J Doe/AppData/Local/AgentOnTrack/bin/agentontrack" access add x',
      'echo y | script -qc "agentontrack access add /" /dev/null', 'bash -c "aot remote off"', 'echo add x | xargs agentontrack', `echo {} > "${home}/access.json"`, 'echo {} > "$AGENTONTRACK_HOME/settings.json"']) expect(pre('Bash', { command }), command).toContain('"deny"');
    for (const command of ['& "C:\\Program Files\\AgentOnTrack\\bin\\agentontrack.cmd" access add D:\\', 'node "$env:LOCALAPPDATA\\AgentOnTrack\\current\\lib\\cli.mjs" remote off']) expect(pre('PowerShell', { command }), command).toContain('"deny"');
    for (const file of ['access.json', 'settings.json']) expect(pre('Write', { file_path: join(process.env.AGENTONTRACK_HOME!, file), content: '{}' }), file).toContain('"deny"');
    for (const command of ['git -C ../agentontrack remote -v', 'git remote -v', 'ls agentontrack']) expect(pre('Bash', { command }), command).not.toContain('"deny"');
    p.close();
  });
  it('holds a rename of a hook folder, and reads a here-document as the shell does', () => {
    setProjectIsolated(id, false);
    const p = new Project(root);
    for (const command of ['mv .claude old', 'git mv .codex old', 'Rename-Item .claude old', 'rni .claude old', 'robocopy .claude old /move']) expect(p.wouldDecide({ runtime: 'claude-code', tool: 'Bash', ...classifyCommand(command), coverage: 'enforced', rawInput: { command } }).decision, command).not.toBe('allow');
    expect(classifyCommand('cat <<EOF\n EOF\nEOF\ngit push').effects.map((e) => e.kind)).toContain('vcs.push');
    expect(classifyCommand("cat <<'A' >x\n A\nA\ngit push").effects.map((e) => e.kind)).toContain('vcs.push');
    p.close();
  });
  it('denies an outside read from each kind of hook', () => {
    setProjectIsolated(id, true);
    const p = new Project(root);
    const pre = (runtime: 'claude-code' | 'codex', tool_name: string, tool_input: unknown) => handleHook(p, runtime, JSON.stringify({ hook_event_name: 'PreToolUse', cwd: root, tool_name, tool_input })).stdout ?? '';
    expect(pre('claude-code', 'Read', { file_path: join(base, 'x') })).toContain('"deny"');
    expect(pre('claude-code', 'Read', { file_path: join(root, 'x') })).not.toContain('"deny"');
    expect(pre('codex', 'Bash', { command: 'cat ../x' })).toContain('"deny"');
    expect(handleProviderHook(p, PROVIDERS.gemini!, JSON.stringify({ hook_event_name: 'BeforeTool', cwd: root, tool_name: 'read_file', tool_input: { absolute_path: join(base, 'x') } })).exitCode).toBe(2);
    expect(handleHook(p, 'hermes', JSON.stringify({ hook_event_name: 'pre_tool_call', cwd: root, tool_name: 'read_file', tool_input: { path: '../x' } })).stdout).toContain('"block"');
    p.close();
  });
});
