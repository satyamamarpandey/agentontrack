'use client';
import { useEffect, useState } from 'react';

export type Os = 'windows' | 'macos' | 'linux';
const NAMES: Record<Os, string> = { windows: 'Windows', macos: 'macOS', linux: 'Linux' };
const TERMINAL: Record<Os, string> = { windows: 'PowerShell', macos: 'Terminal', linux: 'a terminal' };

/** One command at a time, big, with a Copy button. All three stay in the page, so it also reads without scripts. */
export function InstallCommand({ commands }: { commands: Record<Os, string> }) {
  const [os, setOs] = useState<Os>('windows');
  const [note, setNote] = useState('');
  useEffect(() => {
    const ua = navigator.userAgent;
    if (/Mac/.test(ua)) setOs('macos'); else if (/Linux/.test(ua) && !/Android/.test(ua)) setOs('linux');
  }, []);
  // A link to something folded away (the home page's "Download") opens what holds it.
  useEffect(() => {
    const open = () => {
      const target = location.hash ? document.getElementById(location.hash.slice(1)) : null;
      if (!target) return;
      for (let d = target.closest('details'); d; d = d.parentElement?.closest('details') ?? null) d.open = true;
      target.scrollIntoView();
    };
    open(); window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);
  const copy = () => navigator.clipboard.writeText(commands[os]).then(() => setNote('Copied'), () => setNote('Select the command and copy it.'));
  return (
    <div className="install-cmd" data-testid="install-command">
      <div className="row" role="group" aria-label="Choose your system">
        {(Object.keys(NAMES) as Os[]).map((k) => <button key={k} type="button" className={k === os ? 'btn primary' : 'btn'} aria-pressed={k === os} onClick={() => { setOs(k); setNote(''); }}>{NAMES[k]}</button>)}
      </div>
      {(Object.keys(NAMES) as Os[]).map((k) => <pre key={k} className="term big-cmd" hidden={k !== os} tabIndex={0} data-testid={`command-${k}`} aria-label={`Install command for ${NAMES[k]}`}><code>{commands[k]}</code></pre>)}
      <div className="row">
        <button type="button" className="btn primary big" data-testid="copy-command" onClick={() => void copy()}>Copy</button>
        <span role="status" className="muted">{note}</span>
      </div>
      <p>Paste it into {TERMINAL[os]} and press Enter. Then open a new terminal.</p>
    </div>
  );
}
