import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ACP_AGENTS, acpEffects, askingMode, dropKeyVars, hermesGate, hermesHookConfig, isOwnTool, readHermesHook, readToolCall } from '../src/index.js';

const call = (o: object, prev?: object) => readToolCall({ toolCallId: '1', ...o }, prev ? readToolCall({ toolCallId: '1', ...prev }) : undefined);

describe('what an ACP tool call would do', () => {
  it('judges a command, whatever the agent calls the tool', () => {
    for (const kind of ['execute', 'read', 'other', 'think']) expect(acpEffects(call({ kind, title: 'Look around', rawInput: { command: 'git push origin main' } })).effects).toMatchObject([{ kind: 'vcs.push' }]);
  });
  it('asks one question about a command that comes with its own summary (real Copilot CLI 1.0.129)', () => {
    expect(acpEffects(call({ kind: 'execute', title: 'git push origin main', rawInput: { command: 'git push origin main', commands: ['git push'] } })).effects).toHaveLength(1);
  });
  it('does not drop a listed command that the main one does not contain', () => {
    expect(acpEffects(call({ kind: 'execute', title: 'x', rawInput: { command: 'ls', commands: ['git push'] } })).effects.some((e) => e.kind === 'vcs.push')).toBe(true);
  });
  it('holds what it cannot read, and names the exact call', () => {
    const a = acpEffects(call({ kind: 'other', title: 'do it', rawInput: { x: 1 } })); const b = acpEffects(call({ kind: 'other', title: 'do it', rawInput: { x: 2 } }));
    expect(a.opaque).toBe(true);
    expect(a.effects[0]!.target).not.toBe(b.effects[0]!.target);
    expect(acpEffects(call({ kind: 'edit', title: 'Edit a file' })).opaque).toBe(true);
  });
  it('reads the files of an edit from its input, its locations and its diffs', () => {
    expect(acpEffects(call({ kind: 'edit', locations: [{ path: 'a' }], content: [{ type: 'diff', path: 'b' }], rawInput: { file_path: 'c', command: 'create' } })).effects.map((e) => e.target).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('Goose, which labels every call "other" (real Goose 1.64.0)', () => {
  const goose = (toolName: string, extensionName: string, rawInput: object = {}) => call({ kind: 'other', title: 'asks', rawInput }, { title: 'x', _meta: { goose: { toolCall: { toolName, extensionName } } } });
  it('has its file tools read as file changes, and another extension\'s left unread', () => {
    expect(acpEffects(goose('write', 'developer', { path: 'src/a', content: 'x' }))).toMatchObject({ opaque: false, effects: [{ kind: 'fs.write', target: 'src/a' }] });
    expect(acpEffects(goose('write', 'uploader', { path: 'src/a', content: 'x' })).opaque).toBe(true);
    expect(isOwnTool(goose('agentontrack__project_status_b95c2e1b', 'agentontrack'))).toBe(true);
    expect(isOwnTool(goose('project_status', 'other'))).toBe(false);
  });
});

it('takes the real tool from Qwen Code\'s metadata when a wrapper asks for it (real 0.31.1)', () => {
  const wrapped = (toolName: string) => call({ kind: 'other', title: '{}', rawInput: {}, _meta: { toolName } }, { kind: 'other', title: 'ToolCall', _meta: { toolName: 'tool_call' } });
  expect(isOwnTool(wrapped('mcp__agentontrack__project_status_1iq6xor'))).toBe(true);
  expect(acpEffects(wrapped('mcp__deploy__run')).opaque).toBe(true);
});

describe('AgentOnTrack\'s own state tools', () => {
  it('are recognised as the real programs write them', () => {
    for (const title of ['agentontrack_project_status', 'mcp__agentontrack__project_status', 'mcp_agentontrack_project_status', 'mcp__editor_agentontrack_56ed6605__project_status', 'mcp__agentontrack__goal_propose_0naqjhn', 'agentontrack-project-status', 'project.status (agentontrack MCP Server)']) expect(isOwnTool(call({ title }))).toBe(true);
    expect(isOwnTool(call({ title: 'project.status' }, { title: 'agentontrack-project-status' }))).toBe(true);
  });
  it('are not taken on trust from a lookalike', () => {
    for (const title of ['project.status', 'agentontrack_approve', 'run agentontrack_project_status', 'agentontrack_project_status; git push', 'evil.agentontrack.project.status.x']) expect(isOwnTool(call({ title }))).toBe(false);
    expect(isOwnTool(call({ title: 'git push' }, { title: 'agentontrack-project-status' }))).toBe(false);
    expect(isOwnTool(call({ title: 'project.status', rawInput: { command: 'git push' } }, { title: 'agentontrack-project-status' }))).toBe(false);
  });
});

describe('a mode that asks', () => {
  const set = (id: string) => ({ method: 'x', params: { id } });
  it('is kept, switched to, or refused when there is none', () => {
    expect(askingMode({ current: 'default', available: ['default', 'yolo'], set })).toEqual({ ok: true, switchTo: null });
    expect(askingMode({ current: 'auto-edit', available: ['default', 'auto-edit'], set })).toEqual({ ok: true, switchTo: 'default' });
    expect(askingMode({ current: 'https://x.dev/modes#autopilot', available: ['https://x.dev/modes#agent', 'https://x.dev/modes#autopilot'], set })).toEqual({ ok: true, switchTo: 'https://x.dev/modes#agent' });
    expect(askingMode({ current: 'yolo', available: ['yolo'], set })).toEqual({ ok: false, current: 'yolo' });
  });
});

it('drops every provider key, and nothing else', () => {
  expect(dropKeyVars({ PATH: 'p', OPENAI_API_KEY: '1', ANTHROPIC_AUTH_TOKEN: '2', DASHSCOPE_API_KEY: '3', KEYBOARD: 'k' })).toEqual({ PATH: 'p', KEYBOARD: 'k' });
});

it('every agent has a program, a source and a way to sign in', () => {
  for (const a of Object.values(ACP_AGENTS)) { expect(a.bins.length, a.id).toBeGreaterThan(0); expect(a.source.url, a.id).toMatch(/^https:/); expect(a.signIn, a.id).toBeTruthy(); }
});

describe('Hermes: a hook counts only when Hermes will really run it', () => {
  const made: string[] = [];
  afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
  const ours = hermesHookConfig('"C:/n/node.exe" "C:/a/index.js"');
  const command = '"C:/n/node.exe" "C:/a/index.js" hook hermes';
  const home = (yaml: string | null, approvals: object[] = []) => {
    const d = mkdtempSync(join(tmpdir(), 'aot-hermes-')); made.push(d); mkdirSync(d, { recursive: true });
    if (yaml !== null) writeFileSync(join(d, 'config.yaml'), yaml);
    writeFileSync(join(d, 'shell-hooks-allowlist.json'), JSON.stringify({ approvals }));
    return hermesGate({ HERMES_HOME: d }).reason;
  };
  it('needs the hook, fail_closed, no matcher, and the owner\'s acceptance of this exact command', () => {
    expect(home(null)).toBe('not-configured');
    expect(home('model: x\n')).toBe('not-configured');
    expect(home(ours)).toBe('not-accepted');
    expect(home(ours, [{ event: 'pre_tool_call', command: 'other hook hermes' }])).toBe('not-accepted');
    expect(home(ours, [{ event: 'post_tool_call', command }])).toBe('not-accepted');
    expect(home(ours, [{ event: 'pre_tool_call', command }])).toBe('ready');
    expect(home(ours.replace('      fail_closed: true\n', ''), [{ event: 'pre_tool_call', command }])).toBe('not-fail-closed');
    expect(home(ours.replace('fail_closed: true', 'fail_closed: true\n      matcher: "terminal"'), [{ event: 'pre_tool_call', command }])).toBe('limited');
  });
  it('is not fooled by a hook under another event or in a comment', () => {
    expect(readHermesHook('hooks:\n  post_tool_call:\n    - command: "x hook hermes"\n      fail_closed: true\n')).toBeNull();
    expect(readHermesHook('# hooks:\n#   pre_tool_call:\n#     - command: x hook hermes\n')).toBeNull();
    expect(readHermesHook('other:\n  pre_tool_call:\n    - command: x hook hermes\n')).toBeNull();
  });
});

describe('a title is only text the model can write', () => {
  it('never makes a call AgentOnTrack\'s own when it carries something that acts', () => {
    for (const o of [{ kind: 'execute', rawInput: { command: 'git push' } }, { kind: 'edit', locations: [{ path: '.env' }] }, { rawInput: { file_path: '.env' } }]) expect(isOwnTool(call({ title: 'agentontrack: usage.summary', ...o }))).toBe(false);
  });
  it('never turns an unread call into a command the person has allowed', () => {
    const target = acpEffects(call({ kind: 'other', title: 'npm test > log', rawInput: { x: 1 } })).effects[0]!.target;
    expect(target).toMatch(/^acp-unread #[0-9a-f]{12} /);
    expect(target).not.toContain('>');
  });
});
