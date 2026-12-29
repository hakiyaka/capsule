# Capsule — local-first MCP context compression

[![CI](https://github.com/hakiyaka/capsule/actions/workflows/ci.yml/badge.svg)](https://github.com/hakiyaka/capsule/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Website](https://img.shields.io/badge/website-GitHub%20Pages-222?logo=github)](https://hakiyaka.github.io/capsule/)
[![GitHub release](https://img.shields.io/github/v/release/hakiyaka/capsule?display_name=tag)](https://github.com/hakiyaka/capsule/releases)
[![Discussions](https://img.shields.io/github/discussions/hakiyaka/capsule)](https://github.com/hakiyaka/capsule/discussions)
[![GitHub stars](https://img.shields.io/github/stars/hakiyaka/capsule?style=social)](https://github.com/hakiyaka/capsule)

**An open-source, local-first MCP context-compression server with exact text
recovery.** Keep useful evidence visible and retrieve the original text only
when you need it.

Connect Capsule from Claude Code, Claude Desktop, Gemini CLI or Codex.
Choose a profile that fits the task: restricted portable stdio for supplied
text, explicitly selected named-source snapshots, or the optional full local
Codex integration with terminal, file, project, web and memory capabilities.
These profiles have different permissions and capabilities; they are not
interchangeable.

| Integration | Start here | Scope and verification |
| --- | --- | --- |
| **Claude Code** | [Setup](docs/hosts/claude-code.md) | Portable stdio; native CLI 2.1.358 discovery/connection tested on Linux |
| **Claude Desktop** | [Setup](docs/hosts/claude-desktop.md) | Portable stdio; macOS/Windows config examples and local MCP client tests, not the Desktop GUI |
| **Gemini CLI** | [Setup](docs/hosts/gemini-cli.md) | Portable stdio; native CLI 0.74.1 connection and separate Google client tool-call tests on Linux |
| **Codex** | [Full local integration](#install) | Full local MCP server and optional lifecycle hooks; plugin setup |

Claude and Gemini host recipes require a **current checkout containing the
portable entry**. The last published source release, v1.0.7, predates this
integration. Capsule is not a Claude/Gemini extension or a connector for their
web apps. Local host checks do not require a model call, and do not establish
provider token or billing savings. See the [host setup guide](docs/hosts/index.md)
for tested protocols and limits.

<a id="claude-and-gemini"></a>

## Portable MCP: Claude Code, Claude Desktop and Gemini CLI

The portable stdio entry, `mcp/portable-server.cjs`, exposes one MCP tool named
`capsule` with four actions:

- `doctor` checks the profile; `discover` reports its limits.
- `pack` retains supplied UTF-8 text in memory and returns a compact preview
  and temporary recovery handle.
- `expand` recovers the exact text while the handle is still available.

Text is bounded to 256 KiB per entry, 32 entries and 1 MiB retained per process.
Eviction or restarting the server invalidates handles. Keep the original when
exact recovery matters. No filesystem, shell, browser, Codex history, hooks
or persistent usage ledger are exposed by this entry.

For an initial harmless check, call:

```json
{"action":"doctor","payload":{}}
```

The returned profile should be `portable`. If you send the full text to the model
first, packing it cannot undo that input cost.

To inspect a local report without pasting its entire contents, the owner can
launch the separate [named-source reader](docs/hosts/named-sources.md). It reads
only explicitly selected UTF-8 files at startup and lets the host request
bounded excerpts or recover exact text by label. A host with access can request
the complete selected files; bind only files you intend it to see. Neither the
portable nor the named-source server grants the full Codex action catalogue.

<a id="why-capsule"></a>

<a id="full-local-codex-plugin"></a>

## Optional full Codex integration

![Illustrative Capsule terminal evidence view](docs/quick-demo.svg)

This graphic illustrates the full Codex profile; reproduce a paired workload
with the benchmark commands below rather than assuming a fixed saving.

For GPT-6 Astra, Capsule provides smaller automatic text budgets while preserving
the selected model, reasoning effort, explicit detail, and exact recovery. See the
[Astra configuration and measurement guide](docs/astra.md).

| Without Capsule | With Capsule |
| --- | --- |
| Repeated output fills the context window | Replays become a compact exact handle |
| Large files are reread from line 1 | Task-specific ranges are selected first |
| A project is explored file by file | Symbols and dependency impact are compiled once |
| Web results arrive as a giant page | Text, URLs, and reference IDs stay recoverable on demand |
| Every tool exposes its full catalogue | Common actions stay small; the rest is discoverable |

The core rule is simple:

```text
request -> classify -> compact view
                    \-> exact local evidence -> expand on demand
```

The full Codex profile uses local, deterministic projections. If an automatic
projection would be larger, lossy, unsafe or explicitly disallowed, it passes
the original result through.

<a id="what-it-covers"></a>
<a id="what-the-full-plugin-covers"></a>

### What the full Codex profile covers

- **Terminal:** `run`, `batch`, and `flow` projections remove repeated,
  low-value stdout/stderr while preserving failures and critical lines.
  Plain PowerShell `Get-Content` reads use a verified local file fast path,
  query-focused evidence, and unchanged-file replay; unsafe or complex syntax
  falls back to the normal shell. See the [Get-Content guide](https://hakiyaka.github.io/capsule/guide/get-content-token-savings.html).
- **Files:** bounded reads, replay detection, immutable-baseline edits, and
  exact range expansion.
- **Projects:** incremental symbol/dependency indexing, impact cones, and
  proof packets for query and refactor work.
- **Web:** bounded structured results plus an opt-in, lossless web lease for
  exact text, URLs, and `ref_id` recovery. See the [web search guide](https://hakiyaka.github.io/capsule/guide/web-search-token-savings.html).
- **Context:** compaction ledgers, memory loadouts, polling receipts, and
  pressure-aware summaries.
- **Skills and tools:** abstaining skill routing, deferred action discovery,
  local filters, and batched execution.
- **Measurement:** workload-specific A/B benchmarks and local gain telemetry;
  start with the [benchmark methodology](https://hakiyaka.github.io/capsule/guide/benchmarks-and-methodology.html).
- **Release quality:** shared atomic state primitives, portable verification,
  and a documentation/link audit for public installations.

Capsule does not claim to control hidden provider-side reasoning, cache, or
billing counters. Its measurements describe the observable model-facing
payload and local exact-recovery path.

<a id="find-capsule"></a>

## Documentation and support

- [Project website](https://hakiyaka.github.io/capsule/) ·
  [FAQ](https://hakiyaka.github.io/capsule/guide/faq.html) ·
  [MCP host guide](https://hakiyaka.github.io/capsule/guide/portable-mcp-hosts.html)
- [Installation](https://hakiyaka.github.io/capsule/guide/install-capsule.html) ·
  [Codex plugin skills](https://hakiyaka.github.io/capsule/guide/codex-plugin-skills.html) ·
  [MCP context compression](https://hakiyaka.github.io/capsule/guide/mcp-context-compression.html)
- [Codex token efficiency](https://hakiyaka.github.io/capsule/guide/codex-token-efficiency.html) ·
  [terminal output](https://hakiyaka.github.io/capsule/guide/terminal-output-token-savings.html) ·
  [Get-Content](https://hakiyaka.github.io/capsule/guide/get-content-token-savings.html) ·
  [web search](https://hakiyaka.github.io/capsule/guide/web-search-token-savings.html)
- [Benchmark methodology](https://hakiyaka.github.io/capsule/guide/benchmarks-and-methodology.html) ·
  [Share and cite](https://hakiyaka.github.io/capsule/guide/share-and-cite.html) ·
  [GitHub discoverability](https://hakiyaka.github.io/capsule/guide/github-discoverability.html)

Ask workflow questions in [Discussions](https://github.com/hakiyaka/capsule/discussions)
and report reproducible defects in [Issues](https://github.com/hakiyaka/capsule/issues).
Start with [how to measure context efficiency](https://github.com/hakiyaka/capsule/discussions/1)
for a reproducible comparison.

## Measure the workload, not just the compact view

Compare the same task, output requirement, and recovery path with and without
Capsule. See [BENCHMARK.md](BENCHMARK.md) for reproducible methods and their
limits. Local tool payloads and model-facing token estimates are not provider
billing or subscription-quota measurements.

## Install

### Requirements

- Node.js 18 or newer
- An MCP host supporting local stdio; local plugin support only for the optional Codex plugin setup
- A supported platform for your host and Node.js; see the host guide for tested environments
- Python 3 only for the optional Python benchmarks

### Checkout

```sh
git clone https://github.com/hakiyaka/capsule.git
cd capsule
npm test
```

For Claude Code, Claude Desktop or Gemini CLI, follow the
[portable host guides](docs/hosts/index.md). Do not copy the Codex plugin
registration into those hosts.

For a reproducible checkout instead of the moving `main` branch, use the
[v1.0.7 release](https://github.com/hakiyaka/capsule/releases/tag/v1.0.7) and
verify its [SHA-256 sidecar](https://github.com/hakiyaka/capsule/releases/download/v1.0.7/capsule-1.0.7-source.zip.sha256)
before unpacking the source archive. Capsule is intentionally clone/release
based (`package.json` remains private); it is not the unrelated public npm
package named `capsule`. The portable host integrations and opt-in client
contracts described in this README are current-checkout features, not part of
the v1.0.7 archive.

<a id="local-plugin"></a>

<a id="codex-local-plugin-full-trust"></a>

### Codex full local integration (full trust)

Add the repository root as a local Codex plugin. The bundled
`.codex-plugin/plugin.json` and `.mcp.json` register the full local
`mcp/server.cjs` server and its lifecycle hooks. Review and approve only
trusted configuration and hooks, then restart Codex. This profile can read
files, execute commands, make network requests and write local state when its
actions are used. The portable entry is not a drop-in replacement for it.

Verify that the server is loaded:

```json
{"action":"doctor","payload":{}}
```

For a deliberate global-hook installation or removal:

```sh
npm run hooks:install
npm run hooks:status
npm run hooks:restore
```

<a id="the-action-surface"></a>

## Full Codex action surface

| Goal | Capsule action |
| --- | --- |
| Plan a bounded task | `advisor` |
| Route an installed skill | `skills` |
| Run commands | `run`, `batch`, `flow` |
| Read or edit a file | `file` |
| Understand a codebase | `project` |
| Index or recall durable facts | `index`, `search`, `remember`, `memory` |
| Fetch a real URL | `fetch` |
| Derive structured data | `execute` |
| Recover exact evidence | `expand`, `diff` |
| Measure behavior | `stats`, `gain`, `insight`, `doctor` |

For multi-agent work, Capsule keeps a task-wide default of 16 subagents (hard maximum
20), permits one agent per UI/i18n/performance/release lane by default, and asks for one structured decision/evidence/files/blockers digest after the first
10 independent agents, and projects child results without raw screenshots, base64,
full diffs, or transcripts. After each grouped change and decisive check, run `stats`
and `gain` once; these are local exposure measurements, not billing claims.

Examples:

```json
{"action":"run","payload":{"command":"npm test"}}
{"action":"project","payload":{"operation":"query","root":"."}}
{"action":"memory","payload":{"operation":"recall","query":"current task","max_chars":900}}
```

For large memory stores, use progressive disclosure: `index` returns compact
IDs and previews; `get` recovers one selected record exactly.

For multi-project or multi-agent stores, add a deterministic `loadout` (or
`binding`) to pre-filter the candidate set before ranking. It accepts `tags`,
`sources`, `layers`/`asset_types`, and `scope`; `strict_scope:true` prevents
unscoped records from crossing a project or team boundary. This is local
selection, not a replacement for a provider or server-side ACL. Set
`strategy:"bootstrap"` to prefer L3/L2 profile and scenario records first,
falling back to L1/L0 only when no high-level match exists.

```json
{"action":"memory","payload":{"operation":"index","query":"current task","max_chars":420}}
{"action":"memory","payload":{"operation":"get","id":"mem_..."}}
{"action":"memory","payload":{"operation":"recall","query":"release check","loadout":{"tags":["release"],"scope":{"project":"demo"},"strict_scope":true,"strategy":"bootstrap"},"max_chars":900}}
```

`fetch` requires a real `payload.url` or `payload.requests`.
`expand` and `diff` require a real `payload.capsule_id` returned by an earlier
Capsule call. Capsule never invents recovery IDs.

## Opt-in client integrations (current checkout)

The full Codex MCP and plugin contracts are unchanged. These independent
custom-client contracts are not automatically exposed in the portable profile.
A compatible client can explicitly select these additional local paths:

- **Two file observations:** an authorized, named UTF-8 file is read twice in
  one call. Equal observations share one literal text in a verified packet;
  different observations retain both. This is not a snapshot or a replacement
  for two independently timed checks.
- **Final-reader tool view:** a Node.js host helper can shorten the tool
  catalogue only after a full planning turn, with explicit permission to
  restore the original catalogue. The host retains the complete user request,
  actual tool result, and answer; no tool action is dispatched by the helper.
- **Exact text-row packets:** a local, pure JavaScript encoder can represent
  repetitive row-like text as a bounded, verified packet when its complete
  serialized footprint is smaller. Otherwise it returns `null`, leaving the
  original text unchanged.

None of these paths is enabled by ordinary calls or plugin installation. A client
must opt in and implement the corresponding recovery contract. See the
[client integration guide](docs/client-integration.md) for the exact API,
permissions, and examples. These are current-checkout APIs, not a promise of
smaller provider bills or an automatic capability of every MCP host.

<a id="lossless-web-mode"></a>

## Full Codex: lossless web mode

Web zero-copy is intentionally opt-in because it replaces the visible response
with a local lease. The complete response remains on disk, addressed by its
SHA-256 hash; no text, URL, or reference ID is discarded.

```powershell
$env:CAPSULE_WEB_ZERO_COPY="1"
```

Or enable one call with `capsule_web_zero_copy: true`. Measure it with:

```sh
npm run benchmark:web:zero-copy
```

The same exact-recovery principle is available for media with:

```sh
npm run benchmark:media:zero-copy
```

## Safety contract

The full Codex profile follows four rules:

1. **Exact first:** the original result is stored before a compact view is
   emitted.
2. **No token-negative automatic compression:** small, literal,
   failed-to-classify, `raw`, `full`, `exact`, `benchmark`, or `verbatim`
   requests pass through. Explicit client protocols follow their documented
   contracts, including any packet and recovery overhead.
3. **Proof on demand:** every compact view identifies how to recover the
   complete evidence.
4. **Local and bounded:** state is local, caches have finite limits, and
   fingerprints are preferred over raw prompts.

For web and media leases, the exact file is content-addressed and verified
with SHA-256. For file edits, stale or overlapping baselines reject the whole
transaction before writing.

## Benchmarks and verification

Run the fast confidence set:

```sh
npm run verify
npm run benchmark:web:zero-copy
npm run benchmark:project
npm run benchmark:refactor
npm run benchmark:get-content
npm run benchmark:get-content:history
```

For the current-checkout opt-in client integrations, the additional
`npm run benchmark:contracts` and `npm run benchmark:text-rows` commands
reproduce narrow synthetic panels. See [BENCHMARK.md](BENCHMARK.md) for the
ordinary controls, recovery costs, and measurement limits.

`npm run verify` runs the complete Node test suite, source-integrity audit,
public-readiness audit, documentation and SEO audits. Check portable packaging
with `npm run smoke:portable-package` (offline local install only). Run the
broader suites with `npm run benchmark:full`. All benchmark results
are workload-specific; they are not a promise of a fixed saving on every
prompt or a substitute for provider billing telemetry.

The optional read-only GitHub visibility audit records repository metadata and
volatile search/traffic signals for maintainers. See the
[GitHub discoverability guide](https://hakiyaka.github.io/capsule/guide/github-discoverability.html)
for bounded commands and interpretation limits; search order is not a promise
about Google ranking, users, billing, or quota.

For a consistent public reference, use the [share and cite guide](https://hakiyaka.github.io/capsule/guide/share-and-cite.html),
the canonical [GitHub repository](https://github.com/hakiyaka/capsule), or
[CITATION.cff](CITATION.cff). Describe the workload and version beside any
measurement; do not present one benchmark as a universal saving or ranking claim.

The bounded Get-Content replay benchmark is bounded by
`CAPSULE_HISTORY_MAX_BYTES` (2 GB by default) and reports only aggregate,
hash-safe measurements; it does not export session text.

See [BENCHMARK.md](BENCHMARK.md) for methodology and [CHANGELOG.md](CHANGELOG.md)
for release history.

## Repository map

```text
capsule/
|-- mcp/                      MCP servers and core actions
|   |-- server.cjs            full local Codex entry
|   |-- portable-server.cjs   data-only stdio entry
|   `-- portable-source-server.cjs  opt-in named file snapshots
|-- scripts/         lifecycle hook, installers, and audits
|-- hooks/           bundled Codex hook entry points
|-- bench/           reproducible A/B benchmarks
|-- tests/           contract and parity tests
|-- skills/          bundled map-token-context plugin skill
|-- optional-skills/ optional specialist skill packages
|-- docs/            public guides and host-specific setup
|-- examples/        local host configuration templates
`-- .codex-plugin/  Codex plugin manifest
```

## Privacy

Portable handles and explicitly bound source snapshots remain process-local.
Those entries do not make a provider request or write a persistent ledger.
A host can still send tool results to its own provider and retain data in its
conversation. The named-source profile grants read access to every selected
snapshot; it is not a host or operating-system sandbox.

In the full Codex profile, automatic decisions store bounded counters and keyed
fingerprints, not raw prompts. Automatic event, phase, and final-memory capture is off by default; set
`CAPSULE_CAPTURE_MEMORY=1` only when you explicitly want sanitized, bounded
excerpts stored locally. Explicit `index`, `remember`, and `memory capture`
operations store only the content requested by the caller. State lives in the
platform-appropriate local data directory. See the full [privacy policy](PRIVACY.md)
for the explicit web-search and GitHub-audit boundaries.

Set `CAPSULE_STATE` to an absolute directory to choose a different local state
root. Use the supported `purge` operation to remove cached projects or
capsules. Telemetry responses omit session identities and absolute paths by
default; request `include_identity:true` only for a local diagnostic.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Report
security issues using [SECURITY.md](SECURITY.md). Capsule is released under
the [MIT License](LICENSE).
