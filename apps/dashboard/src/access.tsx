import { useState } from 'react';
import { get, isDemo, post } from './api';
import { useHuman } from './human';
import { ISOLATION_LIMIT } from './phone-call';
import { Loading, useLoad } from './ui';

interface Access { roots: { id: string; path: string; addedAt: string }[]; maxRuns: number }
interface ProjectRow { id: string; name: string; root: string; isolated?: boolean; archived?: boolean; missing?: boolean }

/** What a phone may reach, how many agents may run at once, and which projects keep agents to their folder. All of it is decided at this computer. */
export function FolderAccessCard() {
  const access = useLoad<Access>(() => get('/api/access'), []);
  const projects = useLoad<ProjectRow[]>(() => get('/api/projects'), []);
  const [path, setPath] = useState('');
  const [max, setMax] = useState('');
  const [msg, setMsg] = useState('');
  const reload = () => { setPath(''); setMax(''); access.reload(); projects.reload(); };
  const { ask, dialog } = useHuman(reload);
  if (isDemo()) return null;
  if (!access.data) return <Loading error={access.error} />;
  const a = access.data;
  const change = async (url: string, body: object) => { setMsg(''); try { await post(url, body); reload(); } catch (e) { setMsg((e as Error).message); } };
  const wanted = Number(max || a.maxRuns);
  const saveMax = () => {
    if (wanted > a.maxRuns) ask({ title: 'Allow more sessions at once', detail: <p className="small">Up to {wanted} agent sessions will be able to run at the same time on this computer.</p>, path: '/api/access/max-runs', body: { maxRuns: wanted } });
    else void change('/api/access/max-runs', { maxRuns: wanted });
  };
  const addRoot = () => {
    const folder = path.trim();
    if (folder) ask({ title: 'Allow a folder for your phone', detail: <p className="small">Trusted phones will be able to see folder names under <code>{folder}</code>, and make and open project folders there.</p>, path: '/api/access/roots', body: { path: folder } });
  };
  const listed = (projects.data ?? []).filter((p) => !p.archived && !p.missing);
  return (
    <section className="card stack" data-testid="folder-access" aria-labelledby="fa-h">
      {dialog}
      <h2 id="fa-h">Folders for your phone</h2>
      <p className="muted small">A trusted phone can see folder names under these folders, and can make and open project folders there when phones may start agents. It never sees file names or contents this way, and it cannot change this list.</p>
      <p className="small">To set up phone use in one step, run <code>agentontrack remote setup</code> in a terminal on this computer.</p>
      {msg ? <div className="alert bad" role="alert">{msg}</div> : null}
      {a.roots.length === 0 ? <p className="muted small" data-testid="fa-none">No folder is allowed, so a phone sees none.</p> : (
        <ul className="list">{a.roots.map((r) => <li key={r.id} className="row wrap"><code className="grow">{r.path}</code><button className="btn small" onClick={() => void change('/api/access/roots/remove', { id: r.id })} data-testid={`fa-remove-${r.id}`}>Remove</button></li>)}</ul>
      )}
      {a.roots.length ? <p className="muted small">Removing a folder stops phone browsing there. Projects already opened stay usable from the phone.</p> : null}
      <form className="row wrap" onSubmit={(e) => { e.preventDefault(); addRoot(); }}>
        <label className="grow">Folder or drive (full path)<input value={path} onChange={(e) => setPath(e.target.value)} name="fa-path" data-testid="fa-path" autoComplete="off" /></label>
        <button type="submit" className="btn end-self" disabled={!path.trim()} data-testid="fa-add">Add…</button>
      </form>
      <div className="row wrap">
        <label>Agent sessions at once
          <select value={wanted} onChange={(e) => setMax(e.target.value)} name="fa-max" data-testid="fa-max">{[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{n}</option>)}</select>
        </label>
        <button className="btn end-self" disabled={wanted === a.maxRuns} onClick={saveMax} data-testid="fa-max-save">Save</button>
      </div>
      <h3>Isolated projects</h3>
      <p className="muted small">In an isolated project, agents are refused files outside its folder. {ISOLATION_LIMIT}</p>
      {projects.error ? <div className="alert bad" role="alert">{projects.error}</div> : null}
      {listed.length === 0 ? <p className="muted small">No project is registered yet.</p> : (
        <ul className="list">{listed.map((p) => (
          <li key={p.id}>
            <label className="check">
              <input type="checkbox" role="switch" checked={!!p.isolated} data-testid={`fa-isolated-${p.id}`} onChange={(e) => {
                if (e.target.checked) void change('/api/projects/isolated', { id: p.id, isolated: true });
                else ask({ title: 'Stop isolating this project', detail: <p className="small">Agents in <b>{p.name}</b> will be able to reach outside its folder again.</p>, path: '/api/projects/isolated', body: { id: p.id, isolated: false }, project: p.id });
              }} />
              <span><b>{p.name}</b> <span className="muted">{p.root}</span></span>
            </label>
          </li>
        ))}</ul>
      )}
    </section>
  );
}
