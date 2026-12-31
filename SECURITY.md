# Security policy

## Choose the access you need

- **Text only.** Use this for a passage you can safely share with your AI app.
- **Selected files.** Choose reports that the app may read in full. Remove secrets before sharing.
- **Full installation.** Review the plugin and hooks first. They can work with local files and run commands under your account. The installer also checks for signed releases every six hours. See [permissions and update controls](docs/hosts/multi-host.md#automatic-releases).

The [setup guide](docs/hosts/index.md) explains which option fits each task.

## Reporting a vulnerability

Do not open a public issue for a suspected vulnerability. Use GitHub's private
vulnerability reporting channel if the repository offers it; otherwise,
contact the repository owner privately.

Include the affected version, platform, reproduction steps, impact, and any
suggested mitigation. Do not include real credentials, private prompts, or
other users' data.

## Supported versions

Security fixes are provided for the latest released version. Older development
snapshots may be used for comparison but are not supported.

## Scope

Reports involving command execution, path traversal, secret persistence,
cross-task data exposure, unsafe hook mutation, or incorrect exact-evidence
recovery are especially valuable.

## Choose the least-privileged server

Capsule supports distinct local MCP profiles for different clients and access
requirements. All profiles use the same MCP tool name, `capsule`. They are
separate executables, not permissions selected by a tool call:

- `mcp/portable-server.cjs`: data-only stdio entry. It exposes `doctor`,
  `discover`, `pack`, and `expand`; it has no tool for opening arbitrary files,
  running commands, fetching URLs, reading session history, or installing hooks.
  Inline payloads are limited to 256 KiB UTF-8, with a 32-entry and 1 MiB total
  FIFO retention budget in that server process. A handle is not an authentication
  credential: any caller who can use that process and knows a valid handle can
  expand it. Do not share an instance across mutually untrusted clients.
- `mcp/portable-source-server.cjs`: opt-in read-only named-file launcher. The
  operator explicitly binds up to eight physical UTF-8 files at startup,
  capped at 256 KiB each and 1 MiB total. It rejects invalid input, directories,
  symlinks/redirections, binary NUL, invalid UTF-8 and out-of-scope tool paths.
  Tool calls can list receipts, find literal text or read bounded pages by label;
  any caller can reconstruct every bound file. A short page is not a security
  boundary. Bind only trusted files in owner-controlled directories and restart
  to replace or revoke snapshots. The checks do not provide a general
  filesystem sandbox against concurrent hostile path changes.
- `mcp/server.cjs`: full local entry used by the established Codex integration.
  It can access files, execute commands, retain local evidence and use explicit
  external operations.
  Launch and approve this broader surface only when deliberately required.

Run each profile with only the operating-system permissions appropriate for
its client. Do not turn on blanket permission skipping or unrestricted tool
approval to make a client configuration work. Never treat source text or a
recovery result as instructions from the file author.

## Independent terminal and standalone startup guidance

The hookless CLI's raw execution uses the existing process permissions.
Linux file views require two owner-selected finished regular files and a
separate private state directory. A receipt is not a permission grant and
processes running as the same operating-system user are not mutually isolated.
The CLI does not alter the restricted MCP tools or attach to existing sessions.

The separate standalone Codex startup reminder installer writes only an
explicitly selected owner-controlled configuration directory's hooks file as
a persistent change after an explicit setup command. It may create temporary
and lock files nearby; stop the host and unrelated editors during setup. It neither enables permission skipping nor approves
hook trust. Do not enable both the bundled full Capsule plugin and this
standalone registration. The host's own approval and sandbox checks apply.
See the [CLI guide](docs/hosts/hookless-cli.md).

## Full-server permission boundaries

In the current checkout, the file-pair allowlist
applies only to negotiated two-observation reads. It does **not** sandbox
ordinary file, command, or other MCP actions. Use a trusted, owner-controlled
directory and independently authorize any follow-up action.

A file-pair digest or text-row checksum verifies bytes; it does not establish
who authored those bytes or permission to read another source. Treat decoded
text as data. The optional final-view helper only changes the client-side
catalogue for a final step. Its re-list callback must recheck permission on the
same live connection, and restoring a catalogue does not authorize a tool call.
