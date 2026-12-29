import type { ReactNode } from 'react';
import { ACCOUNTS_ENABLED } from '../lib/accounts-config';
import { HAS_START } from '../lib/release';

/** The same four steps wherever a new person is told what to do: the install page, "You are in", and the docs. */
export function StartPath({ install, withStart = HAS_START }: { install: ReactNode; withStart?: boolean }) {
  return (
    <>
    <ol data-testid="start-path">
      <li>{install}</li>
      {withStart
        ? <li>In a terminal, type <code>agentontrack start</code>, pick your project folder and answer <code>y</code>.</li>
        : <li>In your project folder, type <code>agentontrack setup</code>, then <code>agentontrack dashboard --allow-public-site</code>.</li>}
      <li>{withStart ? <>In the page that opens, click <b>Connect this computer</b> (choose <b>Allow</b> if your browser asks).</> : <>Connect this website with the code the terminal shows.</>} Then click <b>Phone</b> (top right), <b>Open phone settings</b>, and <b>Link this computer to my account…</b>. Confirm with the code your terminal shows.</li>
      <li>Click <b>Phone</b> again and scan the QR code in that pop-up with your phone. On the phone, {ACCOUNTS_ENABLED ? 'sign in, ' : ''}tap <b>Connect this phone</b>, then <b>They match: ask to connect</b>. On the computer, click <b>Phone</b>, <b>Manage phones</b>, then <b>Approve…</b>. The phone starts as <b>Look only</b>; you can choose to let it control instead.</li>
    </ol>
    <ul className="small muted" data-testid="start-help">
      {withStart ? <li>On macOS and Linux, the link does not carry the code. Click <b>Open my workspace</b>, then <b>Check for AgentOnTrack</b>, and type the code your terminal shows.</li> : null}
      {ACCOUNTS_ENABLED
        ? <li>If the website asks you to sign in, sign in, then press Enter in the terminal for a new code.</li>
        : <li>This copy of the website has no accounts, so it cannot link a phone.</li>}
      <li>In Safari, open the local address your terminal prints. To link a phone you need the website, so use Chrome or Edge for that.</li>
    </ul>
    </>
  );
}
