AgentOnTrack 1.0.0-rc.12, a release candidate and **desktop preview**: a free, local-first control layer for AI coding agents. No AgentOnTrack account is required for local use. AgentOnTrack does not upload local project records by default. When you use an agent, information is processed by that agent's AI provider. All testing so far is by the project itself, and nobody independent has evaluated it.

**Read this first**

- **The Windows installer in rc.11 and earlier failed in a normal PowerShell window** with `no build for .` and installed nothing. It is fixed. The installer comes from the website, so the fix applies once the website is updated with this release.
- **If you run rc.7 or earlier, upgrade.** It has security problems found by a self-run audit on 2026-11-19, fixed in rc.9 and later: `docs/security/AUDIT-2026-11-19.md`.
- This is a **pre-release**. It is not the stable release, and the plain one-line installer does not install it (that still installs 1.0.0-rc.3). Earlier pre-releases stay as they are. 1.0.0-rc.8 was never published.
- **After upgrading from rc.7 or earlier, each browser pairs with the dashboard once more.** Your projects stay connected.
- **Built from this repository.** These programs were built by GitHub Actions in this repository from the commit the `v1.0.0-rc.12` tag points to, and the source at that tag is what they were built from. GitHub recorded a build attestation for each file; check one with `gh attestation verify <file> -R satyamamarpandey/agentontrack`. There is no code signing, so Windows and macOS may warn that the programs are unsigned. `SHA256SUMS` only catches a damaged download.
- **Phone control is experimental, and it is not switched off.** The downloads hold no account settings, and the dashboard at the local address has no account features. The website has them: with an invited account, a computer running `agentontrack dashboard --allow-public-site` can be linked from the website's dashboard, and each phone is then approved at the computer. This has been tested against local emulators only, **not with a physical phone and not end to end with these downloads**, so whether pairing works for you is not known. Do not rely on a phone to stop an agent. The rc.9 and rc.10 notes said phone control was switched off; that was wrong. The phone screens are part of the website, which is updated after this release is published.
- **Isolated folders are a gate, not a sandbox.** The gate blocks the ordinary ways out of a folder. A determined agent or a script gets round it, and what a script or `npm test` does once running is not seen. Agents that only ask before acting can read without asking. Codex ignores the hook until you trust it with `/hooks` at the computer.
- **Auto-start can use your allowance while you are away.** It is off by default. When you turn it on, a task you queued starts once, with nobody there, when the usage limit resets, on your subscription login or key. No provider has confirmed this is allowed on a subscription; the risk is yours.
- **Provider terms are not fully settled, for any agent.** Anthropic's published page says it does not stop an end user signing in to the unmodified Claude Code binary with their own subscription, and OpenAI's says a local or open-source application may continue to use Codex app-server authentication (not for commercial or hosted services). Neither provider has confirmed that every way a tool like this can start their programs is allowed; the open questions are in `docs/provider-terms.md`. So: **a single run you start yourself, a build followed by a review you start yourself, and the four stages Plan, Build, Review, Verify each started by you, are on. Anything that starts several runs after one click is refused by the program for any agent signed in with a subscription.** Auto-start (above) is the one way a run starts with nobody there. Several runs after one click are allowed only for an agent using your own API key in paid API mode, with a time-limited grant you create with the terminal confirmation code. There is no hosted use. AgentOnTrack never reads, stores or sends your sign-in. Claude Code and Codex are names of their owners' products, used only to say what AgentOnTrack works with; there is no endorsement.
- Everything below was tested by the project itself. Nobody independent has evaluated it.

**Install this exact version (rc.12)**

- Linux, macOS: `curl -fsSL https://pandeysatyam.com/agentontrack/install.sh | sh -s -- --version 1.0.0-rc.12`
- Windows (PowerShell): `$env:AOT_VERSION = '1.0.0-rc.12'; irm https://pandeysatyam.com/agentontrack/install.ps1 | iex`

Then type `agentontrack start`. The version must be given. The installer checks the download against `SHA256SUMS` and installs nothing on a mismatch. To go back: `agentontrack self rollback`; to remove: `agentontrack self uninstall`. `agentontrack doctor` shows what is enforced on your machine. If you are upgrading, close the running dashboard first.

**New in rc.12 (since rc.11)**

- **One command to start: `agentontrack start`.** The first time it asks for your projects folder and shows what it will change (phones may see that folder, phones you allow to control may start agents, start at login, keep awake) before you say yes. Then it runs the dashboard and opens the website with a one-time pairing code.
- **Simpler phone set-up.** A full link and a QR code, one terminal code to link, the password not shown, and the question "What may this phone do?" with "Look only" already chosen. Allowing control still needs a person at the computer and a terminal code.
- **A simpler install page**, and an invitation that is kept while you confirm your email in the same browser.
- A drive or your home folder is no longer added as a project on start, and short answers are no longer cut off.
- **Windows: a program left in a project folder could be run in place of Git or another tool.** An agent can write to that folder, so this ran it outside the gate. It affects rc.11 and earlier; upgrade. AgentOnTrack now stops Windows looking in the current folder first. Your own check commands find programs as before.
- Found and fixed before release: on Windows, `agentontrack start` could run a `rundll32` program placed in the folder you started it from; on macOS and Linux, other users of the computer could see the pairing code in the list of running programs.

**What was tested, and how**

- CI on the tagged commit of this repository: unit tests on Linux, Windows and macOS; browser tests in Chromium, Firefox and WebKit and phone-sized profiles; Firebase-emulator tests; a VS Code extension host run; dependency audit, licence check and secret scan; then a clean install, version check and uninstall on five runners (Linux x64 and arm64, macOS x64 and arm64, Windows x64). The agents in those tests are stand-ins.
- The fixed installer, on one Windows computer, in an interactive Windows PowerShell 5.1 window.
- `agentontrack start`, on one Windows computer, in a throwaway user profile with no real agent or account.
- On rc.11, not repeated for rc.12: runs with real Claude Code and Codex, voice refine, a real usage-limit response and one push notification.

**Not tested, not claimed**

- A physical phone; scanning the QR code; linking against the live account service; a real microphone; a real usage limit being hit; auto-start against a real provider; Google's and Apple's push services.
- `agentontrack start` and the installer on macOS and Linux, and the installer on 32-bit or Arm Windows.
- A real reboot or login start; start-at-login on Linux, which may not start; keep-awake on real machines; the Codex remote-control switch.
- Real agents on Linux or macOS.
- **The other agents** have not been run with their maker's own model. Gemini CLI, Copilot CLI, OpenCode, Qwen Code, Goose and Hermes passed every check on rc.10 code with a scripted model; Mistral Vibe all but reading the shared goal. Cline and Kimi were run only up to their own sign-in, on Windows. Antigravity, Cursor, Kiro, Devin, Junie and Auggie were never run.
- **Codex on Windows has been run on one computer only.** Approving a Codex action from start to finish was not exercised, and Codex's own Windows sandbox could not start there.
- **Not equal to Claude Code or Codex.** Missing: forking a session, reasoning-effort choice, steering or queueing messages mid-run, native audio, compaction control, the providers' own review commands, subagent management, and a turn limit. History lists only sessions AgentOnTrack started.
- Open limits: a program running as you can read or change AgentOnTrack's own files; in the standard profile a script's own network activity is not seen; Codex runs an action if its hook program is missing; no total spend cap across runs; the autonomy grant is a field in your own settings file; `remote.json` keys are unencrypted if a phone was ever linked.
- AgentOnTrack adds time over the bare agent (about 3 s on a 5-second task, measured once on an earlier version). No time or token saving is claimed.

