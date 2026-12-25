import { describe, expect, it } from 'vitest';
import { gmailCompose, mailtoCompose, renderInvite } from '../lib/invite-email';

const LINK = 'https://pandeysatyam.com/agentontrack/join/#t=SECRET_token-123';
const mail = (name: string) => renderInvite({ name, email: 'ada@example.com', link: LINK, expiresAt: new Date(2027, 0, 7, 12) });

describe('invitation email', () => {
  it('says who, what, until when, with the same link in both versions', () => {
    const { subject, html, text } = mail('Ada Lovelace');
    expect(subject).toBe('Your AgentOnTrack early access invitation');
    for (const part of [html, text]) { expect(part).toContain(LINK); expect(part).toContain('January 7, 2027'); expect(part).toContain('ada@example.com'); }
    expect(html).toContain("You're invited, Ada Lovelace.");
  });
  it('survives being pasted: no style block, script or image', () => { expect(mail('Ada').html).not.toMatch(/<style|<script|<img|class=/); });
  it('treats the name the applicant typed as text', () => {
    const { html, text } = mail('<a href="https://evil.example">x</a>\nBcc: y');
    expect(html).not.toContain('<a href="https://evil');
    expect(text.split('\n')[0]).toContain('Bcc: y');
    expect(mail('  ').text).toContain("You're invited, there.");
  });
  it('keeps the invitation out of the addresses that open a mail program', () => {
    for (const u of [gmailCompose('ada+x@example.com'), mailtoCompose('ada+x@example.com')]) { expect(u).not.toContain('SECRET'); expect(u).toContain('ada%2Bx%40example.com'); }
  });
  it('makes none of the claims the project does not make', () => { expect(mail('Ada').text).not.toMatch(/\b(first|only|novel|tamper-proof|guarantee|saves? tokens)\b(?!, until)/i); });
});
