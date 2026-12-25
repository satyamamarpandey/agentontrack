// The personal phone link's tag. The web site and the dashboard each hold a copy of the function (the site does not depend on the dashboard); these vectors pin both to the same answer,
// computed independently with Node's crypto. A tag is a hint, never a credential: it must not reveal the account id and must differ between accounts.
import { describe, expect, it } from 'vitest';
import { phoneTag as webTag, TAG_FRAGMENT } from '../../../apps/web/lib/phone-tag';
import { phoneTag as dashTag } from '../../../apps/dashboard/src/phone-tag';

const VECTORS: [string, string][] = [['uid-test-1', 'f7rqfj6fejo2'], ['uid-test-2', 'orhr2y6fgg5p']];

describe('personal phone link tag', () => {
  it.each(VECTORS)('%s gives %s in both copies', async (uid, tag) => {
    expect(await webTag(uid)).toBe(tag);
    expect(await dashTag(uid)).toBe(tag);
  });
  it('is 12 lowercase base32 characters, differs between accounts, and does not contain the account id', async () => {
    const a = await webTag('abcdefghijklmnopqrstuvwxyz012345'); const b = await webTag('abcdefghijklmnopqrstuvwxyz012346');
    expect(a).toMatch(/^[a-z2-7]{12}$/); expect(a).not.toBe(b);
    expect(a).not.toContain('abcdef');
  });
  it('only a well-formed fragment is accepted', () => {
    expect(TAG_FRAGMENT.test('#for/f7rqfj6fejo2')).toBe(true);
    for (const bad of ['', '#for/', '#for/F7RQFJ6FEJO2', '#for/f7rqfj6fejo', '#for/f7rqfj6fejo21', '#for/f7rqfj6fejo1', '#x/f7rqfj6fejo2', '#for/f7rqfj6fejo2&a=1', '#for/../etc']) expect(TAG_FRAGMENT.test(bad), bad).toBe(false);
  });
});
