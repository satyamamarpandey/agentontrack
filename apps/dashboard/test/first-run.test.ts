import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from '../node_modules/react/index.js';
import { renderToStaticMarkup } from '../node_modules/react-dom/server.js';
import { Progress } from '../src/mobile';
import { recentNote } from '../src/home';
import { hasPairCode, takePairCode, spendPairCode } from '../src/pair-link';
import { personalPhoneUrl } from '../src/phone-pop';
import { PROJECTS_POLL_MS, watchProjects } from '../src/project-watch';
import { QrCode } from '../src/qr';
import { PhoneLevelChoice } from '../src/remote';
import { Badge, criteriaText, plainLine } from '../src/ui';

const html = (c: unknown, props: object) => renderToStaticMarkup(createElement(c as never, props as never));

describe('a pairing link', () => {
  const take = (hash: string) => { const seen: string[] = []; takePairCode({ hash, pathname: '/dashboard/', search: '' }, { replaceState: (_d, _u, url) => seen.push(url) }); return seen; };
  it('leaves the address bar at once and is handed out once', () => {
    expect(take('#pair=ABCD2345')).toEqual(['/dashboard/']);
    expect(hasPairCode()).toBe(true);
    expect(spendPairCode()).toBe('ABCD2345');
    expect(spendPairCode()).toBeNull();
  });
  it('removes a broken one too, and leaves other addresses alone', () => {
    expect(take('#pair=<x>')).toEqual(['/dashboard/']);
    expect(hasPairCode()).toBe(false);
    expect(take('#settings')).toEqual([]);
  });
});

describe('the phone address', () => {
  it('is a full https link', () => expect(personalPhoneUrl('https://pandeysatyam.com', '/agentontrack/account/', 'abc')).toBe('https://pandeysatyam.com/agentontrack/m/#for/abc'));
  it('has a QR code', () => expect(html(QrCode, { text: 'https://example.com', label: 'QR' })).toMatch(/data-url="https:\/\/example.com".*<path d="M/));
});

describe('approving a phone', () => {
  it('asks plainly, explains both and starts on Look only', () => {
    const out = html(PhoneLevelChoice, { did: 'd', level: 'view', onChange: () => undefined });
    expect(out).toContain('What may this phone do?');
    expect(out).toContain('cannot start or change anything');
    expect(out).toContain('start and stop tasks');
    expect(out).toMatch(/checked="" value="view"|value="view" checked=""|checked=""[^>]*value="view"/);
  });
  it('tells a look-only phone why it cannot start a task and what to do', () => {
    const view = (level: string) => html(Progress, { s: {}, can: true, call: async () => undefined, send: async () => true, choices: { agents: [], models: [], err: '', level }, refine: async () => undefined });
    expect(view('view')).toContain('This phone can only look');
    expect(view('view')).toContain('Let it control');
    expect(view('control')).not.toContain('This phone can only look');
  });
});

describe('words on result screens', () => {
  it('are plain', () => {
    expect(html(Badge, { value: 'IMPLEMENTED_UNVERIFIED' })).toContain('Done, not checked');
    expect(criteriaText({ passed: 0, total: 0 })).toBe('No checks are set up, so this was not checked.');
    expect(plainLine('result: success')).toBe('Finished.');
  });
});

describe('a project added by a phone', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('reaches an open desktop page', async () => {
    vi.useFakeTimers();
    const changed = vi.fn(); let rows = [{ id: 'a' }];
    const stop = watchProjects(async () => rows, [{ id: 'a' }], changed, () => false);
    await vi.advanceTimersByTimeAsync(PROJECTS_POLL_MS);
    expect(changed).not.toHaveBeenCalled();
    rows = [{ id: 'a' }, { id: 'b' }];
    await vi.advanceTimersByTimeAsync(PROJECTS_POLL_MS);
    expect(changed).toHaveBeenCalledWith(rows);
    stop();
  });
});

describe('Home before the first project', () => {
  it('does not report sessions as broken', () => {
    expect(recentNote(true, 0)).toContain('will appear here');
    expect(recentNote(true, 1)).toContain('unavailable');
  });
});
