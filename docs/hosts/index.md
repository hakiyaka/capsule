# Choose a Capsule host

| Host | Where to start | What this connection does |
| --- | --- | --- |
| [Claude Code](claude-code.md) | Local-scope MCP registration in the project you choose | Starts the portable stdio server. |
| [Claude Desktop](claude-desktop.md) | Print a fragment; merge just that server into your local settings | Starts the same server from explicit absolute paths. |
| [Gemini CLI](gemini-cli.md) | Project-scoped MCP configuration | Discovers the same portable tool without turning on blanket trust. |
| [Codex plugin](../../README.md#install) | Existing local plugin setup | Uses the original full local server and its separately documented hooks. |

Use a trusted Capsule checkout that contains `mcp/portable-server.cjs` and
Node.js 18 or newer. The model name, account, and provider billing are host
concerns; Capsule does not select or sign in to any model. An older archive
without the portable entry cannot use these recipes.

## The four data-only actions

The server registers one MCP tool named `capsule`; a host may prefix the tool
name in its own UI. The tool argument object is `{ "action": …, "payload": … }`.
`doctor` verifies the profile; `discover` describes its limits.
`pack` accepts already-supplied text and returns a short preview and a
temporary handle; `expand` returns the exact original text for a live handle.

The maximum input is 256 KiB of UTF-8, with at most 32 entries or 1 MiB of text
retained in one server process. Old entries can be evicted. Handles do not
survive restart or work across servers, and are not durable backups. Keep the
original if exact recovery matters. A preview is not a substitute for full
text when full output was requested. If a model already typed all input to a
pack call, that cost has already been paid; no first-read savings follow from
the length of the preview.

This entry does not execute commands, edit files, browse, attach Codex hooks,
write a usage ledger, or open local history. The client still decides what
tool input/output it sends to its provider. For a report not yet in the
conversation, an owner can opt into [named local snapshots](named-sources.md).
The original `mcp/server.cjs` is a different, full-trust local server:
do not substitute it merely to get these four data-only actions.

Each host guide distinguishes a local CLI/transport check from a live hosted
model conversation. The Desktop recipe uses the documented local
configuration; a wire-level test is not a test of the actual desktop GUI.

To check a source tree before release, run `npm run smoke:portable-package`. It
packs and installs the tarball offline into a temporary consumer, checks all
three guides/examples, and calls the packaged portable server. It neither
publishes a package nor configures a real host.
