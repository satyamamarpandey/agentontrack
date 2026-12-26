import { describe, expect, it } from 'vitest';
import { asView, countdown, parseResetInput, resetLine, shownTasks, type QueuedTask } from '../src/usage-limits-core';

const now = new Date('2026-12-25T10:00').getTime();
const task = (id: string, state: QueuedTask['state']): QueuedTask => ({ id, state, runtime: 'codex', projectId: 'p', projectName: 'p', autoStart: false, source: 'desktop', createdAt: now });

describe('usage limits view', () => {
  it('formats the countdown', () => {
    expect(countdown(30_000)).toBe('under a minute');
    expect(countdown(61_000)).toBe('2 min');
    expect(countdown(2 * 3_600_000 + 5 * 60_000)).toBe('2 h 5 min');
    expect(countdown(26 * 3_600_000)).toBe('1 d 2 h');
  });
  it('says unknown, ahead or passed, and guesses no time', () => {
    const r = { runtime: 'codex', hitAt: now, resetsAt: null, source: null, notifiedAt: null };
    expect(resetLine(r, now)).toBe('Reset time unknown.');
    expect(resetLine({ ...r, resetsAt: now + 3_600_000 }, now)).toContain('in 1 h 0 min');
    expect(resetLine({ ...r, resetsAt: now - 1 }, now)).toContain('has passed');
  });
  it('takes a set time only when it is ahead and within 8 days', () => {
    expect(parseResetInput('2026-12-25T12:30', now)).toBe(now + 9_000_000);
    expect(parseResetInput('2026-12-25T09:00', now)).toBeNull();
    expect(parseResetInput('2027-01-05T10:00', now)).toBeNull();
    expect(parseResetInput('', now)).toBeNull();
  });
  it('keeps open tasks and recent endings, without cancelled ones', () => {
    const shown = shownTasks([task('a', 'started'), task('b', 'failed'), task('c', 'cancelled'), task('d', 'waiting'), task('e', 'expired'), task('f', 'started')]);
    expect(shown.map((t) => t.id)).toEqual(['d', 'f', 'e', 'b']);
  });
  it('reads an unexpected answer as nothing, with auto-start off', () => {
    expect(asView({})).toEqual({ limits: [], queue: [], autoStart: false });
  });
});
