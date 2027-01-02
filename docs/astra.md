# GPT-6 Astra settings in Codex

Use this guide if you already use this model with the full Codex plugin and want to understand Capsule's local estimates. You can install Capsule without changing models.

The [text-only setups](hosts/index.md) leave Codex settings alone. Their results do not use the pricing assumptions on this page.

## Reading daily savings

Use `stats` for the local MCP ledger and `gain` with `detail=true` for command
history. These views overlap. Keep them separate. A proposed hook replacement
is excluded by default until the client transcript confirms it. A confirmed
raw result earns zero savings. Client delivery alone cannot prove what reached
a model. When a request ID and input usage are both available,
`observed_input_tokens` reports total, cached and uncached input independently.
Recovery responses cost context and are counted in `transport.recovery_chars`.

On Codex, T3 Code, Claude Code and Antigravity, a successful generic text
command can return a first line beginning with `Capsule ` followed by JSON
metadata. The remaining text is the output. Clients expecting the previous
encoding can set request metadata `"capsule/plain": false`. Clients that
support receipts may send `"capsule/receipts": true` and return the previous
`_meta["capsule/delivery"]` as `_meta["capsule/received"]` on their next call.

For a marker like `⟦same cap_… lines 12-19⟧`, use `expand` with that
`capsule_id`, `start_line` and `end_line`. Use `mode=exact-utf8` for original
bytes. A `fragment` or `source_incomplete` label means the upstream tool already
cut its output. Only the received fragment is recoverable. A line range
header preserves consecutive numbers and their separator. A label such as
`@@1` stands for the path printed at the top of that response.

Capsule compares rendered sizes with a verified local o200k_base cache if
available and uses an estimate otherwise. No tokenizer download is required.
Set `CAPSULE_DAILY=0` to disable these additional text transformations.

Capsule recognizes `gpt-6-astra` without changing the selected Codex model or
reasoning effort. Hooks prefer explicit model metadata, then the current task's
latest complete `turn_context` record in a bounded 64 KiB transcript tail, then
`CAPSULE_MODEL`. When no transcript path is supplied, the top-level model in
`$CODEX_HOME/config.toml` (or `~/.codex/config.toml`) provides a fallback. File
lookups are cached by metadata. An unreadable or inconclusive transcript never
borrows another task's configured model. If the host omits model metadata, set
`CAPSULE_MODEL` for its Capsule process. Unknown models retain the existing policy.

The Astra preset reduces automatic text budgets by 25%, with lower bounds for
usable evidence. Existing context-pressure policies still use provider telemetry;
Capsule does not guess Astra's context window. Explicit detail requests keep their
answer budget, and exact-output requests and recovery remain supported. Set
`CAPSULE_MODEL_PROFILE=0` to disable this preset. This switch does not disable
Capsule's existing compression or change the host model.

## Reading the dollar estimate

Use `gain` for a short report on first responses and `gain` with
`detail: true` for breakdowns. `stats` includes the MCP responses and
follow-up costs. These views overlap, so never add them together. Use
`current_session: true` for the current conversation or connection.
Previous records without an identity remain in the all-session report.
Local discovery and indexing scans earn no token credit. A masked baseline
is counted separately when the original length is unavailable.

The top-level dollar estimate is a single-model comparison. In a detailed
report, `accounting.by_model` groups the recorded selections. Its
`estimated_usd` uses the historical rate snapshots only for fully priced
groups. `reference_usd` uses one present-day rate per group. The calculation
approximates text tokens at four characters each. Image bytes and pixels
stay separate. No image token price is inferred.

Archived large text can return numbered excerpts with omitted-line counts.
A label like `21-24 |` covers four consecutive source lines. In generic excerpts
`[dir ×4] path/` means the next four rows share that exact directory.
Archived TAP logs can show clean passes as `+ ok N - name [duration_ms]`.
Only matching subtest headings and fixed test metadata are folded. Failed
tests, diagnostic rows and stderr stay intact in that view.
When an embedded match in a long source line is shortened, the report marks
the line and column. The exact archive is available with `expand` and
`mode: "exact"` in byte pages. Search an archive with `query`, or use
`start_line`, `end_line` and the returned `next_start_line`. Broad MCP
ranges default to 4,000 characters. Set `max_chars` to request up to 12,000.
Short output and explicit full reads retain their original format.

The tool count is advisory unless a positive `CAPSULE_TOOL_CALL_BUDGET`
is configured. Measurement reminders require `CAPSULE_MEASUREMENT_REMINDERS=1`.

`gain`, `stats` and `ledger` value the selected token total at one model's
text input and cache read rates. Capsule stores a local snapshot for selected
[OpenAI](https://developers.openai.com/api/docs/pricing?latest-pricing=standard&latest-pricing-expanded=true),
[Claude](https://platform.claude.com/docs/en/about-claude/pricing),
[Gemini](https://ai.google.dev/gemini-api/docs/pricing),
[DeepSeek](https://api-docs.deepseek.com/quick_start/pricing) and
[Grok](https://docs.grok.com/developers/models/grok-4.3) models.
Check `provider`, `source` and `pricing_checked_at`. The estimate excludes cache
writes, storage, output and subscriptions. It cannot reconstruct a mixed-model bill.

Check `model_source`. Capsule prefers `pricing_model`, then request model
metadata, `CAPSULE_PRICING_MODEL`, the host or matching session, and
`CAPSULE_MODEL`. Codex can fall back to the top-level model in its config.
Other MCP clients do not inherit that config. Missing or unverified prices
leave the dollar estimate empty for positive savings. Token counts remain
available. Choosing a reference model never changes which model is running.

### Active model and reasoning

Each `stats`, `gain` or `ledger` call refreshes `dollar_estimate.runtime`.
This shows the active model and reasoning effort separately from the pricing
override. Codex can use the matching thread transcript, Claude Code and
Antigravity pass their current tool hook settings, and T3 Code can read
the selected thread from its local database in read-only mode when Node
provides `node:sqlite` and T3 supplies its thread ID. MCP metadata
can also provide the selection. No client restart is needed after a switch.

`model_source` and `reasoning_source` indicate where each value came from.
Codex configuration is a fallback and may differ from a turn override.
`auto_detected` is true only when both fields come from host, hook, session
or thread signals. Missing fields are null. Capsule never infers effort
from token usage. A selected level does not prove a provider applied it.

Use `request_input_tokens` or a single request's `usage` (Gemini uses
`usageMetadata`). Long pricing starts above 272,000 tokens for the listed GPT
models, 200,000 for Gemini 3.1 Pro Preview and 100,000 for Claude Haiku 5.5.
The cumulative savings total never determines this tier. Capsule labels
assumptions when it defaults to short context, a 50% cached share or DeepSeek
peak pricing. Override these with `context_tier`, `cached_share` from 0 to 1
and `pricing_period` of `peak` or `off_peak`. Observed cache hits are a proxy.

```json
{"action":"gain","payload":{"pricing_model":"claude-sonnet-4-6","usage":{"input_tokens":25000,"cache_read_input_tokens":75000}}}
```

For another model or contract, pass both prices in USD per million tokens.
The following example uses illustrative rates.

```json
{"action":"gain","payload":{"pricing_model":"other/example","pricing_rates":{"input":2,"cached_input":0.2}}}
```

Verify with `npm run verify`; test workers use temporary Capsule state and Codex
configuration, independent of the operator's installation. Reproduce the budget comparison with
`npm run benchmark:astra`; this measures configured budgets, not actual
provider token consumption, hidden reasoning, or subscription charges.
