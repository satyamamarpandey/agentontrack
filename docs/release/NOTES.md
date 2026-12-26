AgentOnTrack 1.0.0-rc.11, a release candidate and **desktop preview**: a free, local-first control layer for AI coding agents. No AgentOnTrack account is required for local use. AgentOnTrack does not upload local project records by default. When you use an agent, information is processed by that agent's AI provider. All testing so far is by the project itself, and nobody independent has evaluated it.

**Read this first**

- **If you run rc.7 or earlier, upgrade.** It has security problems found by a self-run audit on 2026-11-19, fixed in rc.9 and later: `docs/security/AUDIT-2026-11-19.md`.
- This is a **pre-release**. It is not the stable release, and the plain one-line installer does not install it (that still installs 1.0.0-rc.3). Earlier pre-releases stay as they are. 1.0.0-rc.8 was never published.
- **After upgrading from rc.7 or earlier, each browser pairs with the dashboard once more.** Your projects stay connected.
- **Built from this repository.** These programs were built by GitHub Actions in this repository from the commit the `v1.0.0-rc.11` tag points to, and the source at that tag is what they were built from. GitHub recorded a build attestation for each file; check one with `gh attestation verify <file> -R satyamamarpandey/agentontrack`. There is no code signing, so Windows and macOS may warn that the programs are unsigned. `SHA256SUMS` only catches a damaged download.
- **Phone control is experimental, and it is not switched off.** The downloads hold no account settings, and the dashboard at the local address has no account features. The website has them: with an invited account, a computer running `agentontrack dashboard --allow-public-site` can be linked from the website's dashboard, and each phone is then approved at the computer. This has been tested against local emulators only, **not with a physical phone and not end to end with these downloads**, so whether pairing works for you is not known. Do not rely on a phone to stop an agent. The rc.9 and rc.10 notes said phone control was switched off; that was wrong. The new phone screens (folders, limits, queue, notifications) are part of the website, which is updated after this release is published.
- **Isolated folders are a gate, not a sandbox.** The gate blocks the ordinary ways out of a folder. A determined agent or a script gets round it, and what a script or `npm test` does once running is not seen. Agents that only ask before acting can read without asking. Codex ignores the hook until you trust it with `/hooks` at the computer.
- **Auto-start can use your allowance while you are away.** It is off by default. When you turn it on, a task you queued starts once, with nobody there, when the usage limit resets, on your subscription login or key. No provider has confirmed this is allowed on a subscription; the risk is yours.
- **Provider terms are not fully settled, for any agent.** Anthropic's published page says it does not stop an end user signing in to the unmodified Claude Code binary with their own subscription, and OpenAI's says a local or open-source application may continue to use Codex app-server authentication (not for commercial or hosted services). Neither provider has confirmed that every way a tool like this can start their programs is allowed; the open questions are in `docs/provider-terms.md`. So: **a single run you start yourself, a build followed by a review you start yourself, and the four stages Plan, Build, Review, Verify each started by you, are on. Anything that starts several runs after one click is refused by the program for any agent signed in with a subscription.** Auto-start (above) is the one way a run starts with nobody there. Several runs after one click are allowed only for an agent using your own API key in paid API mode, with a time-limited grant you create with the terminal confirmation code. There is no hosted use. AgentOnTrack never reads, stores or sends your sign-in. Claude Code and Codex are names of their owners' products, used only to say what AgentOnTrack works with; there is no endorsement.
- Everything below was tested by the project itself. Nobody independent has evaluated it.

**Install this exact version (rc.11)**

- Linux, macOS: `curl -fsSL https://pandeysatyam.com/agentontrack/install.sh | sh -s -- --version 1.0.0-rc.11`
- Windows (PowerShell): `$env:AOT_VERSION = '1.0.0-rc.11'; irm https://pandeysatyam.com/agentontrack/install.ps1 | iex`

The version must be given. The installer checks the download against `SHA256SUMS` and installs nothing on a mismatch. To go back: `agentontrack self rollback`; to remove: `agentontrack self uninstall`. Then, in a project: `agentontrack setup`, and `agentontrack doctor` to see what is enforced on your machine. If you are upgrading from rc.10, close its dashboard first: `self uninstall` cannot see one that rc.10 started.

