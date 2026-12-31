# Choose a Capsule host

Capsule is a local-first MCP context-compression server with exact text
recovery. It offers distinct local entry points for different access needs.
Choose the profile first, then connect your MCP host. Claude Code, Claude
Desktop and Gemini CLI use the restricted portable recipe; Codex has a
separate optional full local plugin integration. A connection alone does not
enable another profile's tools or reduce a model's usage.

For ordinary terminal users, the [standalone CLI](hookless-cli.md) needs no MCP connection or hooks. It is separate from these profiles; only completed Linux file views may offer retained previews.

## Optional additions in this working tree

These opt-ins are **not part of the published v1.1.0 tag**. Existing launchers
and host approvals remain the default. Choose only the parts you need:

- The full local MCP server can return a [short search passage](search-passages.md)
  or, on a separately enabled server, [avoid a repeat compression](adaptive-output.md)
  after the caller has actually reopened enough of the same output.
- [Project search](project-search.md) searches only named, owner-selected
  project files. It is a separate Claude Code/Gemini CLI registration; it does
  not crawl a repository or grant the model a terminal.
- A host controlling its own recipient connection can [route evidence to a
  child](recipient-routing.md). This library is not a universal host hook.
- [Linux checkpoints](checkpoints.md) let an owner save a short note and expose
  it read-only to a future session. There is no implicit chat capture, model
  turn, or automatic resume in a third-party application.
- On Linux, the [standalone CLI's receipt search](hookless-cli.md#find-a-line-in-an-existing-receipt) can find a literal in a completed, retained capture without running the source command again.
- The full local profile offers [exact UTF-8 or automatic byte-page recovery](exact-recovery.md) and [signed local exposure reporting](signed-metrics.md). The existing exact Base64 mode and scope boundaries remain available. Local token estimates are not measured provider bills.
- [Immutable observations](observations.md) keep a separate, owner-managed Linux receipt or an explicitly enabled, short-lived metadata receipt in the trusted full stdio profile. A content ID alone identifies archived text, not a historical invocation.
- [Exact version delta](exact-delta-client.md) is an optional same-process custom-host adapter with verified receiver acknowledgement. It is not a default MCP tool or host integration. Corrected log/test evidence and the explicit `log-evidence` option are described in [client integrations](../client-integration.md#log-identity-and-optional-experimental-log-evidence).

## Installation and availability

These recipes apply to the **v1.1.0 source tree** (use the [tagged archive](https://github.com/hakiyaka/capsule/releases/tag/v1.1.0) once available, otherwise a reviewed checkout). Use a
reviewed local copy of that tree and Node.js 18 or newer (your host may need a
newer runtime). Do not use an older archive unless it contains the stated
entry point. The historical v1.0.7 source archive predates the portable and
named-source launchers and standalone CLI. This source package is private; no public npm
installation is documented. The public npm package named `capsule` is not
this project. [The project repository](https://github.com/hakiyaka/capsule)
and its checksummed source releases are the distribution sources.

| Host | Where to start | What the ordinary recipe starts |
| --- | --- | --- |
| [Claude Code](claude-code.md) | Local-scope MCP registration in the project you choose | Restricted portable stdio server |
| [Claude Desktop](claude-desktop.md) | Print a fragment; merge just that server into your local settings | Restricted portable server; manual setup |
| [Gemini CLI](gemini-cli.md) | Project-scoped MCP configuration | Restricted portable server; no blanket trust |
| [Codex](codex.md) | Optional local plugin setup | Full local MCP server with separately documented hooks |

The model, account, provider billing, tool approvals and the host's own
requirements are separate from Capsule. Local stdio is not a cloud
connector or a remote network service. None of these recipes installs
another host or authenticates an account.

## Three distinct local profiles

| Entry point | What it can access |
| --- | --- |
| `mcp/portable-server.cjs` (default recipe for Claude Code, Claude Desktop and Gemini CLI) | Inline text passed by the caller only; no path-based file reads, commands, network, persistent state or Codex history access. |
| `mcp/portable-source-server.cjs` ([explicitly selected named sources](named-sources.md)) | Bounded text snapshots of files selected by the owner at launch, in addition to inline text; no path argument in tool calls. |
| `mcp/server.cjs` (original Codex integration) | Full local tool surface, with filesystem and command access under the process permissions. It is a different trust boundary, not a portable fallback. |

The first two expose a tool named `capsule`; a host may show a prefixed
name. The normal examples select only the first profile. For named snapshots,
the owner must deliberately choose the second launcher and specific files.
Do not enable the original full server just to work around a missing feature.
If you already have a server registered as `capsule`, review it before
changing that entry instead of silently replacing another integration.

## The four data-only actions

The tool argument object is `{ "action": …, "payload": … }`.
`doctor` with an empty payload verifies the profile (the default should
report `portable`); `discover` with an empty payload describes its limits.
`pack` accepts already-supplied text and returns a short preview and a
temporary handle; `expand` returns the exact original text for a live handle.

The maximum input is 256 KiB of UTF-8, with at most 32 entries and 1 MiB of text
retained in one server process. Old entries can be evicted. Handles do not
survive restart or work across servers, and are not durable backups. Keep the
original if exact recovery matters. A preview is not a substitute for full
text when full output was requested. If a model already typed all the input
to a pack call, that cost has already been paid; no first-read savings follow
from the length of the preview.

The calling host decides what tool input/output it sends to its provider.
For a report not yet in the conversation, an owner can opt into
[named local snapshots](named-sources.md). The more specialized
[custom-client helpers](../client-integration.md), including the full-server
file-pair contract, are not automatically wired into these hosts.

## Verified scope and reproduction

- Claude Code 2.1.358 on Linux: isolated local configuration,
  connection and tool discovery; no hosted model prompt.
- Gemini CLI 0.74.1 on Linux: isolated local connection check; a separate
  fixture exercised the pinned CLI package's tool invocation code without a
  model or an interactive approval dialog.
- Claude Desktop: manual configuration from primary documentation,
  print-only helper, Windows/macOS JSON shapes and local stdio calls from
  independent MCP SDK clients. The actual desktop GUI was not run.
- Existing Codex local entry: retained separately. These checks do not
  establish token, quota or billing changes in any of the hosts.

See each host guide for the exact boundary. From the source tree run
`npm run smoke:portable-package` to pack and install a local test tarball
offline, check the guides/examples, and exercise the packaged server.
This neither publishes a package nor configures a real host.
