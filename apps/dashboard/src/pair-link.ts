// The site can be opened as .../dashboard/#pair=<code>. The code is as good as a password for five minutes: it leaves the address bar at once, lives only in this
// variable, and is handed out once. It is never stored and never logged.
let code: string | null = null;

export function takePairCode(loc: { hash: string; pathname: string; search: string }, hist: { replaceState(data: unknown, unused: string, url: string): void }): void {
  if (!loc.hash.startsWith('#pair=')) return;
  const value = loc.hash.slice('#pair='.length);
  hist.replaceState(null, '', loc.pathname + loc.search);
  code = /^[A-Za-z0-9]{4,32}$/.test(value) ? value : null;
}
export const hasPairCode = (): boolean => code !== null;
export function spendPairCode(): string | null { const c = code; code = null; return c; }
