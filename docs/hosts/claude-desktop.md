# Connect Capsule to Claude Desktop

Use a **local stdio MCP server**. This setup connects Claude Desktop to Capsule's
portable data tools without installing Codex, adding hooks, opening a port, or
making your repository available as a filesystem server. It is not a remote
connector for claude.ai, an Anthropic directory listing, or a signed Desktop
extension.

## Add the local server

1. Use a trusted Capsule checkout or an installed package containing both
   `scripts/print-claude-desktop-config.cjs` and `mcp/portable-server.cjs`.
   Use a supported version of Node.js (see `package.json`). Keep both Node
   and that copy of Capsule at stable locations.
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
   check that Capsule connected. As a first call, ask for the Capsule
   `doctor` action with an empty payload. No file contents are needed.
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

## Trust and verification

The portable entry works on data **already supplied by the client**. It does
not read files by path, run shell commands, reuse Codex sessions, or install
host hooks. Approve Desktop's tool calls deliberately. Local transport is not
a promise that the text you provide to a Claude conversation stays on-device:
Claude Desktop controls what reaches its model and how chat data is retained.
Do not include keys, confidential fixtures, or personal information just to
test a connection. This setup does not need an API key in the server config.

The included tests parse the two example configurations, exercise the real
local stdio executable from a different working directory, and check the
portable response contract. They are **not** a Claude Desktop GUI test,
Anthropic certification, a model call, or a token/billing measurement.

Primary references: [MCP's Claude Desktop local server setup](https://modelcontextprotocol.io/docs/develop/connect-local-servers),
[Anthropic's local server and extension guide](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop),
and [Anthropic's local versus remote connector distinction](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).