**New in rc.11 (since rc.10)**

- **Dictated prompts are tidied and shown before they are sent.** Claude Code or Codex does it for its own prompts, with no way to act, which uses your allowance; otherwise a simple tidy on your computer. Nothing reaches a coding agent until you press a second time.
- **Usage limits.** After a run hits a limit you can queue a task, have it start once at the reset (Auto-start, off by default), and get a notification on a paired phone. The notification names the agent, not the project or the prompt.
- **Folders from the phone.** At the computer, give phones a folder or a whole drive (`agentontrack access add`). A phone can then see folder names and, if allowed to control, create folders, open them as isolated projects and run several agents. `agentontrack remote setup` turns on phone starts, start-at-login and keep-awake in one step; `remote off` turns them off. The computer must be on, logged in and awake. Details: the maintainers' record "REMOTE_FOLDERS.md" (not published).
- **`agentontrack project remove <name|id>`** takes a project off the list. Your files stay.
- **Fixed before this release**, found by a review of the new code by separate AI reviewers run by the project, including a path check that missed backslash paths off Windows. The list is in CHANGELOG.md. This was not an independent audit.

**What was tested, and how**

- CI on the tagged commit of this repository: unit tests on Linux, Windows and macOS; browser tests in Chromium, Firefox and WebKit and phone-sized profiles; Firebase-emulator tests; a VS Code extension host run; dependency audit, licence check and secret scan; then a clean install, version check and uninstall on five runners (Linux x64 and arm64, macOS x64 and arm64, Windows x64). The agents in those tests are stand-ins.
- Real agents and isolated folders, 2026-12-25, one Windows machine: real Claude Code (Haiku) and real Codex each read and wrote inside an isolated folder, ran `git status` and were refused a read of a sibling folder. Run again on the code being released: 6 of 6 checks passed, once each.
- Voice refine with real Claude Code and real Codex, reading Codex's real usage-limit response, and one notification delivered to Edge through Windows' push service: each tried once, on one Windows computer.
- A desktop walkthrough in Edge of the voice and limit screens with a stand-in agent and stand-in speech, and phone screens in a phone-sized browser against the Firebase emulators.
- On earlier versions, not repeated for rc.11: a 20-step walkthrough with real Claude Code and Codex on rc.10 (19 passed; Codex had reached its usage limit on the other), and a sweep of every page and dashboard screen.

**Not tested, not claimed**

- A physical phone; a real microphone; a real usage limit being hit; auto-start against a real provider; Google's and Apple's push services.
- A real reboot or login start; start-at-login on Linux, which may not start; keep-awake on real machines; the Codex remote-control switch.
- Real agents on Linux or macOS.
- Firefox and WebKit for the new screens outside what CI runs on the tagged commit.
- **The other agents** have not been run with their maker's own model. Gemini CLI, Copilot CLI, OpenCode, Qwen Code, Goose and Hermes passed every check on rc.10 code with a scripted model; Mistral Vibe all but reading the shared goal. Cline and Kimi were run only up to their own sign-in, on Windows. Antigravity, Cursor, Kiro, Devin, Junie and Auggie were never run.
- **Codex on Windows has been run on one computer only.** Approving a Codex action from start to finish was not exercised, and Codex's own Windows sandbox could not start there.
- **Not equal to Claude Code or Codex.** Missing: forking a session, reasoning-effort choice, steering or queueing messages mid-run, native audio, compaction control, the providers' own review commands, subagent management, and a turn limit. History lists only sessions AgentOnTrack started.
- Open limits: a program running as you can read or change AgentOnTrack's own files; in the standard profile a script's own network activity is not seen; Codex runs an action if its hook program is missing; no total spend cap across runs; the autonomy grant is a field in your own settings file; `remote.json` keys are unencrypted if a phone was ever linked.
- AgentOnTrack adds time over the bare agent (about 3 s on a 5-second task, measured once on an earlier version). No time or token saving is claimed.

