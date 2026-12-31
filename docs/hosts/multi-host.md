# Install Capsule for multiple local hosts

Use a reviewed checkout with Node.js 18 or newer. These commands install the
**full local server**. It can run commands, read and edit files, make network
requests and store local state. Hooks run with your user permissions. For a
text-only Claude connection, use the [portable setup](claude-code.md).

Version 1.2.0 is the first public release with the updater. If you use an
earlier release, install this version once to enroll the selected hosts.

## Install and update

Make the relevant CLIs available on your PATH. Run from the repository root.
With no host names, the installer targets all four profiles.

```sh
npm run hosts:install
npm run hosts:update
```

To install or update a subset, pass the host names after `--`.

```sh
npm run hosts:install -- claude antigravity
npm run hosts:install -- t3
npm run hosts:update -- codex claude
```

Both commands install the current local files and enroll successfully installed
hosts in automatic updates. Only use `hosts:update` with a current checkout.
Use `updates:check` to fetch a GitHub release instead. Each installer prints
a result per host and exits with an error if a target fails. Rerun a failed
host independently. Start a new session to pick up installed changes.

Capsule adds no interactive confirmation. Running these commands authorizes
the packaged Capsule hooks, including updated code. Plugin installation,
workspace trust, administrator policies, account sign-in and permission to use
tools remain under the host's control. The installer leaves disabled entries
and unrelated servers alone. An external marketplace update can have a
different review process.

If Codex already loads Capsule from a different marketplace such as
`capsule@personal`, the installer stops that target to prevent two sets of
hooks running at once. Keep the existing plugin and select the other hosts,
or disable the previous plugin before switching to `capsule@hakiyaka`.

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

For a manual-only installation set `CAPSULE_AUTO_UPDATE=0` before invoking
the installer. It skips enrollment. For a previously registered account,
run `updates:disable` to remove the existing task. No timer is registered by
portable MCP connections. A scheduling error leaves the installed integrations
in place. Fix the scheduler and run `updates:enable`.

Capsule stores the launcher, status and recovery copies under
`~/.capsule/updates`, independently of the checkout. It accepts only a newer
`vMAJOR.MINOR.PATCH` release. It checks the ZIP's SHA-256 and verifies its
[GitHub build attestation](https://cli.github.com/manual/gh_attestation_verify)
against the repository, tag, GitHub-hosted runner and `.github/workflows/release.yml`
before unpacking. Missing or invalid evidence stops installation. There is
no fallback to an unsigned archive, branch, commit or prerelease.

The updater calls `doctor` on the candidate and each activated server. On
failure it reapplies the previously saved versions in reverse order. If
interrupted, it retries unfinished recovery before contacting GitHub.
Configuration conflicts can prevent recovery. Check `updates:status`,
resolve the reported conflict and run `updates:check` again.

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
