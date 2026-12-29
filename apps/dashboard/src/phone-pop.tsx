import { useEffect, useRef, useState } from 'react';
import { accountPage, accountsEnabled, linkBackend, signedInHere } from './accounts';
import { phoneTag } from './phone-tag';
import { get, isDemo } from './api';
import { Icon } from './icons';
import { QrCode } from './qr';

/** The short address on the site: it forwards to the phone controller (`apps/web/app/m`). */
export const PHONE_SHORT_URL = 'https://pandeysatyam.com/agentontrack/m';
/** The long address it forwards to, kept as the fallback. */
export const PHONE_LONG_URL = 'https://pandeysatyam.com/agentontrack/dashboard/?m=1';
/** Where this computer is linked to an account: the dashboard on the site, the only build with account features. */
export const SITE_DASHBOARD_URL = 'https://pandeysatyam.com/agentontrack/dashboard/';

/** The address, shown whole (never cut off) without the scheme, and a Copy button that copies the full https link. Reports a blocked clipboard instead of doing nothing. */
function ShortLink({ url }: { url: string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const copy = async () => {
    try { if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable'); await navigator.clipboard.writeText(url); setStatus('copied'); window.setTimeout(() => setStatus('idle'), 1800); } catch { setStatus('error'); }
  };
  return (
    <div className="stack" style={{ gap: 4 }}>
      <div className="phone-short">
        <a href={url} target="_blank" rel="noopener noreferrer" data-testid="phone-short-url">{url.replace(/^https:\/\//, '').split('/').map((part, i, all) => <span key={i}>{part}{i < all.length - 1 ? <>/<wbr /></> : null}</span>)}</a>
        <button type="button" className="btn small" onClick={() => void copy()}>{status === 'copied' ? 'Copied' : 'Copy'}</button>
      </div>
      <span className="sr-only" role="status">{status === 'copied' ? 'Address copied to the clipboard' : ''}</span>
      {status === 'error' ? <p role="alert" className="muted small">Clipboard access was blocked. Type the address above on your phone.</p> : null}
    </div>
  );
}

/** The person's own link as a full address a phone can open: `accountPage()` alone is only a path. */
export const personalPhoneUrl = (origin: string, account: string, tag: string): string => `${origin}${account.replace(/account\/$/, '')}m/#for/${tag}`;

interface RemoteStatus { linked?: boolean; online?: boolean; degraded?: 'quota' | null; name?: string; devices?: { revokedAt?: string }[]; pending?: unknown[] }

/** Top-right "Phone" button: the short address, whether this computer is linked, and the way to link it. Phone control is experimental and says so. */
export function PhoneButton({ onOpenSettings }: { onOpenSettings: () => void }) {
  const [open, setOpen] = useState(false);
  const [st, setSt] = useState<RemoteStatus | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const enabled = accountsEnabled() && !isDemo();
  // Signed in on the site: show this person's own link (the tag is computed here from their account id; nothing is stored or sent). Otherwise the generic short address.
  const [personal, setPersonal] = useState<string | null>(null);
  useEffect(() => {
    if (!open || !enabled || !signedInHere()) return undefined;
    let live = true;
    void linkBackend().then((b) => b.whoAmI(b.config)).then((w) => (w ? phoneTag(w.uid) : null))
      .then((tag) => { if (live && tag) setPersonal(personalPhoneUrl(location.origin, accountPage(), tag)); }).catch(() => undefined);
    return () => { live = false; };
  }, [open, enabled]);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    const load = () => { void get('/api/remote/status').then((s) => { if (live) setSt(s as RemoteStatus); }).catch(() => { if (live) setSt(null); }); };
    load();
    const t = setInterval(load, 4000);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('keydown', key);
    document.addEventListener('mousedown', away);
    return () => { live = false; clearInterval(t); document.removeEventListener('keydown', key); document.removeEventListener('mousedown', away); };
  }, [open]);

  if (isDemo()) return null;
  const phones = (st?.devices ?? []).filter((d) => !d.revokedAt).length;
  const state = !enabled ? 'off' : !st ? 'unknown' : !st.linked ? 'unlinked' : st.online ? 'online' : 'offline';
  const label = { off: 'Link it from the site dashboard', unknown: 'Checking…', unlinked: 'Not linked yet', online: `Linked and online${phones ? ` · ${phones} phone${phones === 1 ? '' : 's'}` : ''}`, offline: 'Linked, but not reachable right now' }[state];
  const tone = state === 'online' ? 'good' : state === 'offline' ? 'warn' : 'muted';

  return (
    <div className="phone-pop" ref={box}>
      <button type="button" className="btn small phone-btn" aria-label="Phone: control from your phone" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="phone-button">
        <Icon name="phone" /><span className="label">Phone</span>{state === 'online' ? <i className="dot on" aria-hidden="true" /> : null}
      </button>
      {open ? (
        <div className="phone-panel card stack" role="dialog" aria-label="Control from your phone" data-testid="phone-panel">
          <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
            <b>Control from your phone</b>
            <span className="badge muted" data-testid="phone-experimental">experimental</span>
          </div>
          <p className="small"><span className={`badge ${tone}`} data-testid="phone-status">{label}</span></p>
          <div className="stack" style={{ gap: 4 }}>
            <span className="small muted">{personal ? 'Your personal link. Open it on your phone:' : 'Open this on your phone:'}</span>
            <ShortLink url={personal ?? PHONE_SHORT_URL} />
            <span className="small muted">Or point your phone&apos;s camera at this:</span>
            <QrCode text={personal ?? PHONE_SHORT_URL} label="QR code of the phone address" />
          </div>
          {state === 'off' ? (
            <>
              <ol className="small phone-steps">
                <li>Linking this computer needs your account, so it happens in the dashboard on the AgentOnTrack site, not at this local address. Open that dashboard and connect this computer.</li>
                <li>In its Settings, link this computer to your account once.</li>
                <li>Open the short address on your phone, sign in, and approve the phone on this computer. Until you do, it can do nothing.</li>
              </ol>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <a className="btn primary small" href={SITE_DASHBOARD_URL} target="_blank" rel="noopener noreferrer" data-testid="phone-site-dashboard">Open the site dashboard <Icon name="external" /></a>
              </div>
            </>
          ) : (
            <>
              <ol className="small phone-steps">
                <li>Open the address on your phone and sign in with the same account.</li>
                <li>{state === 'unlinked' ? <>Link this computer once in Settings.</> : <>This computer is linked.</>} Compare the two fingerprints.</li>
                <li>Approve the phone here. Until you do, it can do nothing.</li>
              </ol>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn primary small" onClick={() => { setOpen(false); onOpenSettings(); }} data-testid="phone-settings">{state === 'unlinked' ? 'Open phone settings' : 'Manage phones'}</button>
                <a className="btn small" href={PHONE_LONG_URL} target="_blank" rel="noopener noreferrer" data-testid="phone-open">Open it here <Icon name="external" /></a>
              </div>
            </>
          )}
          <p className="muted small">Experimental: not tested with a physical phone. A phone has no terminal or code editor, but if you let it control, it can start agents, and they run commands and change files. Do not rely on it to stop an agent.</p>
        </div>
      ) : null}
    </div>
  );
}
