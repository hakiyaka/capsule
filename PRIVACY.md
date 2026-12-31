# Privacy

**What stays on your computer?** Capsule processes text locally. It does not send your prompts, files, session transcripts or saved results to a Capsule-operated service.

**What can leave your computer?** Your AI app sees tool requests and results. It may send them to its provider, log them or keep them in conversation history. A connected app can request a shared report one page at a time until it has the full file.

**How much should you share?** Choose [text only](docs/hosts/index.md) for a passage you already have. Choose [selected files](docs/hosts/named-sources.md) for a report you are comfortable sharing in full. The [full installation](docs/hosts/multi-host.md) can also run commands, edit files, save data and make web requests.

## Standalone terminal CLI

Raw run does not retain command output. Linux view reads only the two finished
output files explicitly selected by the caller, with a combined limit of
64 KiB. When a compact preview has a receipt, the chosen private state
directory retains the original streams in plaintext with the supplied status,
up to 16 receipts. A receipt is not authentication and shared OS users are
not isolated. Keep the original files. Remove your private directory when
retention is no longer needed. The invoking terminal program and host may
have their own data retention or networking behavior.

The standalone Codex startup reminder setup is separate and optional. It writes
only the chosen local hooks file as a persistent change (with adjacent temporary
and lock files during setup) and does not read or record hook input, start
a host, transmit text, or grant approval. It does not reinstall or configure
the full MCP server. [CLI setup and limits](docs/hosts/hookless-cli.md).

## Portable server profiles

The recommended restricted launcher for Claude Code, Claude Desktop and Gemini
CLI is `mcp/portable-server.cjs`. It operates on inline text supplied by the
caller, not arbitrary paths, commands, URLs, Codex session history or provider
credentials. It does not install hooks, write capsule data to disk, or contact
a service. `pack` accepts up to 256 KiB of valid UTF-8 text, returns a temporary
handle and a preview of at most 160 Unicode code points, and retains at most
32 entries or 1 MiB of original UTF-8 content in the process. Old handles are
evicted in insertion order; reads do not extend their lifetime. Process exit
makes the in-process handles unavailable. Keep the original: these handles are
not a durable archive or an access-control mechanism.

The separate, explicitly launched `mcp/portable-source-server.cjs` accepts one
to eight complete absolute physical file paths with owner-assigned labels on
its local command line. It snapshots at most 256 KiB per file and 1 MiB in
aggregate, in addition to the inline-handle budget above. Only valid UTF-8
regular files without NUL are accepted; labels, byte counts, code-point counts
and SHA-256 digests appear in receipts, not the original paths. A caller may
retrieve **all** bound text through repeated reads (up to 2,048 code points per
page) or literal searches by label. No caller-supplied path is opened. Files are
not watched or updated in place. Restart the process without the relevant
binding to revoke access to its snapshot; a restarted binding captures its new
contents. Launch arguments and the host's saved configuration may still contain
paths. Select only files you intend that host to receive.

Neither portable process has a persistent content database. Stopping or
restarting it does not erase what the host has already received, its logs,
OS-level memory artifacts, or the underlying source files. These privacy and
recovery limits are distinct from the full server's local state below. See
[host setup](docs/hosts/index.md) and [named-source setup](docs/hosts/named-sources.md).

<a id="full-codex-server-and-explicit-external-operations"></a>

## Full local profile, Codex integration and explicit external operations

The full host and Codex installers register a per-user update check every
six hours. It requests public release metadata and, when needed, release
assets from GitHub. GitHub CLI verifies signed provenance and may refresh
trust metadata. Update requests do not include prompts, workspace data or
session history. Versions, local profile paths, status and recovery copies
are stored in `~/.capsule/updates`. To remove the scheduled check, run
`npm run updates:disable`. See [update controls](docs/hosts/multi-host.md#automatic-releases).

The full local server (`mcp/server.cjs`) retains broader capabilities, including
existing Codex-specific hooks and diagnostics where configured. These behaviors
are not part of either portable action set.

- `fetch` and web-search actions contact the URL or provider requested by the
  user and return a bounded view while retaining exact local recovery.
- The GitHub visibility audit calls the GitHub API through the user's
  authenticated `gh` CLI. It writes only aggregate repository metadata,
  traffic/referral summaries, release metadata, and repository-search snapshots;
  it does not store GitHub credentials or prompt/session text.
- Automatic hook event, phase, and final-memory capture is disabled by default.
  Set `CAPSULE_CAPTURE_MEMORY=1` only when you intentionally want sanitized,
  bounded excerpts stored in local memory; this setting never sends them to a
  Capsule-controlled service.
- Hook failure diagnostics keep only an error class, optional code, bounded
  length, and a short message fingerprint; stack traces, paths, and error text
  are not persisted by the hook logger.
- Provider/compaction telemetry responses omit session identifiers and absolute
  session paths by default. Use `include_identity:true` (or the explicit
  `CAPSULE_INCLUDE_SESSION_METADATA=1` setting) only for local diagnostics.
- MCP error responses expose only a bounded error class by default. Set
  `CAPSULE_VERBOSE_ERRORS=1` temporarily when a local diagnostic needs the
  bounded message detail.
- GitHub Pages, GitHub Actions, and any other hosting provider process their own
  access logs under their policies. Those services are not Capsule telemetry.

## Optional full-server and client-library integrations

The current-checkout file-pair operation reads only the leaf filenames
explicitly granted by the server owner, after the client negotiates support
and requests two observations. It returns both complete observations (sharing
one literal for equal texts), without creating a new persistent content cache.
Treat the returned text like any other complete file read: the calling client
receives it and controls any further model or provider exposure.

The separate final-reader tool-view helper operates on a tool catalogue
supplied by the host. It neither reads source files nor sends prompts or tool
results, and restores a catalogue only through the host's explicit tools/list
callback. The text-row encoder/decoder also operates only on text supplied by
the client; it does not read files, write state, or make network calls.

## Full-server local state and deletion

The full server may store bounded caches, exact-recovery capsules, hashes, and
hash-only audit records in a Capsule-owned local state directory. Use
`CAPSULE_STATE` to choose a different location. Defaults are `%LOCALAPPDATA%/Capsule`
on Windows, `Library/Application Support/Capsule` under the macOS home directory,
or `$XDG_STATE_HOME/capsule` (when set) / `~/.local/state/capsule` on Linux.
On macOS, `XDG_STATE_HOME` takes precedence if set; on Windows, the local
application-data folder under the home directory is the fallback when
`LOCALAPPDATA` is not set. The user controls that directory and may remove its
contents using the documented local-state and cache cleanup commands. Raw
session text and automatic final/phase excerpts are not implicitly copied into
Capsule state; content memory requires the explicit opt-in above.

The documented cleanup commands apply to Capsule-owned full-server state, not
the independent state of an MCP host, a provider or the source files. If a
future release changes these data flows, this policy and the release notes
will be updated before the change is presented as a default behavior.
