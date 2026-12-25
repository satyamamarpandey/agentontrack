'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from '../../link';
import { Icon } from '../../ui/icons';
import { loadAccounts } from '../../../lib/accounts-config';
import type { Api } from '../../sign-in/panel';

type Mode = 'verifyEmail' | 'resetPassword' | 'recoverEmail' | 'verifyAndChangeEmail';
type Stage = { kind: 'loading' } | { kind: 'ready'; email: string } | { kind: 'done' } | { kind: 'bad'; offline: boolean };

const COPY: Record<Mode, { side: string; lead: string; title: string; button: string; done: string }> = {
  verifyEmail: { side: 'Confirm your email.', lead: 'One click tells AgentOnTrack this address is yours.', title: 'Is this your address?', button: 'Confirm my email', done: 'Email confirmed' },
  resetPassword: { side: 'Choose a new password.', lead: 'Your current password keeps working until you save a new one.', title: 'New password', button: 'Save new password', done: 'Password changed' },
  recoverEmail: { side: 'Undo the email change.', lead: 'This puts your previous sign-in address back.', title: 'Restore this address?', button: 'Restore my address', done: 'Address restored' },
  verifyAndChangeEmail: { side: 'Confirm your new email.', lead: 'One click makes this your sign-in address.', title: 'Use this address?', button: 'Confirm my new email', done: 'Email changed' },
};

/** Where the links in the account emails lead. The code is used only after a press, so a mail scanner that opens the link does not spend it. */
export function ActionScreen() {
  const [mode, setMode] = useState<Mode>('verifyEmail');
  const [stage, setStage] = useState<Stage>({ kind: 'loading' });
  const [api, setApi] = useState<Api | null>(null);
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const code = useRef('');

  const failed = (a: Api | null, e: unknown) => {
    const c = (e as { code?: string })?.code ?? '';
    if (/action-code|user-not-found|user-disabled/.test(c)) setStage({ kind: 'bad', offline: false });
    else if (stage.kind === 'loading') setStage({ kind: 'bad', offline: true });
    else setError(a ? a.explain(e) : 'That did not work. Try again in a moment.');
  };

  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const m = q.get('mode') ?? '';
    code.current = q.get('oobCode') ?? '';
    if (!Object.hasOwn(COPY, m) || !code.current || !loadAccounts) { setStage({ kind: 'bad', offline: false }); return; }
    setMode(m as Mode);
    let a: Api | null = null;
    loadAccounts().then(async (x) => {
      a = x; setApi(x);
      const email = await x.readActionCode(code.current);
      history.replaceState(null, '', location.pathname); // the code does not stay in the address bar or the history
      setStage({ kind: 'ready', email });
    }).catch((e) => failed(a, e));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      if (mode === 'resetPassword') await api!.setNewPassword(code.current, password); else await api!.spendActionCode(code.current);
      setStage({ kind: 'done' });
    } catch (err) { failed(api, err); } finally { setBusy(false); }
  };

  const copy = COPY[mode];
  return (
    <div className="wrap auth">
      <div className="auth-side">
        <p className="eyebrow">Your account</p>
        <h1>{stage.kind === 'bad' ? 'This link did not work.' : copy.side}</h1>
        <p className="lead">{stage.kind === 'bad' ? 'Nothing about your account was changed.' : copy.lead}</p>
        <p className="small muted">This gives the website no access to your computer, your projects or your agents.</p>
      </div>
      <div className="auth-card">
        {stage.kind === 'loading' ? <p className="muted" role="status">Checking your link…</p> : null}
        {stage.kind === 'ready' ? (
          <form className="stack" onSubmit={submit} data-testid="action-ready">
            <h2>{copy.title}</h2>
            <p style={{ overflowWrap: 'anywhere' }}><b>{stage.email}</b></p>
            {mode === 'resetPassword' ? <>
              <input type="email" autoComplete="username" value={stage.email} readOnly hidden />
              <label>New password
                <span className="input-wrap">
                  <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" name="new-password" required minLength={8} />
                  <button type="button" className="icon-btn" aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show} onClick={() => setShow((s) => !s)}><Icon name={show ? 'eye-off' : 'eye'} /></button>
                </span>
                <span className="hint">At least 8 characters. A sentence works well.</span>
              </label>
            </> : null}
            {error ? <p className="alert bad" role="alert">{error}</p> : null}
            <button className="btn primary big" type="submit" disabled={busy} data-testid="action-submit">{busy ? 'One moment…' : copy.button}</button>
          </form>
        ) : null}
        {stage.kind === 'done' ? (
          <div className="stack" data-testid="action-done" role="status">
            <p className="badge good" style={{ alignSelf: 'flex-start' }}><Icon name="check" size={14} />Done</p>
            <h2>{copy.done}</h2>
            {mode === 'verifyEmail' ? <>
              <p>Go back to the tab with your invitation. It continues by itself.</p>
              <p className="small muted">Closed that tab, or on another device? Open the link in your invitation email again and sign in.</p>
            </> : <>
              <p>{mode === 'resetPassword' ? 'Sign in with your new password.' : 'Sign in with this address from now on.'}</p>
              <div className="row"><Link className="btn primary" href="/sign-in">Sign in</Link></div>
            </>}
          </div>
        ) : null}
        {stage.kind === 'bad' ? (
          <div className="stack" data-testid="action-bad">
            <h2>{stage.offline ? 'We could not check this link' : 'This link was used or has expired'}</h2>
            <p>{stage.offline ? 'Check your connection, then open the link in your email again.' : 'Each link works once, for a limited time. To get a new one:'}</p>
            {stage.offline ? null : <ul><li><b>Confirming your email?</b> If you already confirmed it, you are set. Otherwise open your invitation again and press “Send confirmation email”.</li><li><b>Changing your password?</b> Choose “Reset password” on the sign-in page.</li></ul>}
            <div className="row"><Link className="btn" href="/sign-in">Go to sign in</Link></div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
