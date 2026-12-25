import type { Metadata } from 'next';
import { ACCOUNTS_ENABLED } from '../../../lib/accounts-config';
import { Article } from '../../content';
import { ActionScreen } from './screen';

export const metadata: Metadata = { title: 'Your account', robots: { index: false }, referrer: 'no-referrer' };

export default function Action() {
  if (!ACCOUNTS_ENABLED) return <Article title="Your account" intro="This build of the site has no accounts, so account links cannot be used here."><p>Open the link on the live site instead.</p></Article>;
  return <ActionScreen />;
}
