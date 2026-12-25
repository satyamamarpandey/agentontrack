/**
 * Same tag as apps/web/lib/phone-tag.ts (one test pins both). A tag is a hint that lets the phone controller notice "this link is for another account". It is never a credential:
 * every phone Firestore path is built from the signed-in uid, never from the address.
 */
const PREFIX = 'agentontrack/phone-link/v1:';
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
const KEY = 'aot-link-tag';

export async function phoneTag(uid: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(PREFIX + uid)));
  let bits = '';
  for (const b of d.slice(0, 8)) bits += b.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < 12; i++) out += B32[parseInt(bits.slice(i * 5, i * 5 + 5), 2)];
  return out;
}

/** Reads a personal-link fragment (`#for/<12 base32>`) once, removes it from the address bar, and keeps it for this tab only. Anything else is ignored. */
export function takeLinkTag(): string | null {
  const m = /^#for\/([a-z2-7]{12})$/.exec(location.hash);
  try {
    if (m) {
      sessionStorage.setItem(KEY, m[1]!);
      history.replaceState(null, '', `${location.pathname}${location.search}`);
      return m[1]!;
    }
    return sessionStorage.getItem(KEY);
  } catch { return m ? m[1]! : null; }
}
