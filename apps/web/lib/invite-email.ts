// The invitation email, as HTML and as plain text. The administrator copies it from the admin page and pastes it into their own mail program:
// there is no mail server. Pure: no network, no clock. Pasting into a mail program drops <style>, so every style here is inline, with no images.
export interface InviteEmail { name: string; email: string; link: string; expiresAt: Date }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** The applicant typed their own name: it is only ever text, on one line, and short. */
const greeting = (name: string) => [...name].map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? ' ' : c)).join('').replace(/\s+/g, ' ').trim().slice(0, 60) || 'there';

export const INVITE_SUBJECT = 'Your AgentOnTrack early access invitation';
const SITE = 'https://pandeysatyam.com/agentontrack/';
const STEPS: [string, string][] = [
  ['Accept the invitation', 'Create your account with this email address, and confirm it is yours.'],
  ['Install the desktop preview', 'One command on Windows, macOS or Linux. No administrator rights needed.'],
  ['Connect a project', 'You need Claude Code or Codex installed and signed in. AgentOnTrack works with the agent you already have.'],
];
const PREVIEW_NOTE = 'This is an early preview, so expect rough edges and keep backups. Reply to this email with anything that breaks or feels wrong.';

export function renderInvite({ name, email, link, expiresAt }: InviteEmail): { subject: string; html: string; text: string } {
  const until = expiresAt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const who = greeting(name);
  const font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
  const p = `${font}font-size:16px;line-height:1.6;color:#3d3d42;margin:0 0 16px;`;
  const small = `${font}font-size:13px;line-height:1.6;color:#59595e;`;
  const table = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
  const html = `<table ${table} width="100%" style="background:#f1f1f3;"><tr><td align="center" style="padding:32px 12px;">
<table ${table} width="100%" style="max-width:560px;background:#ffffff;border:1px solid #dfdfe1;">
<tr><td bgcolor="#0b0b0c" style="background:#0b0b0c;padding:20px 32px;${font}font-size:17px;font-weight:700;color:#ffffff;"><span style="color:#86acd6;">&#9632;</span>&nbsp; AgentOnTrack</td></tr>
<tr><td style="padding:36px 32px 32px;">
<p style="${font}font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#355c86;margin:0 0 12px;">Early access</p>
<h1 style="${font}font-size:28px;line-height:1.2;font-weight:700;letter-spacing:-0.6px;color:#131314;margin:0 0 20px;">You're invited, ${esc(who)}.</h1>
<p style="${p}">Thanks for applying. Your place in the AgentOnTrack early access group is ready.</p>
<p style="${p}margin-bottom:26px;">AgentOnTrack is a workspace for AI coding agents. You set the goal, approve the actions that matter, and your own checks decide when the work is done.</p>
<table ${table}><tr><td bgcolor="#355c86" style="background:#355c86;"><a href="${esc(link)}" style="${font}display:inline-block;padding:15px 30px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;">Accept your invitation</a></td></tr></table>
<p style="${small}margin:14px 0 30px;">Works once, for ${esc(email)} only, until ${esc(until)}.</p>
<table ${table} width="100%" style="border-top:1px solid #dfdfe1;">
${STEPS.map(([t, d], i) => `<tr><td valign="top" width="36" style="width:36px;padding:16px 0;border-bottom:1px solid #dfdfe1;${font}font-size:15px;font-weight:700;color:#355c86;">${i + 1}</td><td valign="top" style="padding:16px 0;border-bottom:1px solid #dfdfe1;${font}font-size:15px;line-height:1.5;color:#59595e;"><strong style="color:#131314;">${t}</strong><br>${d}</td></tr>`).join('\n')}
</table>
<p style="${p}font-size:15px;margin:24px 0;">${PREVIEW_NOTE}</p>
<p style="${p}font-size:15px;margin:0 0 26px;">Satyam<br><span style="color:#59595e;">Maintainer of AgentOnTrack</span></p>
<p style="${small}margin:0;">Button not working? Copy this link into your browser:<br><a href="${esc(link)}" style="color:#355c86;word-break:break-all;">${esc(link)}</a></p>
</td></tr></table>
<p style="${small}font-size:12px;margin:18px 0 0;">You received this because you applied for early access at <a href="${SITE}" style="color:#355c86;">pandeysatyam.com/agentontrack</a>.<br>Not you? Ignore this email and nothing happens. <a href="${SITE}terms/" style="color:#355c86;">Terms</a></p>
</td></tr></table>`;
  const text = `You're invited, ${who}.

Thanks for applying. Your place in the AgentOnTrack early access group is ready.

AgentOnTrack is a workspace for AI coding agents. You set the goal, approve the actions that matter, and your own checks decide when the work is done.

Accept your invitation:
${link}

Works once, for ${email} only, until ${until}.

${STEPS.map(([t, d], i) => `${i + 1}. ${t}\n   ${d}`).join('\n')}

${PREVIEW_NOTE}

Satyam
Maintainer of AgentOnTrack

You received this because you applied for early access at ${SITE}
Not you? Ignore this email and nothing happens. Terms: ${SITE}terms/
`;
  return { subject: INVITE_SUBJECT, html, text };
}

/** Opens a new message with the address and subject filled in. The invitation link stays out of it: an address bar ends up in history and logs. */
export const gmailCompose = (email: string) => `https://mail.google.com/mail/?${new URLSearchParams({ view: 'cm', fs: '1', to: email, su: INVITE_SUBJECT })}`;
export const mailtoCompose = (email: string) => `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(INVITE_SUBJECT)}`;
