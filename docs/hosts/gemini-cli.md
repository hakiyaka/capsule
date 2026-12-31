# Use Capsule with Gemini CLI

Capsule's local-first MCP context compression with exact recovery is available
to Gemini CLI through the **restricted, data-only tool** over local stdio.
It does not install a Gemini extension or enable hooks. It does not connect
Capsule to Gemini on the web, the Gemini API, AI Studio or Antigravity. Google describes Antigravity as the successor to Gemini CLI; do
not assume their configuration files or tool names are interchangeable.

## Connect one project

1. Use a reviewed copy of the
   [portable-capable source tree](index.md#installation-and-availability)
   containing `mcp/portable-server.cjs` and a Node.js executable you trust.
   This is not a public npm install. Run `node -p "process.execPath"` for the
   executable's absolute path. Resolve the server's absolute path separately.
   Gemini CLI's own Node requirement may be newer than Capsule's.
2. From the **project you intend to use**, open or create
   `.gemini/settings.json`. Merge **only** the `mcpServers.capsule` entry from
   the [settings example](../../examples/gemini-cli/settings.json). Replace
   both placeholder paths; do not overwrite other settings or a different
   existing server named `capsule`. Use separate JSON strings for the program
   and its arguments, even when paths contain spaces. On Windows, put
   `node.exe` in `command` and double any backslashes in JSON paths.
3. Start Gemini CLI in that project and review its folder-trust prompt if
   shown. Trust only the project you have reviewed, not its parent. Run
   `gemini mcp list` there to check the connection. In an interactive Gemini CLI
   session, use `/mcp list` to inspect discovered tools. The MCP server and
   wire tool are both named `capsule`. Version 0.74.1 registered it as
   `mcp_capsule_capsule`; use the name your installed host displays.
4. To check the portable profile, invoke the discovered tool with
   `{"action":"doctor","payload":{}}`. Inspect the result before proceeding;
   its profile should be `portable`. Approve only actions you intended.
   `pack` accepts text supplied by the client; `expand` recovers that text
   only while the generating server process and its bounded cache still hold
   it. Neither action reads a file or runs a shell. Treat data you send to a
   model as subject to that model provider's policies.

If no entry named `capsule` already exists, the CLI can register the same
source paths instead of hand-editing the project file. Replace the two
illustrative paths with yours. Do **not** add `--trust`. A repeated
`mcp add` may update an existing entry under that name:

```sh
gemini mcp add --scope project --transport stdio capsule "/absolute/path/to/node" "/absolute/path/to/capsule/mcp/portable-server.cjs" --include-tools capsule
```

For a **user-wide** installation the corresponding file is
`~/.gemini/settings.json`. Project scope is the narrower default here.
To disconnect, remove only the entry you added and restart/reload the host.
Capsule does not edit either settings file. Nothing auto-installs when you
clone the repository.

**Trust is not a tool filter.** Keep `trust: false` to avoid requesting
server-level automatic approval. Gemini also applies its existing permissions,
organization policies and workspace trust. Do not disable those policies to
make a disconnected server appear connected. Gemini's `includeTools` and
`excludeTools` match MCP **tool names**, not Capsule's inner action values;
exclusion takes precedence. The example includes only `capsule`. The portable
server itself limits its actions. Do not substitute the full-trust
`mcp/server.cjs` entry to work around a missing feature.

## Optional owner-selected reports

The standard example only accepts inline text and never opens a path supplied
to a tool. If you want one or more specific UTF-8 reports to be visible to
the connected host, explicitly select the
[named-source launcher](named-sources.md) and its owner-controlled startup
bindings instead. It offers bounded snapshots by label, not a general
filesystem tool. The alternate launcher reports profile `portable-sources`.
Do not advertise or bind confidential files to a shared project entry.
Keep the permissions and trust rules above; this opt-in does not authorize
a broader host or model action.

## What a green check means

`gemini mcp list` checks **connection**, not the model's choice to invoke the
tool. The account-free probe used Google Gemini CLI 0.74.1 on Linux, with
isolated home/project directories. The CLI's own `mcp list` opens an MCP
connection and attempts a ping; two separate tool-call checks went further. The dependency-free Capsule test
exercised stdio discovery and recovery. A local fixture using the pinned Google
package’s own discovery, confirmation-details and invocation code returned the
portable profile and recovered 580 UTF-8 bytes exactly. The fixture supplied the
arguments itself; no model or interactive approval dialog was used. A real
Gemini session may apply additional policy or refuse a call. These are not
cross-platform GUI, latency, model-token or billing measurements. To repeat the dependency-free protocol
test from the Capsule checkout:

```sh
node --test tests/gemini-cli.test.cjs
```

To repeat the **real CLI connection** and negative checks, pass an existing,
reviewed installation of the exact Google CLI binary. The script creates and
removes its own temporary folder, trust file and settings. It does not install
software, prompt a model or alter a real project:

```sh
node examples/gemini-cli/check-host.cjs "/absolute/path/to/@google/gemini-cli/bundle/gemini.js"
```

**First-party references:** [Gemini CLI MCP server setup and filtering](https://geminicli.com/docs/tools/mcp-server/),
[settings scopes](https://geminicli.com/docs/reference/configuration/),
[folder trust](https://geminicli.com/docs/cli/trusted-folders/),
[0.74.1 connection check implementation](https://github.com/google-gemini/gemini-cli/blob/b562fd5bb55fe49ecd85f68a8d96c9e14d81f2a0/packages/cli/src/commands/mcp/list.ts),
and [Google's Gemini CLI transition notice](https://geminicli.com/).

For opt-in cross-file passage search without shell or general file access,
use the [project search configuration](project-search.md) only from a source
tree that contains the separate launcher.
