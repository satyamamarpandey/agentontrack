import { HAS_START, PREVIEW_PUBLISHED, PREVIEW_VERSION, RELEASE_VERSION } from '../../lib/release';
import { Article } from '../content';

export const metadata = { title: 'Changelog' };

export default function Changelog() {
  return (
    <Article title="Changelog" intro="Changes that matter to users.">
      <p className="alert" role="note" data-testid="changelog-state">The stable download on this site is {RELEASE_VERSION}. Newer versions below are pre-releases and are not what the plain installer installs.</p>
      {PREVIEW_PUBLISHED ? <>
        {HAS_START ? <>
          <h2>{PREVIEW_VERSION} (preview, published as a pre-release)</h2>
          <ul>
            <li>A security fix for Windows, affecting 1.0.0-rc.11 and earlier: a program left in a project folder could be run in place of the real one, outside the gate. Upgrade.</li>
            <li>The Windows install command failed in a normal PowerShell window in 1.0.0-rc.11 and earlier. It is fixed.</li>
            <li>After installing, type <code>agentontrack start</code>. It asks for your projects folder the first time, then opens this website already connected to your computer.</li>
            <li>Connecting a phone is simpler: a QR code, one code from your terminal, and a clear choice between looking only and controlling. Looking only is chosen for you.</li>
            <li>Not tested: a physical phone, scanning the QR code, and macOS or Linux for the new command.</li>
          </ul>
        </> : null}
        <h2>1.0.0-rc.11 (pre-release)</h2>
        <ul>
          <li>Speak a task and see it tidied up before anything is sent. Claude Code and Codex use your own allowance to tidy their prompts.</li>
          <li>Your phone can tell you when a usage limit resets. You can queue a task, and, if you turn it on, have it start once at the reset with nobody there. No provider has confirmed this is allowed on a subscription; the risk is yours.</li>
          <li>Give a folder or a drive to your phone, at the computer. The phone can then see folder names, make folders, open them as separate projects and run several agents at once. <code>agentontrack remote setup</code> sets this up once.</li>
          <li>Keeping folders apart blocks the ordinary ways out. It is not a sandbox: a determined agent or a script gets round it.</li>
          <li>A correction: earlier versions were described as having phone control switched off. The downloads hold no account settings, but this website does and passes them to a computer a member links, so it was not switched off.</li>
          <li>Not tested: a physical phone, a real microphone, a real usage limit, and a real restart with start-at-login.</li>
        </ul>
        <h2>1.0.0-rc.10 (pre-release)</h2>
        <ul>
          <li>AgentOnTrack can start many more agents, not only Claude Code and Codex: among them Gemini CLI, Copilot CLI, OpenCode, Hermes, Goose, Qwen Code and Mistral Vibe. The <a href="../integrations/#one-place">Integrations page</a> says what was tested for each, and what was not.</li>
          <li>Hand work from any connected agent to any other, to review it or to go on with it. The goal, decisions and evidence go along; approvals do not.</li>
          <li>Add an agent of your own that speaks the Agent Client Protocol.</li>
          <li>Problems found by the project's own review of this new code are fixed, among them one where pressing Start on OpenCode or Copilot could run a command from the project's files. Nobody independent has reviewed it.</li>
          <li>If an earlier version installed hooks for Cursor, Copilot, Gemini, OpenCode, Devin, Kiro or Cline, install them once more.</li>
        </ul>
        <h2>1.0.0-rc.9 (pre-release)</h2>
        <ul>
          <li>A security release: if you run 1.0.0-rc.7 or earlier, upgrade. It fixes what the project found in its own audit; nobody independent has reviewed it. Among the fixes: more ways to push, publish or upload are recognised and held for you, and other programs on your computer can no longer act as the dashboard.</li>
          <li>Codex: each file edit is judged by the files it touches, a command that cannot be read waits for your approval, and Codex does not start if one of its tools cannot be kept behind the approvals.</li>
          <li>Home is the first screen: pick a project and an agent, describe the task, press Start. The page no longer waits for the agent check after pairing.</li>
          <li>After upgrading, each browser pairs with the dashboard once more. Your projects stay connected.</li>
        </ul>
        <h2>1.0.0-rc.7 (pre-release)</h2>
        <ul>
          <li>Desktop only. Phone control is switched off in this build.</li>
          <li>Running several phases in a row, repeating a phase until its checks pass, and phone-started runs are refused for agents signed in with a subscription by the program itself; they need your own API key in paid API mode and a time-limited grant created with the terminal confirmation code.</li>
          <li>Sessions pane with New session, resume and history for sessions AgentOnTrack started, with Claude Code and Codex, read-only sessions, and image, PDF (Claude Code only) and text attachments.</li>
          <li>Stopping a run ends the agent and the programs it started; at most 4 agents at once; running agents stop when the dashboard is closed; plain messages for a missing or signed-out agent.</li>
          <li>Not verified: voice dictation with a real microphone, a physical phone, a real Firebase project. Provider terms for automated use are not confirmed. Not equal to Claude Code or Codex (no fork, effort choice, steering or queueing, native audio, subagent management).</li>
        </ul>
      </> : null}
      <h2>1.0.0-rc.5 (pre-release)</h2>
      <ul><li>Codex runs through its own app-server, with approvals, resume, an isolated-worktree run and a Claude Code and Codex cross-review; Claude Code and Codex attachments; managed goal and phase loops. Published as a pre-release; the stable download did not change.</li></ul>
      <h2>1.0.0-rc.4 (never published)</h2>
      <p className="muted small">This version was never released. Its changes first shipped in 1.0.0-rc.5. The phone remote control listed here is switched off in 1.0.0-rc.6 and was only ever tested against local emulators.</p>
      <ul>
        <li>Phone remote control for projects already on a computer you authorized: signed and encrypted end to end, approved device by device at the computer, with no terminal and no code editing, installable as an app. Plans with limits, a bounded loop, agent and model discovery from what the computer reports, commands sent only if the agent reported them, and next-prompt suggestions. Verified against the Firebase emulators, not a real Firebase project, and with device profiles, not physical phones.</li>
        <li>A new first screen: choose to continue on this computer, use an optional account (Google, GitHub or email, once the site's owner switches accounts on), or look at a labelled demo. An account never gives the website access to your computer.</li>
        <li>Connecting a computer is a guided step. The page looks for AgentOnTrack on your computer by itself, shows how to get and start it if it is not there, and asks for the one-time code from your terminal. If the computer stops answering, a clear screen offers Retry, Connect again, Download and the local dashboard.</li>
        <li>Projects registered on your computer appear as soon as it is connected, with search, sort, archive, and a way to find Git repositories inside one folder you name, import a folder, or copy a GitHub repository.</li>
        <li>A searchable catalog of 18 agents, editors, model servers and research tools, each with its maker's install page, how it connects, what has really been tested, and what it can and cannot do. Only agents that can really be started from AgentOnTrack show a Run control, decided by the helper.</li>
        <li>Six places to go: Projects, Workspace, Agents, Activity, Analytics, Settings. A Results and evidence center, with an exportable receipts file.</li>
        <li>Reading source files from the public site now needs a short permission you give in your terminal. The dashboard page has a Content-Security-Policy. <code>agentontrack dashboard --allow-origin</code> takes a dedicated hostname.</li>
        <li>Optional anonymous usage counts, off by default, with a preview of exactly what would be sent.</li>
        <li>Not changed or not claimed: accounts are written and tested against emulators only, and is off until the owner creates a Firebase project. Only Claude Code starts from the product. AgentOnTrack still used more tokens and time than the agent alone in its own benchmarks.</li>
      </ul>
      <h2>1.0.0-rc.3</h2>
      <ul>
        <li>A redesigned dashboard and site, with a command palette, light and dark themes, and dialogs that trap focus</li>
        <li>A Workspace screen: files with a hash-checked editor, a prompt composer with live output for Claude Code, team roles, approvals, handoffs, isolated git worktrees with diffs, and verification receipts</li>
        <li>A VS Code extension, in the release as <code>agentontrack-vscode.vsix</code>. It confirms nothing by itself and only reads in an untrusted workspace</li>
        <li>Team workflows including <code>spec-review</code>, and a handoff that never carries approvals over</li>
        <li>Not changed: in its own benchmarks AgentOnTrack still used more tokens and time than the agent alone. Only Claude Code starts from the product. Cursor and Antigravity are not tested</li>
      </ul>
      <h2>1.0.0-rc.2</h2>
      <ul>
        <li>Adapters over the same engine. Verified on the real programs with a scripted model: Copilot CLI, Gemini CLI, OpenCode and Cline CLI</li>
        <li>Cursor, Devin and Kiro adapters are written from their docs, and have never run on the real programs</li>
        <li>State over MCP for Continue, with no enforcement. Optional Perplexity config, on your own key</li>
        <li>A pre-action hook that cannot read a request now refuses it</li>
      </ul>
      <h2>1.0.0-rc.1</h2>
      <ul>
        <li>Installers and release archives for Linux, macOS and Windows, with checksums, and no prerequisites</li>
        <li><code>agentontrack setup</code>, a first-run path, and a hook self-test in <code>doctor</code></li>
        <li><code>agentontrack run codex</code>: refuses to start if the hook fails its test, and starts Codex in its own sandbox</li>
        <li><code>agentontrack self upgrade</code>, <code>rollback</code> and <code>uninstall [--purge]</code></li>
        <li>Recognisable weak checks now withhold VERIFIED, until strengthened or accepted with <code>task accept-weak</code> or in the dashboard</li>
        <li>Optional external log anchor: <code>anchor config</code>, <code>push</code>, <code>verify</code></li>
        <li><code>install claude-code --sandbox</code> on Linux and macOS. Not tested</li>
        <li>A session from an outside web page gets no confirmation codes: each change needs a code from your terminal</li>
        <li>The dashboard shows what each runtime does if its hook cannot run, and what contains its scripts</li>
        <li><b>Removed:</b> hosted accounts and sync. The website is static, and there is no server</li>
      </ul>
      <h2>0.2.0 (unreleased)</h2><ul><li>Local dashboard with secure pairing, and real agent runs</li><li>Witness file, approver passphrase and log recovery</li><li>Approval denial, expiry and duplicate handling</li><li>Goal proposal review, and test-weakening detection</li><li>Strict profile with file-change reversal</li><li>Hermes adapter and local-model probe</li></ul>
      <h2>0.1.0 (unreleased)</h2><ul><li>Core engine, Claude Code and Codex hooks, MCP server, CLI</li></ul>
    </Article>
  );
}
