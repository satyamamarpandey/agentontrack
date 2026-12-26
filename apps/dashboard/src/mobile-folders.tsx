// Folders under the roots allowed at the computer, and every running session. The phone only ever sends a root id and folder names.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './icons';
import { folderCreateParams, folderListParams, folderOpenParams, ISOLATION_LIMIT, phoneError, projectParams } from './phone-call';
import { ActionResult, ago, Freshness, Shell, useAction, useOnline, usePresence } from './mobile-shared';
import type { Backend, Snapshot } from './mobile-backend';

export type ComputerTab = '_projects' | '_folders' | '_running';
interface Entry { name: string; project?: string; blocked?: 'inside-project' | 'contains-project' }
export interface FolderAt { cid: string; root: { id: string; label: string } | null; trail: Entry[]; opened?: { project: string; name: string; notice?: string } }
type Go = (r: { cid?: string; project?: string; tab?: 'activity' | 'progress' }) => void;

const ISOLATION_NOTE = `A folder first opened from here is isolated: agents there are refused files outside it. ${ISOLATION_LIMIT}`;

export function ComputerTabs({ cid, current, go }: { cid: string; current: ComputerTab; go: Go }) {
  const tabs: { id: ComputerTab; label: string; icon: IconName }[] = [{ id: '_projects', label: 'Projects', icon: 'layers' }, { id: '_folders', label: 'Folders', icon: 'folder' }, { id: '_running', label: 'Running', icon: 'terminal' }];
  return (
    <nav className="m-tabs" aria-label="Computer">
      {tabs.map((t) => <button key={t.id} aria-current={current === t.id ? 'page' : undefined} onClick={() => go(t.id === '_projects' ? { cid } : { cid, project: t.id })} data-testid={`m-nav${t.id}`}><Icon name={t.icon} size={22} />{t.label}</button>)}
    </nav>
  );
}

export function GoalForm({ current, can, save }: { current: string | null; can: boolean; save: (statement: string) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const [saved, setSaved] = useState('');
  const goal = saved || current;
  return (
    <section className="m-card stack" data-testid="m-goal">
      <h2>Goal</h2>
      <p className="m-note">{goal ?? 'No goal yet. A session can start without one.'}</p>
      <label>{goal ? 'New goal' : 'Set a goal'}<textarea rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} name="m-goal-text" data-testid="m-goal-text" placeholder="What should be achieved here?" /></label>
      <button className="btn m-btn" disabled={!can || !text.trim()} data-testid="m-goal-save" onClick={() => void save(text.trim()).then((ok) => { if (ok) { setSaved(text.trim()); setText(''); } })}>Save the goal</button>
    </section>
  );
}

/* ---------- Folders ---------- */

interface Level { items: Entry[]; page: number; more: boolean; loading: boolean; err: string }

