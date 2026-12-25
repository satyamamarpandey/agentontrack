import { readResult } from '../../lib/results';
import { Article } from '../content';
import { Catalog, type Entry } from './catalog';

export const metadata = { title: 'Integrations' };

interface Starts { asOf: string; agents: { id: string; name: string; maker: string; command: string; status: string; commandSource: { kind: string; url: string }; runs: { system: string; version: string | null; gate: string | null; passed: number; total: number; failed: string[]; notObserved: string[] }[] }[] }
const START_STATUS: Record<string, string> = { tested: 'Tested', partial: 'Partly tested', failed: 'A check failed', 'sign-in-needed': 'Tested up to its login', 'not-tested': 'Not tested' };
const ORDER = ['tested', 'partial', 'failed', 'sign-in-needed', 'not-tested'];

export default function Integrations() {
  const starts = readResult<Starts>('acp-certification.json');
  const data = readResult<{ entries: Entry[]; models: any[] }>('provider-certification.json');
  return (
    <Article title="Integrations" intro="An agent runtime and a model API are different things. A runtime has tools, hooks and sessions, and is what AgentOnTrack gates. A model API only answers. Each row says exactly what was run. All of it is self-run.">
      <h2 id="runtimes">Platforms</h2>
      <p>This table describes the current source, which includes adapters that have never run on the real programs. The stable download is 1.0.0-rc.3 and may differ from it; a newer preview is described on the install page. Check a platform's status before relying on it.</p>
      <p>Only what was seen on the real program counts. A scripted model means the real program, hooks and shell, with planned tool calls, which tests the host and the gate, not how a model behaves. Blocked means it needs an account or paid plan we do not have, so it has <b>not</b> been shown to work. Connection status for your own machine is on the <a href="../dashboard/">dashboard</a>, in Agents. Names are shown as text, since these products' logos belong to their owners, and this project is not affiliated with any of them.</p>
      {data ? <Catalog entries={data.entries} /> : <p>Unavailable</p>}

      {starts ? <>
        <h2 id="one-place">Many agents, one project</h2>
        <p>Claude Code and Codex start through their own interfaces. Most other agents start through the Agent Client Protocol, which their makers publish. They share the project's goal, approvals, decisions and evidence, and one can hand its work to another. You can also add an agent of your own that speaks the protocol. This is in the 1.0.0-rc.10 pre-release; the plain installer does not install it.</p>
        <p>These runs used each maker's real program with a scripted model, on {starts.asOf}. They test the program and the gate, not how a model behaves. Where the agent's hook was seen working this way, it decides before each action. For the others, only the agent's own request for permission comes first: an action it takes without asking is noticed afterwards, and ends the run if your policy did not allow it.</p>
        <div className="table-wrap" tabIndex={0}><table data-testid="start-table">
          <thead><tr><th scope="col">Agent</th><th scope="col">Started by AgentOnTrack</th><th scope="col">What was run</th><th scope="col">What comes before an action</th></tr></thead>
          <tbody>
            {[...starts.agents].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)).map((a) => (
              <tr key={a.id} data-testid={`start-${a.id}`} data-status={a.status}>
                <th scope="row">{a.name}<br /><span className="muted small">{a.maker}</span></th>
                <td><b>{START_STATUS[a.status] ?? a.status}</b><br /><code className="small">{a.command}</code></td>
                <td>{a.runs.length ? a.runs.map((r) => <div key={r.system}>{r.system}, {r.version}: {r.passed} of {r.total} checks{[...r.failed, ...r.notObserved].length && a.status !== 'sign-in-needed' ? `. Not seen: ${[...r.failed, ...r.notObserved].join('; ')}` : ''}</div>) : a.commandSource.kind === 'maker' ? 'Nothing yet. The command is from the maker\'s documentation.' : 'Nothing yet. The command is from the protocol\'s public list.'}{a.status === 'sign-in-needed' ? <div className="muted small">It asked for its maker's own login, so the rest has not been tested.</div> : null}</td>
                <td>{a.runs[0]?.gate === 'hooks' ? 'Its hook' : a.runs[0]?.gate === 'asks' ? 'Its own request' : 'Not tested'}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </> : null}

      <h2 id="models">Model API connectivity</h2>
      <p>This is about what the agent talks to. It says nothing about enforcement, which comes from the runtime in front of the model.</p>
      <div className="table-wrap" tabIndex={0}><table data-testid="model-table">
        <thead><tr><th scope="col">Model source</th><th scope="col">Reached through</th><th scope="col">What was run</th></tr></thead>
        <tbody>
          <tr><th scope="row">Anthropic, Claude Haiku</th><td>Claude Code's own login</td><td>Real runs and the matched benchmark. No other Claude model was benchmarked</td></tr>
          <tr><th scope="row">OpenAI hosted models</th><td>Codex</td><td>Run for real, logged in through ChatGPT, on one Windows machine, in a few trials. Not run on Linux or macOS</td></tr>
          <tr><th scope="row">Hermes hosted models</th><td>Hermes</td><td>Not tested: needs a login the owner has not provided</td></tr>
          {(data?.models ?? []).map((m: any) => <tr key={m.name}><th scope="row">{m.name}</th><td>{m.through}</td><td>{m.result}</td></tr>)}
        </tbody>
      </table></div>
      <p><code>agentontrack probe &lt;url&gt;</code> tests what an endpoint actually does.</p>

      <h2>MCP</h2>
      <p>A local stdio MCP server exposes project state, proposals and handoffs. It has no approval, policy or shell tool. MCP is not the security boundary: the hooks are.</p>
    </Article>
  );
}
