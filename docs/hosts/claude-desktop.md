# Connect Capsule to Claude Desktop

Connect Claude Desktop to Capsule's local-first MCP context compression
with exact recovery. Its restricted data tools use local stdio, without
adding hooks, opening a port, or making your repository available as a
filesystem server. This is not a remote connector for claude.ai, an Anthropic
directory listing, or a signed Desktop extension.

## Add the local server

1. Use a reviewed copy of the
   [portable-capable source tree](index.md#installation-and-availability)
   containing both `scripts/print-claude-desktop-config.cjs` and
   `mcp/portable-server.cjs`. This is not a public npm install. Use Node.js
   18 or newer and keep both Node and that copy of Capsule at stable locations.
2. From the Capsule directory run:

   ```sh
   node scripts/print-claude-desktop-config.cjs
   ```

   This prints JSON for the Node executable you just ran and the portable
   entry point in **this copy** of Capsule. It does not read or edit your
   Desktop configuration. Paths containing spaces stay in a single JSON
   string: do not add shell quotes, use a shell wrapper, or replace them with
   a relative path. Sample shapes, not locations to copy verbatim:
   [macOS](../../examples/claude-desktop/macos.json) ·
   [Windows](../../examples/claude-desktop/windows.json).
3. In Claude Desktop, open **Settings → Developer → Edit Config** (the labels
   may vary by release). The usual manual configuration locations are:

   - macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
   - Windows: `%APPDATA%\Claude\claude_desktop_config.json`

   Back up your existing file. Merge **only** the printed `capsule` entry
   under `mcpServers`; keep all other server entries and preferences. If
   `capsule` already names another integration, stop and resolve the conflict
   before changing it. Do not redirect the helper's output over an existing
   file or copy the Codex plugin's `.mcp.json`.
4. Fully quit and reopen Claude Desktop. In its local MCP server/tool list,
   check that Capsule connected. First try the discovered Capsule tool with
   `{"action":"doctor","payload":{}}` and check for `profile: "portable"`.
   No file contents are needed.
   If your organization's policy disables local servers, ask its administrator;
   do not bypass it.

For a reversible check with public sample data, call `capsule` with:

```json
{"action":"pack","payload":{"text":"first line\r\nlast line\n"}}
```

Copy the `capsule_id` from that result into
`{"action":"expand","payload":{"capsule_id":"<returned handle>"}}`. The
returned text should include both original line endings. Keep the original:
handles are local to the running server and expire on eviction or restart.

To remove the integration, remove only the entry you added and fully restart
Claude Desktop. Regenerate the entry if you move Node or Capsule. If it fails
to start, check the JSON syntax and the two absolute paths first, then review
Desktop's MCP connection logs locally. Don't paste private logs into an issue.

## Optional owner-selected reports

The print helper always selects the restricted inline-data entry, not a
filesystem server. Owners who intend a particular UTF-8 file to be visible
to the connected host can instead configure the
[named-source launcher](named-sources.md) with explicit startup arguments
and only the files they select. That is a separate opt-in configuration:
the printer does not create source bindings. The named-source launcher
reports profile `portable-sources`; the default remains `portable`.
Do not replace the portable server with the full-trust local server
(`mcp/server.cjs`) to make missing actions appear.

## Trust and verification

The default portable entry works on data **already supplied by the client**.
It does not read files by path, run shell commands, read local host state or
session history, or install host hooks. Approve Desktop's tool calls deliberately. Local transport
is not a promise that the text you provide to a Claude conversation stays on-device:
Claude Desktop controls what reaches its model and how chat data is retained.
Do not include keys, confidential fixtures, or personal information just to
test a connection. This setup does not need an API key in the server config.

The included tests parse the two platform example configurations, exercise
the actual local stdio executable from another working directory, and
check the response contract. Additional local checks used MCP SDK 1.32.3
and MCP client 2.6.0 (default, auto-negotiated and pinned modern protocol)
against the printed configuration, without providers or accounts. These
are **not** a Claude Desktop GUI test on any platform, Anthropic
certification, a model call, or a token/billing measurement. From the
source checkout, reproduce the dependency-free Desktop checks with
`node --test tests/claude-desktop.test.cjs`.

Primary references: [MCP's Claude Desktop local server setup](https://modelcontextprotocol.io/docs/develop/connect-local-servers),
[Anthropic's local server and extension guide](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop),
and [Anthropic's local versus remote connector distinction](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).
