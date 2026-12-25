'use client';
import { useEffect, useState } from 'react';
import { phoneLink } from '../lib/phone-link';
import { toast } from './ui/toast';

/**
 * "Your phone link", shown to active members after sign-up. The link is the short phone address plus a tag derived from the account in the browser. It is not a key: opening it signs
 * nobody in and opens nothing. What it can do is open the phone controller and warn when someone is signed in to a different account than the one it was made for.
 */
export function PhoneLinkCard({ uid }: { uid: string }) {
  const [link, setLink] = useState('');
  useEffect(() => { let live = true; void phoneLink(uid).then((l) => { if (live) setLink(l); }); return () => { live = false; }; }, [uid]);
  const copy = () => { navigator.clipboard?.writeText(link).then(() => toast('Phone link copied', 'good'), () => toast('Copy was blocked: select the link and copy it', 'bad')); };
  return (
    <section className="panel stack" data-testid="phone-link-card">
      <h2>Your phone link <span className="badge muted" data-testid="phone-link-experimental">experimental</span></h2>
      <p>Open this on your phone and sign in with this same account to follow and control your projects. Add it to your home screen if you like.</p>
      <p><a href={link || undefined} data-testid="phone-link-url" style={{ overflowWrap: 'anywhere', fontFamily: 'var(--font-mono, monospace)' }}>{link || '…'}</a></p>
      <div className="row">
        <button type="button" className="btn primary" disabled={!link} onClick={copy} data-testid="phone-link-copy">Copy link</button>
        <a className="btn" href={link || undefined} data-testid="phone-link-open">Open it here</a>
      </div>
      <details className="small"><summary>Is it safe to share?</summary>
        <p>The link is not a password and opens nothing by itself. Anyone who opens it still has to sign in, and a phone can only do something after you approve it on your own computer. Still, it is yours: it tells the controller which account it was made for, so a different account will be warned.</p></details>
      <p className="small muted">Experimental: tested with local emulators, not yet on a physical phone. Link your computer once in the dashboard (Settings, Phone access), then approve each phone there.</p>
    </section>
  );
}
