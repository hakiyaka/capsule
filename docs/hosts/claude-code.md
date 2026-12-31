# Use Capsule from Claude Code

Start here to shorten text you give Claude Code and ask for the original later. This setup stays in one project. It gives Capsule no access to files or shell commands and installs no automatic scripts.

To work with local files and commands across projects, review the [full plugin and its permissions](multi-host.md) before running `npm run hosts:install -- claude`. Choose one setup to avoid duplicate tools.

## Add it to one project

Use a reviewed copy of the [portable-capable source tree](index.md#installation-and-availability)
containing `mcp/portable-server.cjs`. Keep it at a stable path. Find its
absolute path, then open a terminal **in the target project** (prefer its
repository root). Earlier source archives without this entry cannot use the
recipe; this is not a public npm install.
If `node` is not on Claude Code's PATH, substitute the absolute path of the
Node executable. Capsule needs Node.js 18 or newer; Claude Code has its own requirements.

```sh
claude mcp add --transport stdio --scope local capsule -- node --no-warnings "/absolute/path/to/capsule/mcp/portable-server.cjs"
claude mcp get capsule
```

On Windows, quote the path in the same command, for example
`"C:/Tools/Capsule/mcp/portable-server.cjs"`. Pass each argument separately;
do not put the entire launch command inside one string. You do not need a
shell wrapper, API key, global npm install, or a server open to the network.
This registers a subprocess; it is not a sandbox for arbitrary software.
Install only code you trust.

`local` makes the registration personal to you **in this project**. If the
name already exists, inspect it with `claude mcp get capsule` first; do not
overwrite another server. `claude mcp list` checks server status. In the
interactive app, open `/mcp` to inspect or reconnect the server. Its MCP
tool is `capsule`, conventionally shown as `mcp__capsule__capsule`.
Try `{"action":"doctor","payload":{}}` after connecting; the profile should be
`portable`. See [the data-only actions](index.md#the-four-data-only-actions)
for a reversible text round trip. A connection is not proof of model behavior
or savings.

To remove only this registration, run this **in the same project**:

```sh
claude mcp remove --scope local capsule
```

## Shared configuration is optional

For a shared project, start from the [example](../../examples/claude-code/mcp.example.json). Copy only the `capsule` entry into `mcpServers` in your project's `.mcp.json`. Keep existing entries. Use a path that works for the team. Keep account paths and credentials out of Git.

The local command above is a better fit for paths unique to your computer. Leave the `.mcp.json` in Capsule's own folder alone. It belongs to the Codex plugin.

Claude Code may ask you to approve a project connection. Review that request. The scope controls where the server loads. The program still runs under your account, and the app may share requests and results with its provider.

## Optional owner-selected reports

To work with a report on disk, use the [selected-file reader](named-sources.md). You choose the files at startup. Check that `doctor` reports `portable-sources`. For the ordinary text-only setup, expect `portable`.

**Troubleshooting:** If the server is missing or disconnected, check the
scope and project root, that the configured Node and server files exist, and that launch uses
the portable entry, not a relative path resolved in your project. If it is
pending approval or blocked by policy, review the configuration in the host;
do not bypass your organization's restrictions.

**Verification scope:** On Linux x64, Claude Code 2.1.358 registered and
health-checked this stdio configuration without a model prompt. Its client
discovered Capsule and listed the tool using MCP 2026-07-28. A separate
offline protocol test exercises `doctor` and an exact inline `pack`/`expand`
round trip. Neither check measures model behavior or savings. Native Claude
Code on Windows/macOS was not used for those host checks.

References: Anthropic's [MCP setup, scopes and status](https://code.claude.com/docs/en/mcp),
[permissions](https://code.claude.com/docs/en/permissions) and
[hook lifecycle](https://code.claude.com/docs/en/hooks).

For a ranked search across several files you explicitly choose, see the
[optional project search profile](project-search.md). It is a separate
source-checkout entry; the default server and its permissions do not change.
