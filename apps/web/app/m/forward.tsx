'use client';
import { useEffect, useState } from 'react';
import { BASE_PATH } from '../../lib/accounts-config';
import { TAG_FRAGMENT } from '../../lib/phone-tag';

const BASE = `${BASE_PATH}/dashboard/?m=1`;

export function PhoneForward() {
  // A personal link (`/m/#for/<tag>`) keeps its tag; any other fragment is dropped, never passed on.
  const [target, setTarget] = useState(BASE);
  useEffect(() => {
    const m = TAG_FRAGMENT.exec(location.hash);
    const next = m ? `${BASE}#for/${m[1]}` : BASE;
    setTarget(next);
    window.location.replace(next);
  }, []);
  return (
    <>
      <p>If nothing happens, <a className="btn primary" href={target} data-testid="phone-forward-link">open the phone controller</a>.</p>
      <p className="muted">Sign in with the same account you used on your computer. Your phone only controls what you have approved on that computer, and every phone is approved there first. Phone control is experimental.</p>
    </>
  );
}
