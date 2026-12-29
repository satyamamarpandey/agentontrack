import { describe, expect, it } from 'vitest';
import { forgetInvite, inviteCode } from '../lib/invite-code';

const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
const code = 'a'.repeat(43);

describe('the invitation code survives the trip through the confirmation email', () => {
  it('resumes from what was kept, until it is used', () => {
    const s = store();
    expect(inviteCode(code, s)).toBe(code);
    expect(inviteCode('', s)).toBe(code);
    forgetInvite(s);
    expect(inviteCode('', s)).toBe('');
  });
  it('drops one older than any invitation can be, and never keeps a malformed one', () => {
    const s = store();
    inviteCode(code, s, 0);
    expect(inviteCode('', s, 31 * 86_400_000)).toBe('');
    expect(inviteCode('', s, 0)).toBe('');
    expect(inviteCode('short', s)).toBe('short');
    expect(inviteCode('', s)).toBe('');
  });
});
