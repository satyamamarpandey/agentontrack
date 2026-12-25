import Link from './link';
import { Article } from './content';

export const metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <Article title="This page could not be found" intro="The address may be mistyped, or the page may have moved.">
      <div className="row" data-testid="not-found">
        <Link className="btn primary" href="/">Go to the home page</Link>
        <Link className="btn" href="/install">Install</Link>
        <Link className="btn" href="/docs">Documentation</Link>
      </div>
    </Article>
  );
}
