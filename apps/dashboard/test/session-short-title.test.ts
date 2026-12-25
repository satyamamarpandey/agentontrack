import { describe, expect, it } from 'vitest';
import { shortTitle } from '../src/sessions-model';

describe('shortTitle', () => {
  it('tells two unnamed sessions of one agent apart by when they began', () => {
    const now = new Date('2026-12-24T18:00:00');
    const a = shortTitle({ title: 'Claude Code session', titleSource: 'default', createdAt: '2026-12-24T10:05:00' }, now);
    const b = shortTitle({ title: 'Claude Code session', titleSource: 'default', createdAt: '2026-12-24T11:45:00' }, now);
    const older = shortTitle({ title: 'Claude Code session', titleSource: 'default', createdAt: '2026-12-20T11:45:00' }, now);
    expect(older).toContain('20');
    expect(older).not.toContain('45');
    expect(a).toMatch(/^Claude Code · .+/);
    expect(a).not.toBe(b);
  });
  it('leaves a chosen name alone, and copes with a missing title or date', () => {
    expect(shortTitle({ title: 'My session', titleSource: 'user', createdAt: '2026-12-24T10:05:00' })).toBe('My session');
    expect(shortTitle({ title: 'Codex session', titleSource: 'default' })).toBe('Codex session');
    expect(shortTitle({})).toBe('Untitled session');
  });
});
