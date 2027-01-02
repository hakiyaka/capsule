# Changelog

All notable user-visible changes are recorded here.

## 1.9.0 - 2027-01-02

### Smaller daily outputs and clearer savings

- Reuse unchanged blocks in the same conversation, including after a restart. Capsule checks the archived lines before linking to them and keeps new progress and diagnostic rows visible.
- Group repeated paths and consecutive line numbers when the result is smaller. Reduce repeated progress reminders and preserve explicit full-output requests.
- Mark incomplete upstream output. Separate proposed hook savings, client delivery, recovery costs and reported cache usage.
- Successful generic commands can return a short metadata line followed by plain text. See [daily savings and compatibility settings](https://github.com/hakiyaka/capsule/blob/v1.9.0/docs/astra.md#reading-daily-savings) for the previous encoding and receipt options.

In a local replay of 334 recorded tool responses across four isolated installations, text used about 2.8% fewer tokens than 1.8.0. Reading every new reference once left about 2.4% savings. The comparison uses o200k_base and measures tool response text only.

## 1.8.0 - 2027-01-02

### Smaller first responses

- Show consecutive source lines under a single range label. Group repeated directory names in eligible generic excerpts while keeping the file names and line details.
- Collapse matching TAP headings and fixed metadata for successful tests. Preserve the test number, name, duration, diagnostics and stderr. Retrieve the original through the existing archive.
- Added regression tests for reconstructing the displayed rows, explicit requests, redaction, failed tests and malformed reports.

In a local replay of 97 large outputs, first responses used about 16.8% fewer tokens than 1.7.0 with o200k_base. A long test report accounted for much of the difference. A separate replay of 60 recent tool outputs through the Codex hook saved about 0.75%. These figures describe the samples and do not predict provider charges.

## 1.7.0 - 2027-01-01

### More complete diagnostics and lower follow-up costs

- Keep errors, warnings and exit status visible in large command results. Search the original by text or line range and retrieve exact bytes when needed. Empty test filters can no longer invent a passing result.
- Reuse unchanged file reads within a session, track image transfers separately and count the cost of retrieving saved context. The short savings report is now the default.
- Separate local scans from delivered context, group estimates by recorded model and distinguish missing baselines from measured savings. Tool count reminders are advisory by default.
- Retry transient Windows write failures, protect concurrent records and flag invalid UTF-8 instead of treating damaged text as exact.

On a local replay of 97 command outputs, collecting the same diagnostic lines and a middle line per output used about 9.6% fewer response tokens than 1.6.0 with the o200k_base tokenizer. First replies alone grew about 4.75%. Results depend on the workload and do not measure provider charges.

## 1.6.0 - 2027-01-01

### Model detection and savings estimates

- See the active model and reasoning effort in each savings report. Capsule refreshes the selection when you switch models or levels in Codex, Claude Code, Antigravity and T3 Code. Coverage depends on the host signals available. Missing levels stay unknown.
- Compare input savings using 48 built-in model prices across OpenAI, Anthropic, Google, DeepSeek and xAI, or supply custom rates. Reports identify the price source, date and cache assumptions. Unpriced models still show token savings.
- Keep the active model separate from any pricing override. A dollar estimate applies one reference price to the selected total and excludes subscriptions, output and cache writes.
- Finish sending pending MCP responses when the client closes input, including large reports on macOS.
- Read [how detection and estimates work](https://github.com/hakiyaka/capsule/blob/v1.6.0/docs/astra.md#active-model-and-reasoning).

## 1.5.0 - 2027-01-01

### Automatic task memory

- The full local server now saves supported results automatically. Continue the same conversation in T3 Code, Codex, Claude Code or Antigravity without starting memory or copying a task ID.
- T3 Code uses its thread identity across provider changes. If a client supplies no stable conversation identity, automatic association lasts only for that connection. Capsule never selects a task based on the working folder alone.
- **Storage change:** supported results, including original images, are now retained unencrypted on local disk. Avoid sending secrets. Automatic tasks keep up to 512 references and 128 MiB of unique data per task. Older references expire without resetting cumulative counters.
- See [task memory, limits and how to delete saved data](https://github.com/hakiyaka/capsule/blob/v1.5.0/docs/hosts/continuity.md). Existing explicit task IDs still work.

## 1.4.0 - 2027-01-01

### Continue after context compaction

- Start an optional local task with the new `continuity` action. Keep a short goal, decisions, changes and next steps, then resume with the same ID after compaction or a server restart.
- Recover selected file versions, command results, text and original images by reference. Repeated file views can return a short reference. Task counters carry forward and include the cost of retrieving saved content.
- Codex, Claude Code and Antigravity can carry the task ID through supported hooks. Keep the ID in your handoff for T3 Code or when hooks are unavailable.
- Selected records stay on disk until removed. Avoid saving secrets. See [setup, limits and removal](https://github.com/hakiyaka/capsule/blob/v1.4.0/docs/hosts/continuity.md).

## 1.3.0 - 2027-01-01

### Lossless image views

- Compare local screenshots with the new `image` action in T3 Code, Claude Code, Antigravity and Codex. Reuse a frame you still have, see the changed area or read just one detail. Recover the original file while it remains in the session cache.
- PNG comparisons work out of the box. JPEG and WebP support exact repeats by default. For crops and patches in those formats, configure FFmpeg on the server.
- In one model test, ten screenshots, repeated photos and a selected area used 9,124 fewer input tokens. That saved 59% of the added input and 13.4% of total input. Results vary by task.
- See the [examples and measurements](https://github.com/hakiyaka/capsule/blob/v1.3.0/docs/hosts/images.md). Direct chat attachments bypass Capsule.

## 1.2.1 - 2026-12-31

### Windows UTF-8 fix

- Turkish characters, accents and emoji now survive Windows PowerShell log reads, pipelines and saved output. This includes reading the last lines of a UTF-8 file with `Get-Content -Tail`.
- Capsule respects an explicit `-Encoding` and leaves your system settings unchanged.
- Run the affected command again after updating. Previously saved results retain their original text.

## 1.2.0 - 2026-12-31

### Install once and keep your apps up to date

- Use the [full installer](docs/hosts/multi-host.md) for T3 Code, Claude Code, Antigravity and Codex. Choose one app or several. For Codex, the installer checks the bundled scripts and records trust for matching Capsule hooks.
- Check for new releases every six hours. Capsule verifies the checksum and signed build record, tests the updated servers and attempts to restore the previous versions if an upgrade fails. Run `npm run updates:disable` to stop the checks.
- The text-only connection and standalone terminal tool still work independently.

### Find and verify details

- [Search selected project files](docs/hosts/project-search.md) from Claude Code or Gemini CLI. With the full server, request [short passages](docs/hosts/search-passages.md) and reopen the saved source when needed.
- Find a line in a [saved Linux log](docs/hosts/hookless-cli.md#find-a-line-in-an-existing-receipt) without rerunning the command. Test summaries keep distinct errors visible and respect a failing exit status.
- Recover saved bytes as [UTF-8 or Base64](docs/hosts/exact-recovery.md). A separate [observation](docs/hosts/observations.md) helps distinguish identical text from different runs.
- Save a [Linux checkpoint](docs/hosts/checkpoints.md) for a later session. You decide what goes into the note.

### Control what your assistant reads

- [Measure both reductions and increases](docs/hosts/signed-metrics.md) in returned text. These figures are local estimates.
- Enable [adaptive output](docs/hosts/adaptive-output.md) for a dedicated server to show a full result when you regularly reopen the same command's output.
- Custom apps can [send only the changes](docs/hosts/exact-delta-client.md), [verify what another agent can retrieve](docs/hosts/recipient-routing.md) and use the optional [`log-evidence` view](docs/client-integration.md#log-identity-and-optional-experimental-log-evidence).

## 1.1.0 - 2026-12-29

- Add an independent hookless command-line entry point. Raw execution does
  not compact output; an opt-in local Linux view reads two completed files
  and can recover exact saved bytes without running the source command again.
  Existing portable MCP and full Codex trust boundaries are unchanged.
- Add a separate, explicit Linux installer for a standalone Codex startup
  reminder, with preview and removal. It must not be used alongside the
  bundled Capsule plugin; it does not enable or accept host permissions.

- Add a portable stdio server and setup recipes for Claude Code, Claude Desktop
  and Gemini CLI. Inline handles expire with the process. A separate opt-in
  launcher can expose bounded reads of owner-selected UTF-8 file snapshots by
  label, without granting tool callers the ability to choose filesystem paths.
  Existing Codex registration and full local server remain unchanged.
- Negotiate legacy MCP stdio revisions and the 2026-07-28 discovery protocol
  in the portable profiles without claiming unsupported capabilities. Document
  genuine Linux Claude Code 2.1.358 and Gemini CLI 0.74.1 connection checks;
  distinguish Desktop configuration and reference-client checks from the
  untested Desktop GUI and hosted model behavior.
- Present Capsule consistently as a multi-host local-first MCP context
  compression server with exact recovery. Clarify the separate restricted
  portable, owner-selected source and full Codex profiles in repository
  metadata and public documentation, while keeping the v1.0.7 checksummed
  historical source release separate. No npm release or cross-provider billing claim
  follows from these documentation changes.

- Add an explicitly negotiated file-pair request for two complete observations
  of an owner-authorized UTF-8 file. Equal texts are represented once, both
  independently read observations retain byte counts and SHA-256 hashes, and
  a strict decoder recovers the two ordered strings. Ordinary file calls are
  unchanged; invalid or ungranted pair requests fail rather than returning a
  single observation.
- Add an opt-in Node.js final-reader tool-view helper for custom MCP hosts.
  It keeps the full planning catalogue, supports a bounded later view and an
  explicit typed restoration through the real tools/list callback, and never
  executes a source action or changes the tool result.
- Add an opt-in bounded text-row encoder/decoder for client-owned UTF-8 text.
  It selects a full packet only when serialization is smaller by a conservative
  minimum, returns null otherwise, and verifies the recovered text's exact byte
  count and SHA-256. It does not read files or change MCP calls.
- Document the current-checkout integrations separately from the last
  published, checksummed release, including their permission, fallback, and
  measurement boundaries.

- Omit session identifiers and absolute session paths from telemetry responses
  by default, and bound MCP error responses unless local verbose diagnostics are
  explicitly enabled.
- Make unavailable referral/path endpoints, missing aggregate uniques, and
  null baseline values remain explicitly unknown instead of becoming false
  zeroes; label the REST watcher field as the legacy stars alias and warn when
  rolling traffic windows or API lag make a comparison non-equivalent.
- Make the weekly/manual visibility workflow retrieve its previous retained
  artifact, validate its provenance, and emit reproducible baseline ratios and
  repository-search deltas with a durable run/ref/SHA record.
- Add metric-semantics compatibility markers so older snapshots remain
  inspectable without producing unlike-for-like ratios, and re-check the
  remote tag immediately before publishing a release.
- Scope repository-search measurements to public repositories so authenticated
  private results cannot change a public discoverability rank.
- Add install-surface plugin metadata parity, a visible privacy policy, newest-first
  RSS ordering checks, and a post-Pages live-surface workflow.
- Add a scenario-led Codex plugin/MCP packaging checklist covering the manifest,
  `mcpServers` contract, runtime verification, and relative-path
  compatibility boundaries.

## 1.0.7 - 2026-08-09

- Added a substantive Codex plugin skills guide for the bundled
  `map-token-context` router, manifest verification, no-match safety, and
  exact-recovery boundaries.
- Expanded the fixed GitHub repository-search corpus with skill-routing intents
  so future snapshots measure the new surface without treating rank as traffic.

## 1.0.6 - 2026-08-09

- Disabled automatic hook event, phase, and final-memory persistence by default;
  sanitized, bounded excerpts now require explicit `CAPSULE_CAPTURE_MEMORY=1`.
- Streamlined public documentation and benchmark receipts while keeping local
  diagnostics bounded and privacy-preserving.
- Simplified plugin starter prompts to describe user-facing outcomes instead of
  internal implementation names and bounded them to the public plugin contract.
- Declared the bundled `map-token-context` skill in the plugin manifest
  so plugin hosts can discover the shipped workflow without static keyword pages.

## 1.0.4 - 2026-08-09

- Streamlined public benchmark receipts and documentation while retaining the
  runtime contracts.
- Added a crawlable guide link mesh and factual citation abstract, with an
  audit requiring one visible guide-hub link for every leaf guide.
- Expanded the versioned repository-search intent corpus and made the weekly
  workflow skip incompatible historical baselines instead of manufacturing
  unlike-for-like deltas.

## 1.0.3 - 2026-08-09

- Added a tag-driven release workflow that rebuilds and path-checks the source
  archive and SHA-256 sidecar from the exact tagged tree.
- Added a weekly/manual read-only GitHub visibility snapshot workflow with
  artifact provenance, and exposed traffic-window timestamps, point counts,
  API lag, and unavailable-endpoint diagnostics in the audit.
- Clarified reproducible release installation, clone-only distribution, and
  the boundary between GitHub repository search and organic audience growth.

## 1.0.2 - 2026-08-09

- Hardened the GitHub visibility audit with paginated release collection,
  bounded API diagnostics, configurable output buffering, and safe repository
  overrides so incomplete or unavailable signals are not reported as zeros.
- Derived release smoke and SEO checks from `package.json` and documented the
  repository social-preview, Search Console, Bing, and portable repository
  selection steps for maintainers.
- Added regression coverage for pagination, API errors, repository validation,
  and the Windows-safe visibility workflow.

## 1.0.1 - 2026-08-09

- Added a public GitHub discoverability guide and repeatable visibility audit
  for repository metadata, rolling views/clones, popular referrers, release
  assets, and volatile repository-search snapshots with null-safe baseline
  deltas; no ranking, billing, or quota guarantee is inferred.
- Added a crawlable RSS/llms/sitemap link for the discoverability guide and the
  checksummed v1.0.1 source archive, with local SEO and live HTTPS smoke checks
  enforcing parity across those surfaces.
- Centralized local state hashing, bounded-number parsing, JSON validation, and
  collision-resistant atomic writes in `mcp/storage.cjs`; migrated the core,
  project, memory, polling, compaction, runtime, compatibility, terminal, and
  quota lanes without changing their public action contracts.
- Added `npm run verify`, combining tests, source integrity, public readiness,
  and documentation/link audits for release and CI use.
- Added storage-helper and documentation-audit regression tests, including
  malformed-cache behavior, temporary-file cleanup, local-link checks, and
  retired internal-name checks.
- Added deterministic memory loadout bindings with query-conditioned, bounded
  asset retrieval: optional tags, sources, layers/asset types, and strict scope
  are applied before ranking in both `recall` and progressive `index`, while
  exact `get` recovery remains intact.
- Added an opt-in two-stage memory strategy: `strategy:"bootstrap"` prefers
  profile/scenario context and falls back to fact/trace retrieval only when
  the high-level stage has no match, keeping the lower-level evidence on
  demand rather than injecting it into every turn.
- Added a guarded native `Get-Content` fast path for one-file UTF-8 reads:
  query-focused evidence and content-hash replay avoid the PowerShell stdout
  envelope, while pipelines, wildcards, waits, non-UTF-8 encodings, and
  unknown flags retain the normal shell path.
- Documented the refactor boundary and verification evidence. Hidden provider
  reasoning, cache, billing, and subscription counters remain outside local
  benchmark claims.

## 1.0.0 - 2026-08-01

- First stable public release of Capsule.
- Added exact-recoverable compression for command, file, diff, browser, and
  structured outputs, with token-negative and literal-evidence passthroughs.
- Added conservative skill routing with abstention, domain-evidence gates, and
  historical false-positive replay tests.
- Added project compilation, persistent indexing and search, bounded memory,
  batch execution, and exact evidence expansion.
- Added context-pressure, compaction, polling, reasoning-budget, and
  quota-to-progress controls with explicit measurement caveats.
- Added an opt-in exhaustive local Codex JSONL audit: every active and
  archived session line is streamed into hash-only integrity, token, error,
  repeat, duplicate-output, compaction, and fan-out telemetry without
  persisting transcript text or modifying session files.
- Added a universal exact-recoverable hard cap for giant non-failed tool
  results, covering unknown tool semantics at 512,000 characters by default.
- Added replacement-history pressure detection: large compaction handoffs now
  tighten the next-turn policy before output and subagent fan-out can multiply
  the same context again.
- Added a bounded post-compaction memory ledger and one-shot forgetting probe;
  typed decisions, open work, verification, changed files, and exact Capsule
  IDs survive compaction without persisting raw prompts.
- Added a refactor proof packet: warm scans reuse mtime/size metadata without
  rereading unchanged bodies, while refactors receive only symbol spans,
  hashes, dependency/importer cones, impacted tests, and an exact manifest.
- Added native Codex lifecycle hooks, a reversible capability airlock, and
  native-editor preference for bounded text changes.
- Fixed lazy browser-runtime discovery: an empty pre-bootstrap `globalThis`
  inventory no longer produces a false missing-browser/Chrome/computer-use
  report; the runtime is initialized first and only a failed setup or tool
  call is treated as unavailable.
- Added the automatic Advisor contract: bounded cumulative tool/read budgets,
  explicit integration lanes, task-boundary memory isolation, short-command
  continuation handling, observational-shell budgeting, grouped-edit guidance,
  and worktree/subagent fan-out disabled by default. Added a documented global
  `CAPSULE_ADVISOR=0` opt-out plus direct activation, measurement, and escape
  hatch hints in advisor responses, and a silent-visible mode that preserves
  guardrails without adding the advisor line to the prompt. Task state now
  isolates workspace switches, expires stale leases, and hashes missing-session
  fallbacks instead of sharing one global `unknown` state.
- Added a task-scoped subagent fan-out fuse and automatic full-history fork
  bound. Limits tighten under context pressure and reset only after a real
  implementation mutation.
- Added failed-lane retry blocking and fresh-review isolation: unchanged failed
  delegation packets are withheld until corrected, while explicit fresh/read-
  only reviews use `fork_turns:none` and inspect only their supplied evidence.
- Added the optional layered memory loadout action: explicit L0 trace, L1 fact,
  L2 scenario, and L3 profile lanes with scope isolation, secret redaction,
  idempotent deduplication, per-lane budgets, freshness/importance scoring,
  duplicate suppression, expiry, and auditable pruning. Raw trace retention is
  opt-in; no transcript is captured implicitly.
- Added compact environment leases for cross-platform setup friction: one
  fingerprinted, fifteen-minute snapshot resolves Windows Python launchers,
  workspace virtual environments, shells, and package managers without
  emitting raw PATH values; changed PATH, virtual-environment, or workspace
  state invalidates the lease automatically. Setup-oriented Windows prompts
  receive the lease once per task/session instead of repeating discovery advice.
- Added a verifier-output serializer: successful test runs now emit aggregate
  suites/tests/time lines instead of replaying every `PASS` row, while failed
  runs retain failure neighborhoods and summaries and omit unrelated passing
  rows. Exact raw output remains recoverable from its Capsule; small, literal,
  or ambiguous output still passes through.
- Added platform-native state handling for Windows, macOS, Linux, and XDG,
  plus public contribution, security, CI, and readiness checks.
- Added local package/plugin metadata and the `capsule` MCP identifier.
  The historical package name does not imply ownership of the unrelated
  public npm package named `capsule`.
