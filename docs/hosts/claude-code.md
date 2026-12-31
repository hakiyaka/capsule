# Use Capsule from Claude Code

Use Capsule's local-first MCP context compression and exact recovery in
Claude Code by registering the restricted portable stdio profile. This
profile works with text you explicitly supply. It is not a Claude Code plugin
or a server for the claude.ai web app. It does not install skills, add
lifecycle hooks, or intercept Claude's responses or other tools.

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

[Example server entry](../../examples/claude-code/mcp.example.json) shows
the JSON shape. It is a template, not a file to copy unchanged. For a
deliberately shared configuration, merge just the `capsule` entry into
`mcpServers` in the target project's `.mcp.json`; preserve other entries
and replace the example path with a reviewed path that works for each
developer. Prefer the local command for machine-specific paths. Do not
commit local account paths or credentials. Leave Capsule's own root
`.mcp.json` in place: the file configures the separate Codex plugin
integration, not this host recipe.

Do not auto-approve all tools or disable trust prompts to get connected.
Claude Code normally asks before using a new project-scoped entry in an
interactive session; noninteractive runs and managed policies can behave
differently. Local/project/user scope controls **where a server loads**,
not what its process is permitted to do. In regular use Claude Code and its
provider may receive tool inputs/results. The portable server does not need
a provider account to start; Claude Code's own sign-in and usage terms are
separate. Results and behavior of the host-specific Codex integration,
including its hooks and model profiles, do not establish savings in Claude
Code.

## Optional owner-selected reports

The ordinary entry does not open file paths, execute commands or read local
host state or session history. For a specific UTF-8 report, the owner can deliberately use the
[separate named-source launcher](named-sources.md) with startup bindings for
only the intended files. This allows the connected host to request their
contents by label; it is not a grant to read any other file. It is not an
automatic extension of the default recipe. Do not substitute the full-trust
local server (`mcp/server.cjs`) to add that feature. The profile for the
named-source launcher is `portable-sources`; the default remains `portable`.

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
