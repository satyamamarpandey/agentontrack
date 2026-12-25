AgentOnTrack 1.0.0-rc.10, a release candidate and **desktop preview**: a free, local-first control layer for AI coding agents. No AgentOnTrack account is required for local use. AgentOnTrack does not upload local project records by default. When you use an agent, information is processed by that agent's AI provider. All testing so far is by the project itself, and nobody independent has evaluated it.

**Read this first**

- **If you run rc.7 or earlier, upgrade.** It has security problems found by a self-run audit on 2026-11-19, fixed in rc.9 and later: `docs/security/AUDIT-2026-11-19.md`.
- This is a **pre-release**. It is not the stable release, and the plain one-line installer does not install it (that still installs 1.0.0-rc.3). Earlier pre-releases stay as they are. 1.0.0-rc.8 was never published.
- **After upgrading from rc.7 or earlier, each browser pairs with the dashboard once more.** Your projects stay connected.
- **Built from this repository.** These programs were built by GitHub Actions in this repository from the commit the `v1.0.0-rc.10` tag points to, and the source at that tag is what they were built from. GitHub recorded a build attestation for each file; check one with `gh attestation verify <file> -R satyamamarpandey/agentontrack`. There is no code signing, so Windows and macOS may warn that the programs are unsigned. `SHA256SUMS` only catches a damaged download.
- **Phone control is switched off.** The phone page says so and connects to nothing. Do not use this release to control a computer from a phone.
- **Provider terms are not fully settled, for any agent.** Anthropic's published page says it does not stop an end user signing in to the unmodified Claude Code binary with their own subscription, and OpenAI's says a local or open-source application may continue to use Codex app-server authentication (not for commercial or hosted services). Neither provider has confirmed that every way a tool like this can start their programs is allowed; the open questions are in `docs/provider-terms.md`. So: **a single run you start yourself, a build followed by a review you start yourself, and the four stages Plan, Build, Review, Verify each started by you, are on. Anything that starts several runs after one click is refused by the program for any agent signed in with a subscription.** It is allowed only for an agent using your own API key in paid API mode, with a time-limited grant you create with the terminal confirmation code. There is no hosted use. AgentOnTrack never reads, stores or sends your sign-in. Claude Code and Codex are names of their owners' products, used only to say what AgentOnTrack works with; there is no endorsement.
- Everything below was tested by the project itself. Nobody independent has evaluated it.

**Install this exact version (rc.10)**

- Linux, macOS: `curl -fsSL https://pandeysatyam.com/agentontrack/install.sh | sh -s -- --version 1.0.0-rc.10`
- Windows (PowerShell): `$env:AOT_VERSION = '1.0.0-rc.10'; irm https://pandeysatyam.com/agentontrack/install.ps1 | iex`

The version must be given. The installer checks the download against `SHA256SUMS` and installs nothing on a mismatch. To go back: `agentontrack self rollback`; to remove: `agentontrack self uninstall`. Then, in a project: `agentontrack setup`, and `agentontrack doctor` to see what is enforced on your machine.

**New in rc.10 (since rc.9)**

- **Start most coding agents on one project, not only Claude Code and Codex.** Over the Agent Client Protocol: Gemini CLI, Antigravity CLI, Copilot CLI, Cursor CLI, OpenCode, Cline CLI, Kiro CLI, Devin CLI, Qwen Code, Kimi Code CLI, Mistral Vibe, Goose, Hermes, Junie CLI, Auggie CLI, and any program of your own that speaks the protocol. **Listed is not tested:** see below.
- **They share the project.** Goal, decisions, evidence and handoffs go to every started agent, and any of them can hand its work to another to review or continue. Approvals are never passed on.
- **Two strengths of protection, named when you connect.** With a hook (OpenCode, Copilot CLI, Hermes), the hook decides before each action. For the rest only the agent's own request for permission comes first: an action it takes without asking is noticed afterwards and ends the run if the policy did not allow it. **That is detection, not prevention.**
- **Install your provider hooks once more** if an earlier version installed them (Cursor, Copilot, Gemini, OpenCode, Devin, Kiro, Cline): `agentontrack install <agent>`. Old ones are not run.
- **Read the maker's conditions.** `docs/provider-terms.md` summarises them as read on 2026-12-25. For example: free, Pro and Ultra Google sign-ins no longer work in Gemini CLI; the Qwen and Kimi subscriptions are for personal or interactive use; Copilot's protocol support is a public preview.
- **Fixed before this release**, found by a review of the new code by separate AI reviewers run by the project: a cloned repository could run code when you pressed Start on OpenCode or Copilot, and several ways an action could go unjudged. The list is in CHANGELOG.md. This was not an independent audit.

**What was tested, and how**

- CI on the tagged commit of this repository: unit tests on Linux, Windows and macOS; browser tests in Chromium, Firefox and WebKit and phone-sized profiles; Firebase-emulator tests; a VS Code extension host run; dependency audit, licence check and secret scan; then a clean install, version check and uninstall on five runners (Linux x64 and arm64, macOS x64 and arm64, Windows x64). The agents in those tests are stand-ins.
- A sweep of every page and dashboard screen at six widths from 320 to 1920 in both themes; every enabled button clicked; every internal link resolved (run once, in Chromium).
- On the rc.10 code, a 20-step walkthrough with real Claude Code and Codex in a real browser on one Windows machine: 19 passed. The one that did not was Codex's answer to a read-only question, because the account had reached its usage limit; so **a Codex answer was not re-checked for rc.10**.
- On rc.9, not repeated for rc.10: real Claude Code on one Windows machine, subscription login: the four stages on Haiku, Sonnet, Opus and Haiku, each reporting the model chosen; a Fable model refused without consent. Fable was never run.
- Each audit finding has a test that fails without its fix. The audit is the project's own.

**Not tested, not claimed**

- **The other agents:** Gemini CLI, Copilot CLI, OpenCode, Qwen Code, Goose and Hermes passed every check on Windows, macOS and Linux with a scripted model in place of the maker's; Mistral Vibe all but reading the shared goal. Cline and Kimi were run only up to their own sign-in, on Windows. Antigravity, Cursor, Kiro, Devin, Junie and Auggie were never run. No agent was run here with its maker's own model.
- **Codex on Windows was run on one computer only** (codex-cli 0.171.0, ChatGPT sign-in, 2026-11-21): edits, a protected file, a write outside the project, a push and cancel behaved as intended. Nobody answered an approval in those runs, so approving a Codex action from start to finish was not exercised. Codex's own Windows sandbox could not start on that computer, so there it is held back by AgentOnTrack's gate alone. A Claude Code and Codex cross-review was not run on this version. Real-agent runs are on one Windows machine only. Linux and macOS have none.
- A physical phone; voice dictation with a real microphone; real provider usage-limit messages; Outlook delivery of the sign-in emails.
- **Not equal to Claude Code or Codex.** Missing: forking a session, reasoning-effort choice, steering or queueing messages mid-run, native audio, compaction control, the providers' own review commands, subagent management, and a turn limit. History lists only sessions AgentOnTrack started.
- Open limits: a program running as you can read or change AgentOnTrack's own files; in the standard profile a script's own network activity is not seen; Codex runs an action if its hook program is missing; no total spend cap across runs; the autonomy grant is a field in your own settings file; `remote.json` keys are unencrypted if a phone was ever linked.
- AgentOnTrack still adds time over the bare agent (about 3 s on a 5-second task, measured once). No time or token saving is claimed.
