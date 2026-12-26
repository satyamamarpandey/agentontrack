import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isReset, isUsageLimitText, LimitStore, parseClaudeRateLimit, parseCodexRateLimits, parseResetFromText, validReset } from '../src/limits.js';

const NOW = 1798240000_000;
const DAY = 24 * 3_600_000;
const REAL = '{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","resetsAt":1798251000,"rateLimitType":"five_hour","overageStatus":"rejected","unifiedWindows":{"five_hour":{"utilization":0.17,"resetsAt":1798251000,"status":"allowed"},"seven_day":{"utilization":0.23,"resetsAt":1798675200,"status":"allowed"}}}}';
const claude = (info: object) => ({ type: 'rate_limit_event', rate_limit_info: info });

describe('claude rate_limit_event', () => {
  it('does not take overageStatus rejected for a hit, and gives no reset while nothing is exhausted', () => {
    expect(parseClaudeRateLimit(REAL, NOW)).toEqual({ status: 'allowed', resetsAt: null });
  });
  it('uses the rejected or exhausted window, the latest when both are', () => {
    expect(parseClaudeRateLimit(claude({ status: 'rejected', resetsAt: 1798251000 }), NOW)).toEqual({ status: 'rejected', resetsAt: 1798251000_000 });
    const windows = { five_hour: { utilization: 1, resetsAt: 1798251000, status: 'allowed_warning' }, seven_day: { utilization: 0.2, resetsAt: 1798675200, status: 'allowed' } };
    expect(parseClaudeRateLimit(claude({ status: 'rejected', unifiedWindows: windows }), NOW)?.resetsAt).toBe(1798251000_000);
    windows.seven_day.status = 'rejected';
    expect(parseClaudeRateLimit(claude({ status: 'rejected', resetsAt: 1798251000, unifiedWindows: windows }), NOW)?.resetsAt).toBe(1798675200_000);
  });
  it('refuses other lines and unusable times', () => {
    for (const bad of ['not json rate_limit_event', '{"type":"assistant"}', null, 5, claude({ status: 'blocked' }), { type: 'rate_limit_event' }]) expect(parseClaudeRateLimit(bad, NOW)).toBeNull();
    for (const resetsAt of [NOW / 1000 - 1, (NOW + 9 * DAY) / 1000, '1798251000', Infinity, NaN]) expect(parseClaudeRateLimit(claude({ status: 'rejected', resetsAt }), NOW)?.resetsAt).toBeNull();
  });
});

describe('codex rate limits', () => {
  const w = (usedPercent: number, resetsAt: number) => ({ usedPercent, resetsAt, windowDurationMins: 300 });
  it('uses the exhausted window and takes ordinaryUsageAllowed only as said', () => {
    expect(parseCodexRateLimits({ rateLimits: { primary: w(100, 1798251000), secondary: w(40, 1798675200) }, ordinaryUsageAllowed: false }, NOW)).toEqual({ ordinaryUsageAllowed: false, resetsAt: 1798251000_000 });
    expect(parseCodexRateLimits({ rateLimits: { primary: w(100, 1798251000), secondary: w(100, 1798675200), ordinaryUsageAllowed: null } }, NOW)).toEqual({ ordinaryUsageAllowed: null, resetsAt: 1798675200_000 });
    expect(parseCodexRateLimits({ rateLimits: { primary: w(99, 1798251000) } }, NOW)).toEqual({ ordinaryUsageAllowed: null, resetsAt: null });
  });
  it('refuses odd shapes and unusable times', () => {
    for (const bad of [null, 'x', {}, { rateLimits: 5 }, { rateLimits: { primary: [] } }]) expect(parseCodexRateLimits(bad, NOW)).toBeNull();
    expect(parseCodexRateLimits({ rateLimits: { primary: w(100, 5), secondary: w(100, 9e12) } }, NOW)?.resetsAt).toBeNull();
  });
});

