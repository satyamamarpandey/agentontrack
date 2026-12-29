import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { isDemo, resumeSession } from './api';
import { Entry } from './entry';
import { takePairCode, spendPairCode } from './pair-link';
import './styles.css';

// The application is its own chunk. A visitor who lands on the public site's dashboard sees the welcome gate (sign in, connect, or the demo)
// without downloading or evaluating the whole dashboard first; the chunk is fetched when a session exists, after pairing, or for the demo.
const App = lazy(() => import('./App').then((m) => ({ default: m.App })));

function Root() {
  const [state, setState] = useState<'checking' | 'gate' | 'app'>(() => (isDemo() ? 'app' : 'checking'));
  useEffect(() => {
    if (state !== 'checking') return;
    resumeSession().then((ok) => { if (ok) spendPairCode(); setState(ok ? 'app' : 'gate'); }).catch(() => setState('gate'));
  }, [state]);
  if (state === 'checking') return <p className="muted center" role="status">Connecting…</p>;
  if (state === 'gate') return <Entry onPaired={() => setState('app')} />;
  return <Suspense fallback={<p className="muted center" role="status">Loading…</p>}><App /></Suspense>;
}

// A pairing code in the address is taken out before anything else runs.
takePairCode(location, history);
window.addEventListener('hashchange', () => takePairCode(location, history));

// The saved theme applies before anything renders: the application used to do this on mount, and the gate now shows without it.
try { document.documentElement.dataset.theme = localStorage.getItem('bl-theme') ?? 'dark'; } catch { /* storage may be blocked */ }

const phone = new URLSearchParams(location.search).get('m') === '1';
const root = createRoot(document.getElementById('root')!);
// A static host cannot send frame-ancestors, so the page itself refuses to work inside another site's frame, where clicks could be steered.
let framed = false;
try { framed = window.top !== window.self; } catch { framed = true; }
if (framed) {
  root.render(<p className="center" role="alert" data-testid="framed">AgentOnTrack does not run inside another page. <a href={location.href} target="_top" rel="noopener noreferrer">Open it in its own tab</a>.</p>);
} else if (phone) {
  void Promise.all([import('./mobile'), import('./mobile.css')]).then(([m]) => root.render(<m.MobileApp />));
} else {
  root.render(<Root />);
}
