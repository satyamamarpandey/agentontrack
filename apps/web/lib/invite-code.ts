// The invitation code, kept while someone confirms their email: the confirmation page sends them back to /join/ without it.
// It is only a convenience. The database rules still decide whether the signed-in, confirmed person may use it.
const KEY = 'aot-invite';
const MAX_AGE = 30 * 86_400_000; // the longest an invitation can live

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function forgetInvite(store: Store): void {
  try { store.removeItem(KEY); } catch { /* storage may be blocked */ }
}

/** The code to use: the one in the address, else the one kept from before. A well-formed one from the address is kept. */
export function inviteCode(fromAddress: string, store: Store, now = Date.now()): string {
  try {
    if (fromAddress) {
      if (/^[A-Za-z0-9_-]{32,64}$/.test(fromAddress)) store.setItem(KEY, JSON.stringify({ t: fromAddress, at: now }));
      return fromAddress;
    }
    const kept = JSON.parse(store.getItem(KEY) ?? 'null') as { t?: unknown; at?: unknown } | null;
    if (kept && typeof kept.t === 'string' && typeof kept.at === 'number' && now - kept.at < MAX_AGE) return kept.t;
    if (kept) forgetInvite(store);
  } catch { /* storage may be blocked */ }
  return fromAddress;
}
