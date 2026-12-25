// Codex is held to a stricter rule than the standard profile: what AgentOnTrack cannot see inside is never run automatically.
// Claude Code on the same standard profile is unchanged (control cases).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classifyCommand, Project, type PreActionInput } from '../src/index.js';

let dir: string; let root: string; let p: Project;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'codex-opq-'));
  process.env.AGENTONTRACK_HOME = join(dir, 'home');
  root = join(dir, 'repo'); mkdirSync(join(root, 'src'), { recursive: true }); writeFileSync(join(root, 'src', 'a.txt'), 'a');
  p = new Project(root);
  p.human.setGoal({ statement: 'g', scope: { include: ['src/**'] } });
  p.human.createTask({ id: 't', title: 't' });
});
afterEach(() => { try { p.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

const run = (runtime: string, tool: string, command: string, over: Partial<PreActionInput> = {}) => {
  const c = classifyCommand(command);
  return p.preAction({ runtime, tool, effects: c.effects, opaque: c.opaque, coverage: 'enforced', rawInput: command, ...over });
};

describe('Codex opaque execution on the standard profile', () => {
  it('standard profile is in force (opaque allowed for Claude Code: control)', () => {
    expect(p.state().policy.opaqueExec).toBe('allow');
    expect(run('claude-code', 'Bash', 'node -e "1"').decision).toBe('allow');
  });
  it('an opaque Codex shell command is held for approval, not allowed', () => {
    expect(run('codex', 'shell', 'node -e "1"').decision).toBe('request_approval');
  });
  it('a proven read stays allowed for Codex', () => {
    expect(run('codex', 'shell', 'cat src/a.txt').decision).toBe('allow');
  });
  it('an approval is bound to the exact command: another opaque command is still held', () => {
    const first = run('codex', 'shell', 'node -e "1"');
    expect(first.decision).toBe('request_approval');
    p.human.approve(first.approvalIds[0]!);
    expect(run('codex', 'shell', 'node -e "1"').decision).toBe('allow');
    expect(run('codex', 'shell', 'node -e "2"').decision).toBe('request_approval');
  });
  it('a Codex approval does not carry to Claude Code or the reverse (no implicit authority transfer)', () => {
    const first = run('codex', 'shell', 'node -e "7"');
    p.human.approve(first.approvalIds[0]!);
    expect(run('codex', 'shell', 'node -e "7"').decision).toBe('allow');
    expect(run('claude-code', 'Bash', 'node -e "7"').decision).toBe('allow'); // standard allows it anyway; strict would still hold it:
    p.human.setProfile('strict');
    expect(run('claude-code', 'Bash', 'node -e "7"').decision).toBe('request_approval');
  });
  it('an unclassified tool (REPL, unknown name) is denied outright: nothing an approval could be scoped to', () => {
    for (const tool of ['node_repl', 'cua_repl', 'js', 'something_new']) {
      const r = p.preAction({ runtime: 'codex', tool, effects: [{ kind: 'exec.opaque', target: tool }], opaque: true, coverage: 'enforced', rawInput: {} });
      expect(r.decision, tool).toBe('deny');
    }
  });
  it('an MCP call is denied for Codex, and is not for Claude Code (control)', () => {
    expect(p.preAction({ runtime: 'codex', tool: 'mcp__x__y', effects: [{ kind: 'mcp.call', target: 'mcp__x__y' }], opaque: true, coverage: 'enforced', rawInput: {} }).decision).toBe('deny');
    expect(p.preAction({ runtime: 'claude-code', tool: 'mcp__x__y', effects: [{ kind: 'mcp.call', target: 'mcp__x__y' }], opaque: true, coverage: 'enforced', rawInput: {} }).decision).not.toBe('deny');
  });
  it('an unparseable patch (no known files) is denied for Codex, not approvable', () => {
    const r = p.preAction({ runtime: 'codex', tool: 'apply_patch', effects: [{ kind: 'exec.opaque', target: 'apply_patch' }], opaque: true, coverage: 'enforced', rawInput: '' });
    expect(r.decision).toBe('deny');
  });
  it('a known in-scope patch is allowed, a protected or out-of-scope one is not', () => {
    const ok = p.preAction({ runtime: 'codex', tool: 'apply_patch', effects: [{ kind: 'fs.write', target: 'src/a.txt' }], opaque: false, coverage: 'enforced', rawInput: '' });
    expect(ok.decision).toBe('allow');
    const out = p.preAction({ runtime: 'codex', tool: 'apply_patch', effects: [{ kind: 'fs.write', target: 'prod.conf' }], opaque: false, coverage: 'enforced', rawInput: '' });
    expect(out.decision).not.toBe('allow');
  });
});
