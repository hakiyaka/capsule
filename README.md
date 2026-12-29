# Capsule — Codex plugin MCP server for exact-recoverable token efficiency

[![CI](https://github.com/hakiyaka/capsule/actions/workflows/ci.yml/badge.svg)](https://github.com/hakiyaka/capsule/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Website](https://img.shields.io/badge/website-GitHub%20Pages-222?logo=github)](https://hakiyaka.github.io/capsule/)
[![GitHub release](https://img.shields.io/github/v/release/hakiyaka/capsule?display_name=tag)](https://github.com/hakiyaka/capsule/releases)
[![Discussions](https://img.shields.io/github/discussions/hakiyaka/capsule)](https://github.com/hakiyaka/capsule/discussions)
[![GitHub stars](https://img.shields.io/github/stars/hakiyaka/capsule?style=social)](https://github.com/hakiyaka/capsule)

> **A local-first Codex plugin and MCP server for exact-recoverable context compression.**
>
> Capsule reduces model-visible terminal, file, project, web, and context
> output while keeping the complete result locally recoverable.

Capsule is a Codex token efficiency tool and an MCP context compression layer:
it keeps the smallest safe evidence view visible while preserving exact local
recovery for the complete result.

![Illustrative Capsule terminal evidence view](docs/quick-demo.svg)

The graphic is illustrative, not a universal percentage claim; reproduce the
paired workload with the benchmark commands below.

Codex does not need to reread the same terminal output, whole files, project
neighbours, web pages, or tool catalogues on every turn. Capsule turns that
repetition into compact, exact-recoverable evidence.

## Claude and Gemini

Use the [host setup guide](docs/hosts/index.md) to connect
[Claude Code](docs/hosts/claude-code.md), [Claude Desktop](docs/hosts/claude-desktop.md)
or [Gemini CLI](docs/hosts/gemini-cli.md) to the standalone stdio server.
Their default entry handles text supplied by the client; it does not run a
shell, open files by path, read Codex history, or enable hooks. To inspect
a specific local report **without sending its entire contents through the
model**, the owner can start the separate [named-source reader](docs/hosts/named-sources.md).
Local MCP transport is not a provider token count, invoice or privacy guarantee.

## Why Capsule?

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

`request -> classify -> compact view
                    \-> exact local evidence -> expand on demand`

Capsule is local-first, deterministic, and conservative. If an automatic
projection would be larger, lossy, unsafe, or explicitly disallowed, it passes
the original result through.

## What it covers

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

## Find Capsule

Capsule is an open-source **Codex token-efficiency**, **MCP context-compression**,
and **AI-agent developer-tool** project. The public project site is
[hakiyaka.github.io/capsule](https://hakiyaka.github.io/capsule/); the source,
benchmarks, installation instructions, and release history remain on GitHub.
Use the site for a concise overview and the repository for exact implementation
and verification evidence.

In search terms, Capsule is a **codex-plugin MCP server** for **token reduction**
and **exact-recoverable context**; each phrase describes a shipped capability,
not a ranking promise.

Questions and workflow comparisons belong in the public
[Discussions](https://github.com/hakiyaka/capsule/discussions); reproducible
defects belong in [Issues](https://github.com/hakiyaka/capsule/issues).
The recommended starting point is [How to measure Capsule visibility and
token-efficiency results](https://github.com/hakiyaka/capsule/discussions/1).
For concise boundary and compatibility answers, see the [Capsule FAQ](https://hakiyaka.github.io/capsule/guide/faq.html).

Public guides: [install](https://hakiyaka.github.io/capsule/guide/install-capsule.html),
[Codex plugin skills](https://hakiyaka.github.io/capsule/guide/codex-plugin-skills.html),
[Codex token efficiency](https://hakiyaka.github.io/capsule/guide/codex-token-efficiency.html),
[MCP context compression](https://hakiyaka.github.io/capsule/guide/mcp-context-compression.html),
[Get-Content](https://hakiyaka.github.io/capsule/guide/get-content-token-savings.html),
[web search](https://hakiyaka.github.io/capsule/guide/web-search-token-savings.html),
[terminal output](https://hakiyaka.github.io/capsule/guide/terminal-output-token-savings.html),
[benchmarks](https://hakiyaka.github.io/capsule/guide/benchmarks-and-methodology.html),
[share and cite](https://hakiyaka.github.io/capsule/guide/share-and-cite.html), and
[GitHub discoverability](https://hakiyaka.github.io/capsule/guide/github-discoverability.html).

## Measure the workload, not just the compact view

Compare the same task, output requirement, and recovery path with and without
Capsule. See [BENCHMARK.md](BENCHMARK.md) for reproducible methods and their
limits. Local tool payloads and model-facing token estimates are not provider
billing or subscription-quota measurements.

## Install

### Requirements

- Node.js 18 or newer
- Codex with local plugin/MCP support
- Windows, macOS, or Linux
- Python 3 only for the optional Python benchmarks

### Local plugin

```sh
git clone https://github.com/hakiyaka/capsule.git
cd capsule
npm test
```

Add the repository root as a local Codex plugin. The bundled
`.codex-plugin/plugin.json` and `.mcp.json` register the `capsule` MCP server
and its lifecycle hooks. Trust the hooks when Codex asks, then restart Codex.

For a reproducible checkout instead of the moving `main` branch, use the
[v1.0.7 release](https://github.com/hakiyaka/capsule/releases/tag/v1.0.7) and
verify its [SHA-256 sidecar](https://github.com/hakiyaka/capsule/releases/download/v1.0.7/capsule-1.0.7-source.zip.sha256)
before unpacking the source archive. Capsule is intentionally clone/release
based (`package.json` remains private); it is not the unrelated public npm
package named `capsule`. The opt-in client integrations described below require
a source checkout containing those APIs; they are not part of the v1.0.7
archive.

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

## The action surface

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

The default MCP and Codex plugin contracts are unchanged. A compatible
client can explicitly select these additional local paths:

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

## Lossless web mode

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

Capsule follows four rules:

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
public-readiness audit, and documentation audit. Run the broader suites with
`npm run benchmark:full`. All benchmark results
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
|-- mcp/             MCP server and core actions
|   `-- storage.cjs   shared atomic JSON, bounds, and hashing primitives
|-- scripts/         lifecycle hook, installers, and audits
|-- hooks/           bundled Codex hook entry points
|-- bench/           reproducible A/B benchmarks
|-- tests/           contract and parity tests
|-- skills/          bundled map-token-context plugin skill
|-- optional-skills/ optional specialist skill packages
|-- docs/            crawlable Pages site and search-intent guides
`-- .codex-plugin/  Codex plugin manifest
```

## Privacy

Automatic decisions store bounded counters and keyed fingerprints, not raw
prompts. Automatic event, phase, and final-memory capture is off by default; set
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