describe('error text', () => {
  it('reads only the two unambiguous forms', () => {
    expect(parseResetFromText('Claude AI usage limit reached|1798251000', NOW)).toBe(1798251000_000);
    expect(parseResetFromText('Please try again in 30 seconds.', NOW)).toBe(NOW + 30_000);
    expect(parseResetFromText('try again in 5 minutes', NOW)).toBe(NOW + 300_000);
    expect(parseResetFromText('Try again in 1 hour', NOW)).toBe(NOW + 3_600_000);
    for (const t of ['try again at 5pm', 'try again in 2 hours 30 minutes', 'try again in 2 hours and 30 minutes', 'try again in 1.5 hours', 'try again in 3 days', 'try again in 900 hours', 'limit reached|17982510000', 'limit reached|12', 'resets soon'])
      expect(parseResetFromText(t, NOW), t).toBeNull();
  });
  it('knows a usage limit from a token limit on one answer', () => {
    for (const t of ['usage limit reached', 'HTTP 429', 'rate_limit? rate limit', 'You have reached your weekly limit', 'Too Many Requests']) expect(isUsageLimitText(t), t).toBe(true);
    expect(isUsageLimitText('The agent reached its token limit before it finished')).toBe(false);
    expect(isUsageLimitText('not signed in')).toBe(false);
  });
});

describe('LimitStore', () => {
  let home: string;
  beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'aot-limits-')); });
  afterEach(() => { try { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* temp */ } });

  it('keeps one record per runtime across instances and clears it', () => {
    const s = new LimitStore(join(home, 'nested'));
    expect(s.all()).toEqual([]);
    s.hit('claude-code', { resetsAt: NOW + 1000, source: 'provider' }, NOW);
    s.hit('codex', null, NOW);
    s.markNotified('claude-code', NOW + 5);
    const again = new LimitStore(join(home, 'nested'));
    expect(again.get('claude-code')).toEqual({ runtime: 'claude-code', hitAt: NOW, resetsAt: NOW + 1000, source: 'provider', notifiedAt: NOW + 5 });
    expect(again.get('codex')).toEqual({ runtime: 'codex', hitAt: NOW, resetsAt: null, source: null, notifiedAt: null });
    again.clear('claude-code');
    expect(s.all().map((r) => r.runtime)).toEqual(['codex']);
    expect(readdirSync(join(home, 'nested'))).toEqual(['limits.json']);
  });
  it('lets the person set a time only on a record, and keeps a known time over an unknown one', () => {
    const s = new LimitStore(home);
    expect(s.setReset('codex', NOW + 1000, 'person', NOW)).toBeNull();
    s.hit('codex', null, NOW);
    expect(s.setReset('codex', NOW - 1, 'person', NOW)).toBeNull();
    expect(s.setReset('codex', NOW + 9 * DAY, 'person', NOW)).toBeNull();
    s.markNotified('codex', NOW);
    expect(s.setReset('codex', NOW + 1000, 'person', NOW)).toMatchObject({ resetsAt: NOW + 1000, source: 'person', notifiedAt: null });
    expect(s.hit('codex', null, NOW + 1)).toMatchObject({ resetsAt: NOW + 1000, source: 'person' });
    expect(s.hit('codex', null, NOW + 2000)).toMatchObject({ resetsAt: null, source: null });
  });
  it('tolerates a corrupt or hostile file', () => {
    const s = new LimitStore(home);
    for (const text of ['{', 'null', '[]', '{"limits":5}']) { writeFileSync(join(home, 'limits.json'), text); expect(s.all()).toEqual([]); }
    writeFileSync(join(home, 'limits.json'), JSON.stringify({ limits: [null, { runtime: '../x', hitAt: 1 }, { runtime: 'codex', hitAt: 'now' }, { runtime: 'hermes', hitAt: 1, resetsAt: 'soon', source: 'root' }] }));
    expect(s.all()).toEqual([{ runtime: 'hermes', hitAt: 1, resetsAt: null, source: null, notifiedAt: null }]);
    s.hit('codex', null, NOW);
    expect(JSON.parse(readFileSync(join(home, 'limits.json'), 'utf8')).limits).toHaveLength(2);
  });
  it('counts as reset one minute after the time, never when unknown', () => {
    const r = { runtime: 'codex', hitAt: 0, resetsAt: NOW, source: 'provider' as const, notifiedAt: null };
    expect(isReset(r, NOW + 59_999)).toBe(false);
    expect(isReset(r, NOW + 60_000)).toBe(true);
    expect(isReset({ ...r, resetsAt: null }, NOW)).toBe(false);
    expect(validReset(NOW, NOW)).toBeNull();
  });
});
