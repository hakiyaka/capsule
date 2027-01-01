# Install Capsule for one app or several

Choose this setup when you want an assistant to work with local files, run commands and save results for later. For example, after a long test run you can ask it to find the first failure and reopen the original output.

**What you authorize.** The full server can read and edit files, run commands and make network requests with your account's permissions. Capsule also installs scripts called hooks where the app supports them. Hooks run automatically during a session. If you only need to work with text, use [a smaller setup](index.md).

## Install and update

1. Download the [v1.7.0 source release](https://github.com/hakiyaka/capsule/releases/tag/v1.7.0). If you already use an older version, install this one once to start automatic updates.
2. Install Node.js 18 or newer, GitHub CLI (`gh`) and the command-line tool for each app you choose. Check the [update requirements](#automatic-releases).
3. Open a terminal in the extracted folder. Run **one** of the following commands.

| Your choice | Command |
| --- | --- |
| T3 Code | `npm run hosts:install -- t3` |
| Claude Code | `npm run hosts:install -- claude` |
| Antigravity | `npm run hosts:install -- antigravity` |
| Codex | `npm run hosts:install -- codex` |
| Claude Code and Codex together | `npm run hosts:install -- claude codex` |
| All four | `npm run hosts:install` |

The installer reports each app separately. Open a new session and ask your assistant to run Capsule's `doctor` action. If one setup failed, fix that app's configuration and rerun its command.

Running the installer authorizes Capsule's bundled hooks, including updates, without another Capsule prompt. Each app still controls sign-in, workspace trust and tool permissions. Your organization's policies still apply.

**Already using Capsule in Codex?** If you installed it from another marketplace such as `capsule@personal`, choose which copy to keep. You can install the other apps separately, or disable the old plugin before switching to `capsule@hakiyaka`. Running both copies could run the same hook twice.

To install files from a newer local checkout, use `npm run hosts:update` with the same app names. To check GitHub directly, run `npm run updates:check`.

## Automatic releases

Use GitHub CLI with `gh attestation verify` support (tested with 2.89.0),
Node 18 or newer, the host CLIs and either `tar.exe` on Windows or `unzip`
on macOS and Linux. Make them available on the user's PATH. Only run the
full installer if you trust future signed releases of this project.

One per-user task covers the enrolled hosts. It checks the latest stable
release of [hakiyaka/capsule](https://github.com/hakiyaka/capsule/releases)
every six hours. It uses Windows Task Scheduler, macOS launchd or a Linux
systemd user timer. It can run with all four applications closed while the
user session is available. Sleep, logout and connectivity can delay a check.
Only one update runs at a time. No running app is forcibly restarted.

| Command | Effect |
| --- | --- |
| `npm run updates:status` | Show enrolled hosts, versions, scheduler, last result and any pending recovery. |
| `npm run updates:check` | Check now if enabled, even within the current six-hour interval. |
| `npm run updates:disable` | Stop checks and unregister the task. Installed hosts keep working. |
| `npm run updates:enable` | Register the task again for the saved hosts. |

To install without scheduling updates, set `CAPSULE_AUTO_UPDATE=0` before you run the installer. If you have already set up automatic updates, run `npm run updates:disable` to remove the task. Text-only connections never schedule one.

If the scheduler fails, the installed apps keep working. Fix the scheduling issue and run `npm run updates:enable`.

Capsule stores the launcher, status and recovery copies under
`~/.capsule/updates`, independently of the checkout. It accepts only a newer
`vMAJOR.MINOR.PATCH` release. It checks the ZIP's SHA-256 and verifies its
[GitHub build attestation](https://cli.github.com/manual/gh_attestation_verify)
against the repository, tag, GitHub-hosted runner and `.github/workflows/release.yml`
before unpacking. Missing or invalid evidence stops installation. There is
no fallback to an unsigned archive, branch, commit or prerelease.

Capsule checks the new server before installation and tests each app's server after installation. If a check fails, it tries to put each affected app back on its previous version. If interrupted, it resumes recovery before checking GitHub.

If recovery stalls, run `npm run updates:status`. Resolve the reported conflict and try `npm run updates:check` again.

Maintainers should push a stable version tag matching `package.json` and bump
the Codex plugin version for each release. The tagged GitHub workflow generates
the source ZIP, SHA-256 sidecar and `.sigstore.json` bundle. For a manual
repair select the same tag as the workflow ref and the input. Earlier releases
without attestations cannot be installed automatically.

## What each integration installs

| Host | Registration | How to check |
| --- | --- | --- |
| T3 Code | A command server named `capsule` in `$T3CODE_HOME/userdata/settings.json` (default `~/.t3/userdata/settings.json`). A versioned copy lives under `capsule-local` in the same T3 home. | Check Settings → Tools in the target environment. |
| Claude Code | A user plugin named `capsule@hakiyaka-capsule` from a local marketplace in `$CLAUDE_CONFIG_DIR` (default `~/.claude`). | Run `claude plugin list --json` and check `/hooks`. |
| Antigravity | A native plugin in `~/.gemini/config/plugins/capsule`. The installer validates it with `agy` and checks the registered components. | Run `agy plugin list --json` and check `/hooks`. |
| Codex | The [local Codex plugin](codex.md). The installer compares installed files with the checkout and records the matching hook hashes via Codex. | Check `/hooks` and the reported count of updated records. |

[T3 Code](https://t3.codes/docs/tools) adds MCP servers to those supplied by
its agents. The agent runs the hooks. Install the appropriate provider plugin
on the same machine to get its lifecycle events. If the provider already
exposes Capsule, you can omit the T3 server to avoid duplicate tools.

[Claude Code](https://code.claude.com/docs/en/hooks) receives SessionStart,
UserPromptSubmit, PreToolUse, PostToolUse, PreCompact and Stop handlers.
[Antigravity](https://antigravity.google/docs/hooks/) receives SessionStart,
PreInvocation, PreToolUse, PostToolUse and Stop. The first invocation with
user input supplies the prompt. There is no Antigravity PreCompact handler.
Output replacement depends on the host and tool response shape. Older
versions may preserve the original result.

## Verify in an isolated profile

Run `npm run test:hosts` with all four CLIs installed. It uses temporary
profiles to check installation, repeat installation, rollback after a forced
failure and an automatic upgrade using a local release fixture. It never
registers a real background task. It launches the four configured MCP commands,
calls `doctor`, and runs the hook handlers with test payloads. It does not
send prompts to a model. The T3 check exercises the saved command directly.
It does not verify a signed-in agent session or remote environments.
