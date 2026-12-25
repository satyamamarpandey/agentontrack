import { Article } from '../content';
import { PhoneForward } from './forward';

export const metadata = { title: 'Control from your phone' };

/** The short address printed in the dashboard (`/m`): it forwards to the phone controller so nobody has to type the long one. */
export default function Phone() {
  return (
    <Article title="Control from your phone" intro="Opening the phone controller…">
      <PhoneForward />
    </Article>
  );
}
