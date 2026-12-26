// Refine with fakes only: a scripted spawn for claude and a scripted client for codex. No model is called, so this says nothing about either real agent.
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { AppServerOptions } from '@agentontrack/adapters';
import { cleanReply, createRefiner, localTidy, refinePrompt, type RefineDeps } from '../src/refine.js';

interface Call { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; stdin: string }

const fakeClaude = (reply: { out?: string; err?: string; code?: number; hang?: boolean }) => {
  const calls: Call[] = []; const killed: unknown[] = [];
  const spawn = ((command: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv }) => {
    const child = Object.assign(new EventEmitter(), { pid: 4242, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
    const call = { command, args, cwd: o.cwd, env: o.env, stdin: '' };
    calls.push(call);
    child.stdin.on('data', (d) => { call.stdin += String(d); });
    child.stdin.on('end', () => {
      if (reply.hang) return;
      child.stdout.end(reply.out ?? ''); child.stderr.end(reply.err ?? '');
      setImmediate(() => child.emit('close', reply.code ?? 0));
    });
    return child;
  }) as unknown as NonNullable<RefineDeps['spawn']>;
  return { calls, killed, deps: { spawn, claudeCommand: [process.execPath, 'fake'], env: () => ({ SAFE: '1' }), kill: (pid) => killed.push(pid) } satisfies RefineDeps };
};

const fakeCodex = (script: (o: AppServerOptions) => Promise<'completed' | 'failed'>) => {
  const seen: { options?: AppServerOptions; prompt?: string; kills: number } = { kills: 0 };
  const codexClient: NonNullable<RefineDeps['codexClient']> = (options) => {
    seen.options = options;
    return { start: async () => 'thread-12345678', turn: async (i) => { seen.prompt = i.prompt; return script(options); }, kill: () => { seen.kills++; } };
  };
  return { seen, deps: { codexClient, codexCommand: () => ['codex', '-c', 'x=1'] } satisfies RefineDeps };
};

describe('localTidy', () => {
  it('removes hesitation sounds and stutters', () => {
    expect(localTidy('Um, can can you uh fix the the login page, erm.')).toBe('can you fix the login page.');
  });
  it('keeps words that may be meant', () => {
    for (const s of ['I had had enough of that that', 'log in in the morning', 'make it very very small', 'use 5 5 as the size', 'draw the ER diagram', 'open um.ts and uh-huh', 'the UM team', 'you know, like the old one']) expect(localTidy(s)).toBe(s);
  });
  it('keeps lines and indentation, and never returns nothing', () => {
    expect(localTidy('steps:\n  - um add a test\n  - run it')).toBe('steps:\n  - add a test\n  - run it');
    expect(localTidy(' um ')).toBe('um');
  });
});

describe('prompt and reply', () => {
  it('delimits the dictated text with a fresh marker', () => {
    expect(refinePrompt('hello', 'abc')).toContain('<dictated-abc>\nhello\n</dictated-abc>');
    expect(refinePrompt('hello')).not.toBe(refinePrompt('hello'));
  });
  it('strips fences and quotes, and refuses empty or oversized replies', () => {
    expect(cleanReply('```text\nFix it\n```', 'fix it')).toBe('Fix it');
    expect(cleanReply('"Fix it"', 'fix it')).toBe('Fix it');
    expect(cleanReply('"a" and "b"', 'a and b')).toBe('"a" and "b"');
    expect(cleanReply('  \n', 'x')).toBeNull();
    expect(cleanReply('y'.repeat(500), 'x')).toBeNull();
  });
});

describe('claude-code refine', () => {
  it('runs with no tools, MCP servers or settings, in an empty folder it removes, with the text on stdin', async () => {
    const f = fakeClaude({ out: 'Fix the login page.\n' });
    expect(await createRefiner(f.deps)('um fix the login page', 'claude-code')).toEqual({ text: 'Fix the login page.', engine: 'claude-code' });
    const c = f.calls[0]!;
    expect(c.args.slice(1)).toEqual(['-p', '--model', 'haiku', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--output-format', 'text']);
    expect(c.args.join(' ')).not.toContain('login');
    expect(c.stdin).toContain('um fix the login page');
    expect(c.env).toEqual({ SAFE: '1', CLAUDE_CODE_DISABLE_ATTACHMENTS: '1' });
    expect(existsSync(c.cwd)).toBe(false);
  });
  it('shows the model no @, which would attach a file, and puts it back in the reply', async () => {
    const f = fakeClaude({ out: 'Keep \uFF20C:/secret.txt and a\uFF20b.dev.' });
    expect((await createRefiner(f.deps)('keep @C:/secret.txt and a@b.dev', 'claude-code')).text).toBe('Keep @C:/secret.txt and a@b.dev.');
    expect(f.calls[0]!.stdin).not.toContain('@');
    expect(f.calls[0]!.env.CLAUDE_CODE_DISABLE_ATTACHMENTS).toBe('1');
    const x = fakeCodex(async (o) => { o.onEvent({ kind: 'message', text: 'Read \uFF20notes.md' }); return 'completed'; });
    expect((await createRefiner(x.deps)('read @notes.md', 'codex')).text).toBe('Read @notes.md');
    expect(x.seen.prompt).not.toContain('@');
  });
  it('falls back to the local tidy and says why', async () => {
    const limit = await createRefiner(fakeClaude({ code: 1, err: 'Claude usage limit reached' }).deps)('um fix it', 'claude-code');
    expect(limit).toEqual({ text: 'fix it', engine: 'local', note: 'Tidied on this computer without a model: a usage limit was reached.' });
    expect((await createRefiner(fakeClaude({ out: '' }).deps)('um fix it', 'claude-code')).note).toContain('could not be used');
  });
  it('kills the process tree on timeout', async () => {
    const f = fakeClaude({ hang: true });
    const r = await createRefiner({ ...f.deps, timeoutMs: 20 })('fix it', 'claude-code');
    expect(r.note).toContain('too long');
    expect(f.killed).toEqual([4242]);
  });
  it('runs one at a time', async () => {
    const f = fakeClaude({ hang: true });
    const refine = createRefiner({ ...f.deps, timeoutMs: 50 });
    const first = refine('fix it', 'claude-code');
    expect((await refine('and this', 'claude-code')).note).toContain('still running');
    await first;
    expect(f.calls).toHaveLength(1);
  });
  it('calls nothing when refused, local only, or another agent', async () => {
    const f = fakeClaude({ out: 'x' });
    const refine = createRefiner({ ...f.deps, refusal: () => 'Signed in with an API key.' });
    expect((await refine('fix it', 'claude-code')).note).toContain('API key');
    expect(await refine('um fix it', 'gemini')).toEqual({ text: 'fix it', engine: 'local' });
    expect((await refine('fix it', 'claude-code', { localOnly: 'Phone may not start agents.' })).note).toBe('Phone may not start agents.');
    expect(f.calls).toHaveLength(0);
  });
});

describe('codex refine', () => {
  it('is read-only in an empty folder, declines approvals and ends the process', async () => {
    const f = fakeCodex(async (o) => { o.onEvent({ kind: 'message', text: 'Fix the crash.' }); return 'completed'; });
    expect(await createRefiner(f.deps)('uh fix the crash', 'codex')).toEqual({ text: 'Fix the crash.', engine: 'codex' });
    const o = f.seen.options!;
    expect(o.sandbox).toBe('read-only');
    expect(o.command).toEqual(['codex', '-c', 'x=1']);
    expect(o.onReadOnlyApproval).toBeUndefined();
    expect(await o.onApproval({ kind: 'command', threadId: 't', itemId: 'i', command: 'ls' })).toBe('decline');
    expect(f.seen.kills).toBe(1);
    expect(existsSync(o.cwd)).toBe(false);
  });
  it('discards the reply when a tool started', async () => {
    const f = fakeCodex(async (o) => { o.onEvent({ kind: 'tool', tool: 'shell', summary: 'ls', phase: 'started' }); o.onEvent({ kind: 'message', text: 'done' }); return 'completed'; });
    expect(await createRefiner(f.deps)('fix it', 'codex')).toMatchObject({ engine: 'local', note: expect.stringContaining('tool') });
  });
  it('falls back on a failed or hung turn', async () => {
    const failed = fakeCodex(async (o) => { o.onEvent({ kind: 'error', message: 'usage limit' }); return 'failed'; });
    expect((await createRefiner(failed.deps)('fix it', 'codex')).note).toContain('usage limit');
    const hung = fakeCodex(() => new Promise(() => {}));
    expect((await createRefiner({ ...hung.deps, timeoutMs: 20 })('fix it', 'codex')).note).toContain('too long');
    expect(hung.seen.kills).toBe(1);
  });
});
