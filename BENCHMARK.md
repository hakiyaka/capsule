# How much does Capsule save?

<a id="token-savings"></a>

## 81% fewer tokens across 15 commands

Capsule reduced the output shown to the AI from **32,218 tokens to 6,123**. For every 100 tokens of results, the AI saw about 19. We could still recover the full output in all 15 cases.

This measures the command results alone. Savings vary by task and do not translate directly into a discount on your bill.

<details>
<summary>How we measured it</summary>

We ran `npm run benchmark:terminal-real` on Windows with Capsule v1.2.0 on December 31, 2026. We counted the text shown to the model using `o200k_base` before and after Capsule processed it. All 15 checks passed, including a failed command and two requests for unmodified output. No cases were skipped.

We added the token counts across all commands. One large code search accounted for 18,312 of the 26,095 tokens saved. Conversations with shorter results may see smaller savings. The [earlier run](#terminal-output-exactness-audit) used a different checkout.

</details>

<a id="one-failed-order"></a>

## One failed order in 1,000 checks

We generated an order report with one failed check on line 742. We asked Capsule to find the first occurrence of `FAIL:` and then retrieved the complete report from the same saved copy.

| What we measured | Result |
| --- | ---: |
| Original report | 1,000 lines, 17,013 characters |
| Text around the match | 133 characters |
| Search result including its label, location and file fingerprint | 334 UTF-8 bytes of JSON |
| Report recovered in full | 17,013 characters, exact match |

A reader who only needs the order number can stop at the excerpt. A reader who needs to audit every order can retrieve every page. The complete read sends the full report again. The table measures the search result before the AI app adds its own messages. It does not measure provider tokens or billing.

<details>
<summary>Reproduce the example with Node.js</summary>

From the repository root, start `node` in a terminal and paste the following block. It runs the local [selected-file reader](docs/hosts/named-sources.md) on a temporary file. No AI account is required.

```js
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createSourceSnapshots } = require("./mcp/source-snapshots.cjs");

const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "capsule-demo-"));
const file = path.join(dir, "orders.txt");
try {
  const lines = Array.from({ length: 1000 }, (_, i) => {
    const id = String(i + 1).padStart(4, "0");
    return i === 741 ? "FAIL: order 0742 charged twice" : "PASS: order " + id;
  });
  const log = lines.join("\n");
  fs.writeFileSync(file, log);
  const snapshot = createSourceSnapshots(["--source", "orders", file]);
  const hit = snapshot.run({ operation: "find", label: "orders", query: "FAIL:" });
  console.log(hit.text);
  let offset = 0, restored = "";
  do {
    const page = snapshot.run({ operation: "read", label: "orders", offset, limit: 2048 });
    restored += page.text;
    offset = page.next_offset;
  } while (offset !== null);
  console.log(log.length, hit.text.length, Buffer.byteLength(JSON.stringify(hit)), restored === log);
} finally {
  fs.unlinkSync(file);
  fs.rmdirSync(dir);
}
```

The last line should read `17013 133 334 true`. The final value confirms the original text and the recovered text are identical.

</details>

## Which results apply to your setup?

- [Text and file connections](#portable-mcp-compatibility-and-exact-recovery-checks) cover what an app can read and whether it can recover the original.
- [Client tests](#reproduce-the-explicit-client-contracts) count the data exchanged for specific tasks, including follow-up reads.
- [Older results](#archived-benchmark-record-previous-implementations-and-configurations) describe the software and test conditions recorded at the time.

When comparing two ways of completing a task, count every request, response and follow-up needed for the same correct answer.

## Portable MCP: compatibility and exact recovery checks

The text-only connection works with Claude Code, Claude Desktop, Gemini CLI and other compatible apps. These checks cover only that connection and the separate, read-only file option. The [full installer](docs/hosts/multi-host.md) has its own tests.

From a source checkout with Node.js 18 or later, run the local compatibility
and recovery checks:

```sh
node --test tests/portable-mcp.test.cjs tests/portable-source-snapshots.test.cjs tests/claude-code-host.test.cjs tests/claude-desktop.test.cjs tests/gemini-cli.test.cjs
```

A Linux run with Node.js 24.24.0 completed 30/30 tests (16 portable protocol,
5 owner-selected source snapshots, and 9 client configuration/launcher tests).
The checks use generated text, isolated temporary directories and local stdio
processes. They do not use a signed-in vendor host or make model calls.

| Surface | What the local checks establish |
| --- | --- |
| Inline `pack` / `expand` | Exact text recovery while a handle is retained, including empty strings, Unicode, mixed line endings and NUL. A UTF-8 byte ceiling and both FIFO retention limits are checked. |
| Owner-selected named sources | Exact reconstruction from paged immutable UTF-8 snapshots, including BOM and CRLF; digest verification, bounded literal search and rejected ungranted paths. |
| MCP transport | Both supported handshake-era and per-request-metadata protocol envelopes, invalid frame recovery, notification handling, and no implicit escalation to the full server. |
| Client launch configurations | Isolated launches through the example/helper configurations and local doctor/roundtrip checks; not authenticated end-to-end Claude or Gemini model sessions. |

These are correctness measurements, not new provider-token savings or a
cross-provider efficiency ranking. Inline packing requires transmitting the
**entire text** to `pack`; a short preview alone is not an input saving. Full
`expand` transmits the exact text again. Handles can expire on eviction or
process exit, so keep the original. The optional named-source launcher instead
lets a locally configured file be searched or paged without passing the full
file in the tool request. This may reduce text read for a narrow question, but
an ordinary ready client with equivalent targeted reads must be included as a
control. Include startup, all calls, exact follow-up pages, full required
answers and any host-added overhead in a cost comparison. No savings rate has
been established for Claude or Gemini subscriptions or APIs.

See [host setup](docs/hosts/index.md), [named-source limits](docs/hosts/named-sources.md),
and [privacy boundaries](PRIVACY.md). The benchmarks below exercise the full
local server, Codex integration or independent client-side facilities, not the
restricted portable action set.

## Reproduce the explicit client contracts

The examples in this section are generated, local-only fixtures for the newer source tree (originally measured as an unreleased checkout), not
measurements of the `v1.0.7` tag, typical
sessions, or a service invoice. The fixture files contain only public synthetic
text. The benchmark does not start Codex, contact a model provider, search the
web, inspect session history, or require credentials. Run it from a source checkout using Node.js:

```sh
npm run benchmark:contracts
npm run benchmark:text-rows
npm run benchmark:get-content
npm run benchmark:web:zero-copy
```

The contract command counts UTF-8 bytes in actual newline-framed MCP JSON-RPC
requests and responses, plus explicitly identified canonical JSON views built
in the test client. It includes initialize, initialized notification and tools
list in the startup column; this is an actual local transport measurement, not
model input tokens. The test compares the same information and exact output
requirements against a strong ordinary client. Local source setup, host-owned
permissions, provider prompts, generated model output, latency, caching,
subscription usage and billing are separate or outside its scope. No universal
savings or performance multiplier is claimed.

### Negotiated file pair: two real observations, not one cached read

The pair fixture compares two ordinary `file` calls with one explicitly
negotiated `read_count: 2` call on the same four generated files. Both produce
and verify two exact observations; the strong ordinary client independently
constructs the same shared-text packet and SHA-256 receipts. The direct ordinary
local read alternative is also exercised; its packet is identical, without an
MCP transport claim. All four files are unchanged during the fixture, including
empty and Unicode/CRLF/final-terminator cases. Changed-between-read behavior is
not assigned a savings rate here.

Recorded on Linux, Node.js 24.24.0, using the Unreleased implementation:

| Fixture | Ordinary two-call work bytes | Negotiated one-call work bytes | Equal result packet bytes in both arms |
| --- | ---: | ---: | ---: |
| Short text | 504 | 570 | 300 |
| Unicode and CRLF | 540 | 591 | 316 |
| Empty file | 480 | 555 | 286 |
| Repeated text | 10,260 | 5,546 | 5,178 |
| **Warm work total** | **11,784** | **7,262** | **6,080** |

| Profile | Ordinary startup bytes | Pair startup bytes | Ordinary work + startup | Pair work + startup |
| --- | ---: | ---: | ---: | ---: |
| One warm process, four files | 978 | 1,063 | 12,762 | 8,325 |
| Four independently started processes | 3,912 | 4,252 | 15,694 | 11,514 |

This is an actual reduction in local JSON-RPC frame bytes on the larger repeated
fixture, not a unique final-result representation: three smaller files cost
more, and an ordinary ready client produces the **same** final packet. Separate
startup and owner-provided allowlist configuration matter; the fixture's local
allowlist JSON is 54 UTF-8 bytes per enabled startup, not a provider prompt.
The out-of-allowlist call is rejected (262 work bytes in its isolated control,
not a successful result) and its body is not exposed. The feature is off by
default and requires explicit owner scope and client capability negotiation.
Platforms without the required safe-open flags are skipped, not counted as a
win. The recorded run is Linux; no Windows performance claim is made.

### Optional final-answer tool view: cost when restoration is necessary

The initial plan receives the entire real tool catalogue. The optional client
library changes only the final-answer inventory after an explicit choice,
without modifying the first request, actual result, or required literal. The
ordinary client uses its own equivalent short-inventory implementation. In the
additional-read fixture, full mode can author the next permitted call directly;
short mode issues a real `tools/list` restoration before another permitted data
call. A declined view does not restore or read anything extra.

| Generated case | Full inventory | Ready short view | Guided short view | Independent ordinary ready/guided |
| --- | ---: | ---: | ---: | ---: |
| First result is sufficient: canonical JSON input bytes | 1,355 | 1,121 | 1,199 | 1,121 / 1,199 |
| Separately authorized second read: canonical JSON input bytes | 2,552 | 4,062 | 4,140 | 4,062 / 4,140 |

The complete user literal is unchanged (21 or 23 UTF-8 bytes, respectively).
The first case makes one real data call (264 frame bytes), the second makes two
(530 frame bytes); startup is 978 bytes in every arm. Restoring adds a real
441-byte `tools/list` exchange and a locally constructed full next-plan view.
The canonical JSON views are not requests to a model provider, and the example
does not establish that real model behavior will match a scripted choice. A
small final inventory can help when the result is sufficient, but the
continuation can cost more. The strongest ordinary client has equal behavior
and equal canonical-view bytes. The default catalogue is unchanged.

### Explicit text-row data encoding

`npm run benchmark:text-rows` sends the actual serialized frames to independent
local decoder processes. Both paths emit the same complete UTF-8 literal on
stdout, including tabs, CRLF, combining Unicode and a missing final newline.
The raw baseline is a JSON string; the ordinary ready control independently
chooses the shorter of that raw string and a standard gzip/Base64 packet with
byte count and SHA-256. A second ordinary client invoking the same exported
text-row codec obtains the same frame. Small and unprofitable candidates are
kept as raw text; a corrupted digest is rejected without a decoded output.

| Generated fixture | Raw JSON wire bytes | Text-row frame or raw fallback bytes | Ready ordinary gzip/raw bytes |
| --- | ---: | ---: | ---: |
| Small | 8 | 8 | 8 |
| Empty | 2 | 2 | 2 |
| Repeated rows | 12,292 | 398 | 1,066 |
| Unicode, CRLF, no final newline | 7,288 | 416 | 645 |
| Tabbed rows, CRLF | 2,628 | 324 | 461 |
| High-entropy rows | 5,280 | 5,280 | 3,805 |
| Repeated literal lines | 8,282 | 268 | 281 |
| **All seven fixture transfers** | **35,780** | **6,696** | **6,268** |

All seven decoded outputs are byte-exact (34,789 UTF-8 bytes in total). These
are **data-transfer** bytes including the encoding wrapper and proof. Both
codecs must be decoded to deliver the original text; there is no reduction in
the exact literal shown to a reader after decoding. The text-row codec performs
well on repeated row structure, but the strongest ordinary control is smaller
by 428 bytes over all seven fixtures (and by 565 bytes on the six original
fixtures before adding the tabbed example). The six-fixture subset is not an
additional independent workload. The module is explicitly called by the
client, does not dispatch tools or access files, and does not change default
MCP outputs. No actual model or provider is part of this benchmark.

### Existing reproducible, bounded feature fixtures

The generated `benchmark:get-content` fixture records 142 characters for the
PowerShell-envelope generic projector, 106 for the first native result, and
56 for unchanged replay. The first and repeat recover the exact source; changed
content bypasses replay. Its internal estimates are 37, 25 and 14 tokens,
respectively, not provider observations. The generated 130,888-character input
is not the strongest comparison; the existing projector is the control.

`benchmark:web:zero-copy` uses *generated* `example.test` records, not a live
search: five cases, seven observations, exact archived text and reference
recovery. The first synthetic result is 96,321 characters and the lease is 483
in this run. This only measures the opt-in lease's visible representation of
that synthetic result. It excludes the cost of a real search, setup, exact
follow-up recovery, provider cache state, pricing and answer generation. A
short lease is not a claim about actual search-token consumption.

When reporting your own workload, state which arm was enabled, the exact
request/output contract, setup and follow-ups, all regressions and fallbacks,
and whether the metric is transport bytes, a local token estimate, or actual
provider-reported usage. Do not substitute a weak full-output baseline for a
strong ordinary implementation, or claim savings from a proof, cached path, or
omitted required output. The locally generated A/B examples in this section are the only new
Unreleased performance examples asserted here. The portable compatibility
checks above demonstrate behavior, not performance. Full representative clean
receipts are in `bench/public-contract-results.json` and
`bench/public-text-rows-results.json`; run the commands again for your own checkout.

## Archived benchmark record (previous implementations and configurations)

The original records below are retained for historical context and regression
reference. They were measured at different times, under different feature
configurations, or as explicitly simulated workloads. They are not refreshed
Unreleased default results, a coherent same-task cross-product comparison, or a
universal performance promise. Some older captures depend on private local
history or provider-specific conditions not distributed with this repository;
those historical numbers are not substantiated by the public fixture above.
For a clean full-server/client-contract performance reproduction, use the four
`benchmark:*` commands above rather than a history- or provider-dependent
benchmark. Use the portable test command for the restricted MCP profiles. History access and provider calls
require their own explicit authorization and are not part of this local public
benchmark. No combined percentage is computed from the archived rows.


Capsule's public release line begins at **1.0.0**. Benchmark commands and result
files below use capability-based names and do not encode product releases.

### Structural change and edit payload A/B

A real unified-diff fixture from `openai/codex`
(`main~1...main.patch`) contained **6,735 characters and 1,983 estimated
tokens**. The structural change-summary contained **269 characters and 97
estimated tokens**, a **96.01% character reduction** and **95.11% estimated
token reduction**. All five old/new hunk ranges were preserved, and the
complete patch remained recoverable from its exact capsule.

This row measures one valid unified-diff projection. It is scenario-specific:
it is not an all-task, provider-cache, hidden-reasoning, subscription-limit, or
billing saving. Small, malformed, explicitly verbatim, or token-negative
results can take another path or pass through.

A synthetic edit-payload fixture replaced one region in a generated 180-line
function. Serializing the legacy old-plus-new replacement required **11,818
characters**; referencing an existing exact file capsule with
`["l",start,end,text]` required **99 characters**, a **99.16% payload-character
reduction**. This measures only the serialized edit instruction. It excludes
the baseline read/capsule creation, tool envelopes, model reasoning, provider
input, and the frequency with which such edits occur.

The line-edit path refuses stale or wrong-path baselines, overlapping ranges,
and mixed line/text operations before any file write, and preserves BOM/CRLF.
Windows `.cmd`, `.bat`, and `.ps1` execution planning and cache-incident
classification are correctness/diagnostic changes; no direct savings are
attributed to them here. The labels `post-compaction-cache-miss` and
`request-input-shrank` describe heuristic timing/counter correlations only;
they cannot prove a provider-side cause or prompt-prefix mutation.

### Additional bounded-projection A/B rows

A captured structured-web result fell from **34,287 to 3,578 characters
(89.56%)** while remaining valid JSON; all **62/62** URL and web-reference tokens
were retained, and the full result was archived for exact recovery. Two generic
JSON fixtures fell from **5,597 to 1,342 characters (76.02%)** and from **6,068
to 1,330 (78.08%)**. These are result- and budget-specific output projections,
not whole-task or universal savings rates.

The protected session-log path was tested with a synthetic self-ingestion case:
model-visible exposure fell from **441,299 characters / about 73,880 estimated
tokens** to **1,891 / about 686**, reductions of **99.571%** and **99.071%** on
that fixture. No raw transcript marker leaked and no raw capsule was created.
The default protected audit ceiling is **256 MiB**; a larger session log returns
bounded metadata without opening or archiving the log. Session logs can contain
prompts, tool data, and secrets, so explicit literal access must be treated as a
security-sensitive action; the guard is not a general secret detector.

The capability-routing plan estimated **20,568 characters / about 5,142 tokens**
of static skill metadata avoided per request and a **1,319-character / about
330-token** dynamic anchor, for a net estimate of about **4,812 tokens per
request**. This is a configuration-size estimator, not provider telemetry or a
billing measurement. Refresh also prevented a small duplicate block from being
re-added; that is duplicate prevention against a measured baseline, not a
current realized saving.

The layered-memory A/B fixture compares all scoped memory text (A) with a
query-conditioned L0–L3 loadout (B). At `max_chars` 600/1,200/2,400, the
fixture fell from **6,981** characters to **600/1,200/2,400**, or **91.41% /
82.81% / 65.62%** character reduction, with duplicate suppression and lane
budgets enabled. Reproduce it with `npm run benchmark:memory`. These are
bounded fixture measurements; they are not provider billing, hidden
reasoning, cache, or universal task savings.

The same fixture now also measures a scoped local loadout binding:
tags and strict project scope are applied before ranking, so unrelated assets
never become candidates. This is a relevance/isolation optimization, not a
claim that every workload will improve by the same percentage; it remains
deterministic and keeps exact recovery available through `get`.

It also measures opt-in `strategy:"bootstrap"`: profile/scenario records are
used as a short context bootstrap, and fact/trace records are considered only
when that stage has no match. The fallback is deterministic and exact recovery
is still tested; this is context exposure, not hidden reasoning or billing.

The Windows environment A/B fixture compares a repeated PATH/Python/launcher
discovery transcript with one cached environment lease. Reproduce it with
`npm run benchmark:environment`. It measures setup-friction context only; it
does not establish that Windows universally consumes more tokens than macOS or
Linux, and it does not measure provider billing or hidden reasoning. In the
current Windows run, one representative discovery fell from **1,631 to 288
characters (82.34%)**; ten repeats fell from **16,310 to 2,871 (82.40%)**.
The first snapshot used 21 local probes and a cached repeat used **0**.

The verifier serializer was measured on deterministic
frequent-run fixtures. A 1,200-row successful test transcript fell from
**27,828 to 117 characters (99.58%)** while retaining suite/test/time
aggregates. A 900-row failing transcript fell from **24,378 to 251 characters
(98.97%)**, retaining the failure neighborhood and aggregate counts while
dropping unrelated `PASS` rows. These are output-projection fixtures only; the
exact raw result remains in a Capsule and no provider-wire or hidden-reasoning
saving is inferred.

### Quota-aware progress and stale-state controls

The following controller measurements address limits that raw compression alone
cannot solve: generated output/reasoning can dominate credits, long threads can
re-read state after compaction, and stale resolved state can re-enter a
continuation. Third-party reports are not treated as product measurements.

The quota-aware controller prices each turn with provider-reported uncached input, discounted cached input, and six-times-weighted generated tokens, then relates that cost to mutation, verification, tool, and completion receipts. It stores no raw prompt or final response. An expensive low-progress turn causes one bounded next-turn policy targeted at its dominant component; efficient verified work remains silent.

The stale-state controller makes invalidation explicit. Verified/resolved prompt fingerprints and superseded generational roots become bounded tombstones in the PreCompact live graph. A matching unchanged-epoch repeat receives a compact anti-memory receipt instead of silently reopening finished exploration. Tombstones are exact-recoverable with the generation capsule and cannot delete current positive state.

`npm run benchmark:qpx:write` exercises ten synthetic frequent verified-repeat continuations and ten changed-epoch neutral controls. Policy and neutral oracles pass **10/10 + 10/10**. On the eligible repeated-state context only, exposure falls from **5,146 to 770 estimated tokens: 85.04%**. This is a synthetic activation measurement, not a workload frequency, hidden-reasoning, cache, limit, or billing percentage. Low-progress brakes add a bounded instruction and are deliberately excluded from the direct-savings row.

No universal provider-billing percentage is claimed. The controller changes future behavior, so executable safety/activation tests and post-install live receipts are reported separately from deterministic context-exposure benchmarks. Full rows are in `bench/quota-progress-exchange-results.json`.

### Intent routing and synthetic regression controls

A bounded synthetic audit checks that weak single-word matches abstain while explicit modality and ownership signals still route correctly. Public receipts use aggregate outcomes and synthetic case identifiers; they do not copy local prompts, session events, skill names, or catalog paths.

The root cause was not semantic model judgment: a bag-of-words shortcut allowed a
rare name term to anchor an arbitrarily long query. Generic catalog language and
internal prerequisites were indexed as ordinary positive words, so an unrelated
deliverable or modality could still receive a high score. The benchmark now uses
small synthetic catalogs and explicit negative controls so abstention quality is
measured without publishing catalog details.

The intent router removes the multi-term single-word shortcut,
recognizes explicit modality and ownership signals, and accepts the canonical
`query` field. The generated routing instruction requires a conservative
literal paraphrase instead of an embellished inferred intent.

`npm run benchmark:router-quality:write` runs eight bounded negative controls
and five explicit positive controls. The receipt reports aggregate outcomes and
skips a positive case when its optional specialist is not installed; it never
publishes catalog names or paths. The companion skill-routing benchmark follows
the same rule. These are routing-quality measurements, not provider billing or
universal task savings.

### Terminal output exactness audit

The terminal exactness audit found and fixed two correctness defects in the preceding implementation: the prior terminal projection normalized timestamps and durations before cross-command hashing, so a material change such as `100ms -> 10s` could disappear from the visible projection; and mixed size/duration columns were ordered by their bare number, so `2MB..900KB` could be reported backwards. It also corrected hidden-line counters, reserved visible budget for critical/new evidence, added literal bypass for benchmark/performance/raw/full/verbatim shell requests, and unified native matching for shell, Bash/sh/zsh/fish, PowerShell/pwsh, cmd, terminal, exec, local-shell, and write-stdin tool names.

`npm run benchmark:terminal-real:write` executes read-only commands against this actual checkout and feeds their complete shell envelopes through the real `node scripts/hook.cjs posttooluse` stdin/stdout process. It includes first-seen listings and hashes, a warm partial-overlap pair, source search, focused and full tests, hook/plugin status, runtime/npm output, a real failed command, and literal performance/verbatim negative controls. All **15/15** wire, exact-recovery, critical-evidence, and passthrough oracles pass. In the recorded 2026-07-28 run, the terminal deduplication layer activates on four cases and reduces exact `o200k_base` model-visible output from **2,712 to 545 tokens: 79.90%**. The complete existing shell pipeline, including non-terminal exact compressors and control-envelope removal, reduces **16,713 to 4,415 tokens: 73.58%** across all fifteen cases. The latter is not attributable to the terminal deduplication layer alone; small run-to-run token variation is possible because real wall times and content-addressed capsule IDs are part of the wire payload.

`npm run benchmark:terminal-fuzz:write` runs 320 deterministic property cases covering structured, Unicode, critical-safe, critical-heavy, unstructured, failed, literal, and warm semantic-change outputs. All **320/320** pass; 160 activate; exact `o200k_base` token regressions, false activations, and missed expected activations are all **0**. Activated synthetic stress output falls from **566,744 to 28,117 tokens: 95.04%**. This is a robustness result, not a real-usage percentage.

The original activation fixtures remain useful only as upper-bound feature tests. Re-measured under the corrected implementation, first-seen synthetic output falls from **34,694 to 1,358 tokens: 96.09%**, and the synthetic four-command chain falls from **57,932 to 2,188: 96.22%**. Full reports are in `bench/terminal-real-wire-results.json`, `bench/terminal-pareto-fuzz-results.json`, `bench/terminal-lattice-results.json`, and `bench/terminal-genome-results.json`.

These measurements cover model-visible local hook output, not hidden prompts, hidden reasoning, provider caching, subscription quota accounting, or billing. Short, unstructured, failed, literal-evidence, critical-heavy, and token-negative results intentionally pass through.

### Get-Content native file fast path A/B

`npm run benchmark:get-content` compares a plain `Get-Content` command passed
through the PowerShell stdout envelope and generic projector with Capsule's
safe local file path. The parser accepts only one literal UTF-8 file and
rejects pipelines, wildcards, variables, waits, range switches, and unknown
flags. In the current fixture, first-read output fell from **142 to 106
characters (25.35% below the existing projector)** while preserving the exact
capsule; unchanged replay fell to **56 characters (60.56% below the baseline)**
and changed content bypassed replay. Against the raw 130,888-character file,
first/repeat exposure fell **99.92% / 99.96%**. These are local
model-visible character/token proxies, not provider billing or hidden reasoning.

#### Bounded Get-Content replay A/B

`npm run benchmark:get-content:history` can scan a caller-selected bounded
local replay set, extracts only safe `Get-Content`/`gc` command shapes, and
replays them against files that still exist. The default receipt contains only
aggregate counts, hashes, and character/token totals; it never publishes
session roots, commands, queries, or transcript text. In the recorded bounded
replay, the native path preserved **352/352 exact recoveries**, produced **0
regressions**, and used the generic projector as a monotonic fallback for 78
cases.

Across replayable calls plus those conservative fallbacks, model-visible
characters fell from **881,070 to 132,705 (84.94%)** and the local token
estimate fell from **315,357 to 42,120 (86.64%)**. First reads (229 calls,
including fallbacks) saved **82.96% characters / 85.27% tokens**; unchanged
replays (201 calls) saved **93.32% / 94.21%**. Against the raw file payload,
the corresponding reductions were **96.34% characters / 96.15% tokens**.

This is a replay proxy, not provider billing, hidden reasoning, or subscription
quota telemetry. Files changed or deleted since the source capture are counted
as non-replayable. Increase or bound the scan explicitly with
`CAPSULE_HISTORY_MAX_BYTES`; the default is 2 GB to keep an audit local and
predictable.

### Synthetic terminal-family activation A/B

The first synthetic terminal-family fixture repeats one generated line grammar under ten shell-family labels; it is synthetic activation evidence, not ten independently captured shell formats. Under the corrected implementation, all **10/10** cases activate and pass, and exact `o200k_base` output falls from **34,694 to 1,358 tokens: 96.09% saved**.

The cross-command terminal fixture likewise uses generated shared boilerplate. Across ten labels and four commands each, all **10/10** family oracles pass and output falls from **57,932 to 2,188 tokens: 96.22% saved**. These are synthetic upper-bound feature results.

### Cross-command terminal deduplication A/B

The cross-command terminal benchmark runs ten shell families with four different successful commands per family. It preserves the first output, then removes task-visible semantic lines already carried by earlier commands while retaining every new line and an exact capsule. The selector is command-name independent and Pareto-bypasses small, unique, failed, or token-negative output. Full measured results are in bench/terminal-genome-results.json.

### Bounded status polling A/B

`npm run benchmark:zero-poll:write` measures 15 warm-state status-wait scenarios: GitHub Actions, Kubernetes, and a Git worktree at 8K, 32K, 96K, 160K, and 240K context sizes. Arm A returns five successive status observations through five model re-entries. Arm B recognizes the second unchanged observation, coalesces four bounded local observations in the native shell wrapper, and returns only when the semantic state changes.

All terminal-state oracles pass (**15/15**) and every local observation remains exactly capsule-recoverable. Model re-entries fall from 5 to 1 (**80%**) and exact `o200k_base` post-tool input exposure falls **79.99% on average**. The aggregate result payload itself falls **14.70%**. A cold status call is byte-preserving; the benchmark uses deterministic command executors so that both arms see the same state sequence.

This is a warm repeated-poll result, not an all-task or billing percentage. Cold calls, non-status commands, contexts below the activation floor, mutations, composed shell commands, failures, cache pricing, hidden reasoning, and the probability that polling would continue for the full horizon are excluded. In production, the horizon is context-priced from 10 to 45 seconds, capped at 55 seconds; local Git/path/tail candidates use filesystem events where the platform supports recursive watching and interval fallback elsewhere.

### Real Codex hook-wire A/B

`npm run benchmark:hook-contract:write` compares isolated control and treatment
runs from the same hook-contract fixture. It covers 90 eligible and 90 negative
controls and uses exact `o200k_base` input-token accounting. The treatment uses
Codex's supported `PostToolUse` replacement contract; the control returns the
original tool result.

Across 90 eligible cases, model-visible payloads fell from **394,080 to 13,731 tokens: 96.52% saved**. Across all 180 cases, including 90 deliberately untouched controls, they fell from **434,596 to 54,247: 87.52% saved**. The three eligible-family results are **99.65%** for large hook-contract outputs, **78.68%** for exact quiet poll repeats, and **55.62% incremental** for structured `.codex/sessions` projection compared with the existing generic transcript shield. All 90 negative controls have **0 token change and 0 false positives**; all 180 treatment quality oracles pass. Full results are in `bench/hook-contract-results.json`.

These are feature-activation task-set results, not a universal usage percentage. Fixed prompts, hidden reasoning, provider cache/billing, host compaction envelopes, short novel outputs, failures, terminal polls, and explicit full-output requests are excluded or intentionally pass through. Local live telemetry is therefore reported separately and is expected to be lower.

#### Limit of the historical simulation

The historical rows below model an older compressor delivery path. Their
**97.76% eligible** and **56.95% mixed** reductions are simulation/projection
figures, not verified live Codex delivery. They remain useful regression data;
the contract-valid hook-wire A/B above is the shipped result.

### Historical simulated round-trip A/B

`npm run benchmark:roundtrip-contract:write` compares a disabled-policy arm
with a treatment arm on the same deterministic fixture. Exact input-token counts
use `o200k_base` rather than a character approximation.

The direct corpus has 90 eligible and 90 negative-control tasks, with 30+30 cases each for successful exec control envelopes, normal-pressure oversized-output circuits, and subagent fork exposure. On the 90 activated cases, exact input-token exposure fell from **4,363,296 to 97,541: 97.76% saved**. On the mixed 180-case corpus—including all deliberately untouched failures, live/timing outputs, bounded/history-dependent forks, and below-threshold payloads—exposure fell from **7,489,644 to 3,224,084: 56.95% saved**.

Per eligible family, exact-token savings are **52.56%** for redundant successful exec envelopes, **97.82%** for oversized high-entropy output, and **94.67%** for self-contained subagent fork exposure. Oversized-output exact recovery is **100%**. All 90 negative controls are byte-preserving passthroughs, with **0 false positives**.

The read/plan sequence fuse and cache-aware round-trip tax use 30 positive and 30
negative detection cases each. Detection is **100%**, false positives are **0**,
and cache-tax duplicate suppression plus changed-sample re-detection are **100%**.
These warnings are not counted as direct savings because a warning alone does not
prove that a future model/tool call was avoided; provider caching, billing,
hidden prompts, output tokens, latency, and image tokens remain outside this
benchmark.

The historical suite passed **107/107** tests. Full rows and gates are in `bench/roundtrip-contract-results.json`; they do not prove host delivery.

### Wrong-route, repeated-failure, and plan-loop A/B

`npm run benchmark:guardrails:write` compares the baseline with the guarded
treatment on nine bounded synthetic intents: control-plane negatives,
modality/name-collision negatives, direct-skill negatives, and positive
security controls. The current portable receipt reports **100%** routing
correctness for the cases available in the active catalog. The public receipt
keeps only case IDs, correctness booleans, and aggregate character counts; it
does not publish prompts or internal skill names.

On this checkout the repeated-failure and plan controls are byte-neutral in both
arms, so the measured saving is **0%**. This is an explicit non-regression
result, not a failed claim hidden behind an older receipt. Changed evidence
remains unsuppressed and exact recovery remains available. Optional specialists
that are not installed are skipped rather than counted as failures.

The complete executable regression suite passes **102/102** tests.

### Delta replay and self-overhead A/B

`node bench/delta_control_ab.cjs --sessions 120 --limit 100 --write
bench/delta-control-results.json --summary` accepts a caller-selected bounded
local replay. Its public-safe receipt stores only aggregate sizes, tool classes,
booleans, and exact-recovery results; it does not publish session roots,
commands, queries, or output text. Any local replay is a counterfactual duplicate
test, not a claim that every task repeats the same data.

The changed-output arm paired only actual outputs whose tool name and serialized input were identical. Across 100 pairs, the conservative selector activated delta replay on 8 high-overlap pairs. Those activated pairs fell from 60,884 to 2,748 characters: **95.49%**, with **8/8 exact current-output capsules**. Across all 100 changed pairs—including 92 safe passthroughs—the weighted reduction was **1.62%** and exact recovery was **100/100**. Errors, low-overlap results, and commands containing mutation/send/install/deploy verbs do not use delta replay.

Control notices are now self-describing compact tags, so a transformed result no longer repeats its capsule explanation in `additionalContext`. Reasoning-governor thresholds adapt from 512/1,536 in normal mode to 384/1,024 high, 256/640 critical, and 128/384 emergency. These are deterministic activation thresholds, not a standalone claim about model reasoning tokens saved.

The full executable suite passes **99/99** tests.

### Adaptive scheduling and loop A/B

These controls use bounded fixture inputs and report scheduling/context effects,
not user-session history.

`npm run benchmark:adaptive:write -- --summary` replays 46 bounded non-media
fixtures. Treatment reduced model-visible characters from **498,095 to
388,292: 22.04%** overall. All 34 normal-pressure samples were byte-for-byte
neutral. The 12 critical-pressure samples fell from **118,089 to 8,286
characters: 92.98%**, with **12/12 exact SHA-256 + capsule recovery paths**.

`npm run benchmark:loop:write` replays 20 bounded 3,000–4,999-character read
fixtures after a simulated compaction. Baseline re-exposed 80,290 characters;
treatment exposed 3,700 including its capsule dictionary: **95.39%**,
approximately **19,148 text-token equivalents**, with **20/20 exact recovery**.

The same benchmark inspected 100 deterministic wait fixtures without copying
prompts or outputs. Treatment raised 99 short waits to a 60-second floor. Under
a periodic-poll counterfactual, this reduces possible polling cadence
**85.75%**. This is a scheduling-rate model, not a token, credit, latency, or
billing claim; event-driven completion can return earlier.

The full executable suite passes **96/96** tests. These additions target abrupt tool-output overflow, rate-limit-aware conservation, repeated post-compaction rereads, quiet polling, and no-progress analysis loops. They do not claim positive savings when normal passthrough is safer.

### Adaptive context-pressure A/B

These controls use bounded fixture inputs and report context-pressure effects,
not user-session history.

`npm run benchmark:adaptive:write -- --summary` replays 46 bounded non-media
fixtures. The public receipt stores only sample metadata, output sizes,
pressure modes, and recovery booleans; it does not copy tool content or session
identifiers. Normal-pressure cases were unchanged: **0% saving and 0%
regression across 34 samples**. Critical-pressure cases fell from **65,621 to
48,461 visible characters: 26.15%**. Retained-image emergency cases fell from
**76,218 to 68,808: 9.72%**. Across all modes the weighted saving was **4.71%**,
or approximately **6,143 text-token equivalents**, and every transformed
sample retained an exact capsule recovery path.

The adopted critical compaction policy uses an <=850-character field map and <=400-token summary target. A real-model AB/BA run retained **16/16 critical facts in both arms**. Provider-reported output fell from **1,253 to 707 tokens: 43.58%**, and local prompt-plus-output fell **2.05%**. The whole-call counter worsened 1.72% because cache exposure differed, and reasoning output rose from 106 to 233; therefore this run is evidence for shorter visible continuation output, not a claim of reasoning-token or billing savings. The deterministic cognition benchmarks remain the evidence for reasoning offload.

These workload-specific results are not universal. The selector deliberately returns exact passthrough under normal pressure or when safe compaction cannot beat the source.

### Recent-task and real-model A/B

Measured on 2026-07-27 with `tiktoken==0.12.0` and GPT-5's `o200k_base` encoding.

#### Recent-task control-plane savings

`npm run benchmark:recent:write` compares the baseline with treatment on five
bounded task fixtures without reading prompt content into the model. Counting
the route response plus required skill reads, exposure fell from **42,032 to
585 characters: 98.61%** (approximately **10,362 text tokens avoided**). The
direct route-response reduction alone is smaller; the 98.61% figure includes
prevented follow-on skill reads.

Across four bounded continuation fixtures containing 86 automatic compactions,
default serialized `insight {compaction:true}` output fell from **23,681 to
4,968 characters: 79.02%** by retaining aggregates and the latest event
instead of replaying every row. Exact bounded rows remain available with
`compaction_events:true`. Across five bounded continuation fixtures, the field-budgeted
`PreCompact` map fell from **5,581 to 3,992 characters: 28.47%** while
protecting goal, state, file, and capsule fields from one another.

The adopted real-model AB/BA run used two bounded continuation fixtures. Both arms retained **16/16 critical facts**. The direct <=600-token/no-re-derivation map reduced output from **1,559 to 604 tokens: 61.26%**, reasoning output from **218 to 93: 57.34%**, and local prompt-plus-output from **11,965 to 11,327 tokens: 5.33%**. The provider's whole-call counter fell **28.44%** in this run, but cache exposure differed substantially, so the output, reasoning, and local incremental comparisons are the stronger evidence. Earlier variants that increased unobservable counters are excluded from the reported result.

Assigned credentials and bearer values remain redacted, but ordinary prose such as `Capsule` and `reasoning-token growth` is no longer corrupted. The new tests cover emitted output, automatic memory, and reusable cognition kernels.

These are workload-specific A/B results, not universal provider-billing claims. Image tokens, latency, provider caching, and hidden automatic-compactor generation are excluded from local character estimates.

#### Compaction continuation A/B

The `PreCompact` flight recorder emits a secret-redacted continuation map
capped at 1,600 characters, keeps the latest task objective, and requests a
summary of at most 900 tokens. In a bounded AB/BA continuation fixture both
arms retained every tested critical fact (**2/2 tasks; 16/16 facts**). Summary
output fell from **1,666 to 899 tokens: 46.04%**; reasoning output fell from
**245 to 134 tokens**. After the exact local prompt cost is included,
prompt-plus-output fell from **12,072 to 11,596 tokens: 3.94%**.

These figures are explicit compaction microbenchmarks, not a claim about hidden
compactor generation, provider billing, or every live task.


Large read-only evidence now survives compaction only when an exact content-addressed capsule exists. Against the preceding ordinary post-compaction reprocessing behavior, three 64 KiB/256 KiB/1 MiB cases fell from **1,739 to 555 model-visible characters: 68.09%**. Treatment accounting includes both the `PreCompact` capsule dictionary and later replay reference. Changed large evidence and uncapsuled small evidence remained full; all safety controls passed.

The 46.04%, 3.94%, and 68.09% figures apply to these explicit compaction
microbenchmarks, not every task. Base system, developer, and user material can
remain outside a plugin hook's control; live deployments must be measured
separately.

| Deployment simulation | A tokens | B tokens | Weighted saving | Regressions |
|---|---:|---:|---:|---:|
| Selective unified engine | 2,738,787 | 185,734 | **93.22%** | **0 / 48** |
| Selective engine plus implicit skill body | 2,738,787 | 194,444 | **92.90%** | **0 / 48** |
| Tool schema forcibly charged on every task | 2,738,787 | 189,210 | 93.09% | 22 / 48 |
| Schema and skill forcibly charged on every task | 2,738,787 | 205,290 | 92.50% | 22 / 48 |

The deployed selector saved tokens on 26 tasks and routed 22 tiny, non-applicable, or unsafe-to-compress tasks unchanged. That produced **100% task-level non-regression** and zero deterministic evidence failures. Positive-task savings ranged from 50.60% to 99.92%; transformed tasks saved **99.69%** in aggregate.

### Skill catalog routing A/B

`npm run benchmark:skills` compares the active direct-skill catalog with one
compact route result using `o200k_base`. Arm A exposed all metadata on every
task; Arm B exposed one compact route result. Across 15 bounded intent classes,
the expected specialist appeared in the top three **15/15 times**. Generated
receipts omit catalog names, descriptions, paths, and query text.

The marginal weighted saving was **98.57%**. A multi-term relevance floor also returns no match when only a weak ambiguous term overlaps, preventing irrelevant skill text from entering context. Selected `SKILL.md` bodies cancel from both arms; `.system` and plugin skills are excluded and remain directly available. Apply/restore is explicit, same-volume, conflict-safe, rollback-protected, and retains whole skill folders in a reversible vault.

### Real-model reasoning A/B

`npm run benchmark:reasoning:model` ran seven symbolic tasks through separate ephemeral, read-only `codex exec` sessions. Arm A solved exact cover, DAG scheduling, weighted choice, diagnostic information gain, exact assignment, exact knapsack, and shortest path inside model generation. Arm B received the deterministic result plus its input SHA-256 certificate and was told not to recompute. AB/BA order alternated.

Both arms were correct on **7/7** tasks. Provider-reported `reasoning_output_tokens` fell from **1,037 to 8: 99.23%**. Total output fell from **1,179 to 140 tokens**. The assignment baseline already used zero reasoning tokens, so that task was neutral rather than a claimed win. This is a small real-model sample with one repetition, not a universal rate; raw rows are retained in `bench/reasoning-model-results.json`.

The deterministic companion benchmark moved **626,404 symbolic search states** outside generation across seven fixtures, returned 2,732 model-visible characters, passed **7/7** known optima, added zero hook context to **10/10** trivial prompts, and detected **7/7** branch-heavy prompts. Search states are not equated to provider tokens.

### Reasoning budget guard

At each user prompt, the reasoning budget guard snapshots the cumulative provider-recorded reasoning counter for that Codex session. Pre/post-tool boundaries read only later `token_count` records and emit at most one warning at 512 reasoning tokens and one brake at 1,536 by default. The brake asks the model to finish the minimum verified path instead of opening new branches. Tests cover exact baseline/delta parsing, warning and brake transitions, duplicate suppression, hook delivery, and status reporting.

The guard does not inspect prompts, responses, hidden reasoning, or tool content. It cannot retract reasoning already spent before the first tool boundary, so no standalone percentage is attributed to it. Its value is feedback control across multi-step tool-using turns; the 99.23% figure above belongs specifically to deterministic cognitive certificates, not to this guard.

### Corpus

The 48 deterministic tasks cover:

- tiny reasoning, writing, media, and structured artifacts where the engine must stay out;
- threshold boundaries, low-token-density counterexamples, high entropy, Unicode, minified data, JSON, logs, source, HTML snapshots, and command output;
- test/build failures, multi-island evidence, semantic distractors, complete-file edits, changed and unchanged reruns;
- persistent first/repeat search, fetch-and-index retrieval, and durable session-memory recall.
- a synthetic root-plus-12-child Codex history where the metadata-only fan-out audit saved **99.51%** while proving that prompt/tool content stayed unread.

Each task retains expected literal evidence. Complete-content routes are decoded and compared byte-for-byte. Full task rows and source hashes are in `bench/unified-results.json`. The executable suite separately validates Porter/trigram search, typo correction, staleness, batch inline queries, TTL fetch caching, multi-language execution, local filters/gain, hooks, and MCP discovery.

### Visual replay A/B

`npm run benchmark:media` sends five byte-identical `view_image` results at each of three serialized payload sizes: 64 KiB, 256 KiB, and 1 MiB. A sends all five full media envelopes; B sends the first full envelope and four compact references.

The weighted five-view sequence saving was **79.95% of serialized media-envelope characters**. The second-and-later duplicates individually saved **99.59% to 99.97%**. All safety checks passed: the first view, a changed result, a new user turn, and a `high`-to-`original` detail escalation remained full.

This microbenchmark does not estimate provider image tokens, billing, latency, or visual quality. Its percentage applies only when an exact replay occurs; a task with no byte-identical visual replay receives **0% from this feature**.

#### Experimental lossless media lease

`npm run benchmark:media:zero-copy` enables the explicit `CAPSULE_MEDIA_ZERO_COPY=1`
lane. It replaces the model-visible image envelope with a content-addressed
lease while retaining the original serialized payload byte-for-byte in the
local Capsule state. The first image, final image, repeated image, new-turn
image, and detail escalation each measured **99.82% envelope-character saving**
with exact SHA-256 recovery. This is an exact-recovery/envelope measurement,
not a claim about provider image-token billing; recover `exact_path` before
visual inspection. The normal hook remains conservative unless this lane is
explicitly enabled.

### Model-I/O boundary A/B

`npm run benchmark:io` exercises eight deterministic hook/schema scenarios; the recorded run reports `safety_pass: true`. Five identical read-only results saved **99.73% to 99.98%** of exposed characters across 64 KiB, 256 KiB, and 1 MiB payloads. Reloading identical 256 KiB evidence across two user turns and different read-only tools saved **99.97%**. Progressive exact expansion saved **59.35%** against the former 6,000-character page while returning a continuation cursor.

A task-history fixture containing a 480,553-character tool argument/result saved **99.94%** while retaining the user request and final decision. A synthetic 20-turn self-contained subagent fork saved **99.04%** by retaining no inherited turns for this independent task. The current MCP contract is **495 characters** with all 33 actions.

The history and repeated-read rows measure actual hook replacements. The subagent row is a controlled context fixture, not provider telemetry. Changed evidence, mutating tools, new user turns, explicit task-output requests, and history-dependent forks are safety controls.

### What the percentage means

A is the prompt plus full raw evidence. B is the same prompt plus the selected Capsule result and measured MCP schema/server-instruction cost when a transform is emitted.

This is input-context exposure, not provider billing or end-to-end answer quality. It excludes generated-answer tokens, model correctness, tool-call envelope fields, provider caching, latency, CPU, and storage I/O. Persistent-search cases compare reloading a corpus with querying a previously built local index.

The forced-eager rows are sensitivity tests, not the deployment policy: repeatedly charging a nonzero schema against every tiny task creates local regressions. The installed selector avoids that route and returns exact passthrough for those cases.

### Refactor proof packet A/B

`npm run benchmark:refactor` compares the ordinary project evidence packet with
the delta-first `operation:refactor` path. The latter exposes symbol spans,
hashes, dependency/importer edges, impacted tests, and one exact manifest rather
than repeating selected file bodies; its warm scan reuses unchanged mtime/size
metadata and reports `hashed=0`. The result is target-specific input exposure,
not a universal provider-token or billing claim.

### Refactor integrity and release verification

The refactor consolidates repeated local-state primitives into
`mcp/storage.cjs`. The shared writer uses a same-directory temporary file with
a unique suffix, exclusive creation, rename-on-success, and cleanup on every
failure path. JSON readers retain each lane's previous malformed-cache policy:
optional caches cold-start, while required state can still surface corruption.
This is a correctness and maintainability change; it is not counted as direct
token savings.

Run `npm run verify` to execute all Node tests, the source-integrity audit, the
portable public-readiness audit, and the public documentation/link audit. The
storage regression cases cover integer bounds, deterministic SHA-256 hashes,
parent-directory creation, malformed JSON policy, and temporary-file cleanup.
The suite does not claim that local atomic writes alter provider billing,
hidden reasoning, or subscription limits.

### Historical reproduction commands (not the clean public reproduction)

```powershell
python bench/ab_benchmark.py --cases unified_cases.cjs --write bench/unified-results.json --summary
node bench/io_surface_benchmark.cjs --write bench/io-surface-results.json
python bench/skill_router_benchmark.py --write bench/skill-router-results.json
node bench/cognition_benchmark.cjs --write bench/cognition-results.json
node bench/reasoning_model_ab.cjs --write bench/reasoning-model-results.json
node bench/compaction_replay_benchmark.cjs --write bench/compaction-replay-results.json
node bench/compaction_model_ab.cjs --write bench/compaction-model-results-v2.json
node bench/recent_task_ab.cjs --write bench/recent-task-results.json
node bench/adaptive_pressure_ab.cjs --write bench/adaptive-pressure-results-v2.json --summary
node bench/loop_runway_ab.cjs --write bench/loop-runway-results.json --summary
```