export function FoldersScreen({ be, cid, at, setAt, go, sessionForm }: { be: Backend; cid: string; at: FolderAt; setAt: (a: FolderAt) => void; go: Go; sessionForm: (project: { id: string; name: string }) => ReactNode }) {
  const { last, online } = usePresence(be, cid);
  const phoneOnline = useOnline();
  const [roots, setRoots] = useState<{ id: string; label: string }[] | null>(null);
  const [rootsErr, setRootsErr] = useState('');
  const [levels, setLevels] = useState<Record<string, Level>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [name, setName] = useState('');
  const [list, setList] = useState<Snapshot | null>(null);
  const a = useAction();
  const can = online && phoneOnline && !a.busy;
  useEffect(() => be.watchSnapshot(cid, 'list', setList), [be, cid]);

  const loadRoots = useCallback(() => {
    setRootsErr('');
    be.call<{ roots: { id: string; label: string }[] }>(cid, 'folders.roots', {}).then((r) => setRoots(r.roots)).catch((e) => setRootsErr(phoneError(e).message));
  }, [be, cid]);
  const asked = useRef(false);
  useEffect(() => { if (online && !asked.current) { asked.current = true; loadRoots(); } }, [online, loadRoots]);

  const keyOf = (path: string[]) => JSON.stringify([at.root?.id, ...path]);
  const load = async (path: string[], page = 0) => {
    const root = at.root; if (!root) return;
    const key = keyOf(path);
    setLevels((l) => ({ ...l, [key]: { items: page ? l[key]?.items ?? [] : [], page, more: false, loading: true, err: '' } }));
    try {
      const r = await be.call<{ folders: Entry[]; more: boolean }>(cid, 'folders.list', folderListParams(root.id, path, page));
      setLevels((l) => ({ ...l, [key]: { items: page ? [...(l[key]?.items ?? []), ...r.folders] : r.folders, page, more: r.more, loading: false, err: '' } }));
    } catch (e) {
      // What was already received stays; "Try again" asks for the same page.
      setLevels((l) => ({ ...l, [key]: { items: l[key]?.items ?? [], page, more: false, loading: false, err: phoneError(e).message } }));
    }
  };
  const path = at.trail.map((t) => t.name);
  const hereKey = keyOf(path);
  useEffect(() => { if (at.root && online && !at.opened && !levels[hereKey]) void load(path); }, [hereKey, online, at.opened]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = (next: Partial<FolderAt>) => { a.clear(); setName(''); setAt({ cid, root: at.root, trail: at.trail, ...next }); };
  const up = () => (at.opened ? move({}) : at.trail.length ? move({ trail: at.trail.slice(0, -1) }) : at.root ? move({ root: null, trail: [] }) : go({}));

  const items: any[] = Array.isArray(list?.body) ? list!.body : (list?.body?.items ?? []);
  const shell = (body: ReactNode) => (
    <Shell title={at.opened ? at.opened.name : 'Folders'} back={up} tabs={<ComputerTabs cid={cid} current="_folders" go={go} />}>
      <Freshness online={online} last={last} snap={list} />
      {body}
    </Shell>
  );
  /** Every folder request, with the plain "update your computer" answer for an older companion. */
  const ask = <T,>(action: string, params: object) => be.call<T>(cid, action, params).catch((e) => { throw phoneError(e); });

  if (at.opened) {
    const { project, name: folder, notice } = at.opened;
    return shell(
      <>
        {notice ? <p className="alert warn" role="note" data-testid="m-isolation">Agents here are refused files outside this folder. {ISOLATION_LIMIT}</p> : <p className="m-note">This folder was already a project, so its settings on the computer are unchanged.</p>}
        <GoalForm key={`goal-${project}`} current={items.find((p) => p.id === project)?.goal ?? null} can={can} save={async (statement) => (await a.run(() => ask('goal.set', projectParams(project, 'goal.set', { statement })), 'Goal saved on your computer.')) !== undefined} />
        <ActionResult a={a} />
        {sessionForm({ id: project, name: folder })}
        <button className="btn m-btn" onClick={() => go({ cid, project, tab: 'progress' })} data-testid="m-open-project">Open the project page</button>
      </>,
    );
  }

  if (!at.root) {
    return shell(
      <>
        {rootsErr ? <div className="m-card stack" role="alert"><p>{rootsErr}</p><button className="btn m-btn" onClick={loadRoots}>Try again</button></div> : null}
        {!roots && !rootsErr ? <p className="m-note" role="status">Asking your computer for its folders…</p> : null}
        {roots?.length === 0 ? <div className="m-card stack" data-testid="m-no-roots"><h2>No folder is allowed yet</h2><p className="m-note">On your computer, open Settings and add a folder under Folders for your phone, or run <code>agentontrack remote setup</code>. A phone cannot add one.</p><button className="btn m-btn" onClick={loadRoots}>Look again</button></div> : null}
        {(roots ?? []).map((r) => <button key={r.id} className="m-card m-row" onClick={() => move({ root: r, trail: [] })} data-testid="m-root"><Icon name="folder" size={22} /><b className="grow m-name">{r.label}</b><Icon name="chevron" /></button>)}
      </>,
    );
  }

  const root = at.root;
  const here = at.trail.at(-1);
  const inside = here?.blocked === 'inside-project' || at.trail.slice(0, -1).some((t) => t.project);
  const contains = here?.blocked === 'contains-project';
  const openHere = async () => {
    if (here?.project) { move({ opened: { project: here.project, name: here.name } }); return; }
    const r = await a.run(() => ask<{ project: string; notice?: string }>('folders.open', folderOpenParams(root.id, path)), 'Opened on your computer.');
    if (r) setAt({ cid, root, trail: at.trail, opened: { project: r.project, name: here?.name ?? root.label, ...(r.notice ? { notice: r.notice } : {}) } });
  };
  const create = async () => {
    const r = await a.run(() => ask<{ folder: string }>('folders.create', folderCreateParams(root.id, path, name)), 'Folder made.');
    if (!r) return;
    setLevels((l) => { const next = { ...l }; delete next[hereKey]; return next; });
    setName('');
    setAt({ cid, root, trail: [...at.trail, { name: r.folder }] });
  };

  const rows = (chain: Entry[], depth: number): ReactNode => {
    const p = chain.map((t) => t.name);
    const level = levels[keyOf(p)];
    const indent = { paddingLeft: Math.min(depth, 5) * 16 };
    return (
      <ul className="m-tree">
        {(level?.items ?? []).map((e) => {
          const childKey = keyOf([...p, e.name]);
          const open = expanded.has(childKey);
          const toggle = () => {
            const next = new Set(expanded);
            if (open) next.delete(childKey);
            else { next.add(childKey); if (!levels[childKey] || levels[childKey]!.err) void load([...p, e.name]); }
            setExpanded(next);
          };
          return (
            <li key={e.name}>
              <div className="m-tree-row" style={indent}>
                <button className="m-twist" aria-expanded={open} aria-label={`${open ? 'Close' : 'Expand'} ${e.name}`} onClick={toggle}><Icon name={open ? 'chevronDown' : 'chevron'} size={18} /></button>
                <button className="m-folder" onClick={() => move({ trail: [...chain, e] })} data-testid="m-folder">
                  <span className="m-name">{e.name}</span>
                  {e.project ? <span className="badge good">project</span> : e.blocked ? <span className="badge muted">{e.blocked === 'inside-project' ? 'in a project' : 'has a project'}</span> : null}
                </button>
              </div>
              {open ? rows([...chain, e], depth + 1) : null}
            </li>
          );
        })}
        {level?.loading ? <li className="m-note" style={indent} role="status">Loading…</li> : null}
        {level?.err ? <li style={indent} className="stack"><p className="alert bad" role="alert">{level.err}</p><button className="btn m-btn" onClick={() => void load(p, level.page)}>Try again</button></li> : null}
        {level && !level.loading && !level.err && !level.items.length ? <li className="m-note" style={indent}>No folders here.</li> : null}
        {level?.more ? <li style={indent}><button className="btn m-btn" disabled={!online} onClick={() => void load(p, level.page + 1)} data-testid="m-more">More folders</button></li> : null}
      </ul>
    );
  };

  return shell(
    <>
      <nav className="m-crumbs" aria-label="Folder path">
        <button onClick={() => move({ root: null, trail: [] })}>All folders</button>
        <button onClick={() => move({ trail: [] })} aria-current={at.trail.length ? undefined : 'location'}>{root.label}</button>
        {at.trail.map((t, i) => <button key={i} onClick={() => move({ trail: at.trail.slice(0, i + 1) })} aria-current={i === at.trail.length - 1 ? 'location' : undefined}>{t.name}</button>)}
      </nav>
      <section className="m-card stack" data-testid="m-here">
        <h2 className="m-name">{here?.name ?? root.label}</h2>
        {here?.project ? <p className="m-note">This folder is a project.</p>
          : inside ? <p className="m-note">This folder is inside a project, so it cannot be a project of its own.</p>
          : contains ? <p className="m-note">This folder contains a project, so it cannot be a project itself.</p>
          : <p className="m-note">{ISOLATION_NOTE}</p>}
        {inside || contains ? null : <button className="btn primary m-btn" disabled={!(here?.project || can)} onClick={() => void openHere()} data-testid="m-open-folder">{here?.project ? 'Use this project' : 'Open this folder'}</button>}
        <ActionResult a={a} />
      </section>
      {rows(at.trail, 0)}
      <form className="m-card stack" onSubmit={(e) => { e.preventDefault(); if (can && name.trim()) void create(); }}>
        <label>New folder here<input value={name} maxLength={255} onChange={(e) => setName(e.target.value)} name="m-folder-name" data-testid="m-folder-name" autoComplete="off" autoCapitalize="off" placeholder="Folder name" /></label>
        <button type="submit" className="btn m-btn" disabled={!can || !name.trim()} data-testid="m-folder-create">Make folder</button>
      </form>
      <button className="btn m-btn" disabled={!online || levels[hereKey]?.loading} onClick={() => void load(path)}>Reload this list</button>
    </>,
  );
}

/* ---------- Everything running ---------- */

interface Running { project: { id: string; name: string }; runId: string; sessionId?: string; agent?: string; started: number; status: string; tail: string[] }
/** Each ask is a round trip through the relay, so it is not asked often, and not at all while the page is hidden. */
const POLL_MS = 15_000;

export function RunningScreen({ be, cid, go }: { be: Backend; cid: string; go: Go }) {
  const { last, online } = usePresence(be, cid);
  const phoneOnline = useOnline();
  const [list, setList] = useState<Running[] | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const a = useAction();
  const flying = useRef(false);
  const refresh = useCallback(async () => {
    if (flying.current) return;
    flying.current = true;
    try { const r = await be.call<{ sessions: Running[] }>(cid, 'sessions.running', {}, 20_000); setList(r.sessions); setAt(Date.now()); setErr(''); }
    catch (e) { setErr(phoneError(e).message); } finally { flying.current = false; }
  }, [be, cid]);
  useEffect(() => {
    if (!online || !phoneOnline) return undefined;
    void refresh();
    const t = setInterval(() => { if (!document.hidden) void refresh(); }, POLL_MS);
    return () => clearInterval(t);
  }, [online, phoneOnline, refresh]);
  const can = online && phoneOnline;
  const stop = async (r: Running) => {
    await a.run(() => be.call(cid, 'run.stop', projectParams(r.project.id, 'run.stop', { runId: r.runId })), `Stopped in ${r.project.name}.`);
    await refresh();
  };
  return (
    <Shell title="Running" back={() => go({ cid })} tabs={<ComputerTabs cid={cid} current="_running" go={go} />}>
      <Freshness online={online} last={last} snap={null} />
      <div className="row wrap"><span className="m-note grow" role="status">{at ? `${list?.length ?? 0} running, asked ${ago(at)}.` : 'Asking your computer…'}</span><button className="btn m-btn" disabled={!can} onClick={() => void refresh()} data-testid="m-running-refresh">Refresh</button></div>
      {err ? <p className="alert bad" role="alert">{err}</p> : null}
      <ActionResult a={a} />
      {list?.length === 0 ? <div className="m-card"><p>Nothing is running.</p></div> : null}
      {(list ?? []).map((r) => (
        <section key={r.runId} className="m-card stack" data-testid="m-running" data-status={r.status}>
          <div className="row wrap"><b className="grow m-name">{r.project.name}</b><span className="badge">{r.status}</span></div>
          <p className="m-note">{r.agent ?? 'agent'}, started {ago(r.started)}</p>
          <pre className="code small" tabIndex={0}>{r.tail.join('\n') || 'No output yet.'}</pre>
          <div className="row wrap">
            <button className="btn m-btn grow" onClick={() => go({ cid, project: r.project.id, tab: 'activity' })}>Open project</button>
            <button className="btn danger m-btn grow" disabled={!can || a.busy} onClick={() => void stop(r)} data-testid="m-stop-run">Stop</button>
          </div>
        </section>
      ))}
    </Shell>
  );
}
