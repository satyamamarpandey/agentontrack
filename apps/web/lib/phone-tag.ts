/**
 * The personal phone link's tag: the first 60 bits of SHA-256("agentontrack/phone-link/v1:" + uid), as 12 base32 characters. It is computed in the browser and stored nowhere.
 * It is NOT a credential: no document is keyed by it, nothing resolves it back to an account, and access stays "signed in, computer linked, phone approved on the computer".
 * It only lets the phone controller say "this link is for another account". The dashboard has its own copy (apps/dashboard/src/phone-tag.ts); one test pins both.
 */
const PREFIX = 'agentontrack/phone-link/v1:';
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';

export async function phoneTag(uid: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(PREFIX + uid)));
  let bits = '';
  for (const b of d.slice(0, 8)) bits += b.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < 12; i++) out += B32[parseInt(bits.slice(i * 5, i * 5 + 5), 2)];
  return out;
}

/** What the fragment of a personal link must look like; anything else is ignored. */
export const TAG_FRAGMENT = /^#for\/([a-z2-7]{12})$/;
