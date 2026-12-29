# Codex setup and full-profile reference

Capsule's optional Codex integration uses the full local MCP server
(`mcp/server.cjs`) and bundled Codex lifecycle hooks. The full server can read
and edit files, run commands, make network requests and persist local state
under its process permissions. It is a different trust boundary from the
[portable and named-source profiles](index.md). Do not select it merely to
work around a restricted client's missing tools. For local terminal work without hooks or MCP, use the separate [standalone CLI](hookless-cli.md). Its optional [startup reminder](hookless-cli.md#optional-codex-startup-guidance-linux) is an alternative registration, not a full local plugin and not an approval grant. Keep the bundled Capsule plugin disabled when choosing that standalone reminder.

## Install

Node.js 18 or later is required; Python 3 is needed only for optional Python
benchmarks. From a reviewed checkout:

```sh
git clone https://github.com/hakiyaka/capsule.git
cd capsule
npm test
npm run verify
```

To pin the existing released implementation, download the
[v1.1.0 source release](https://github.com/hakiyaka/capsule/releases/tag/v1.1.0)
and verify its [SHA-256 sidecar](https://github.com/hakiyaka/capsule/releases/download/v1.1.0/capsule-1.1.0-source.zip.sha256)
before unpacking. The portable and opt-in integrations are included in the v1.1.0 source tree. Use a reviewed checkout if the tagged archive is still being built. This repository's package remains private; the public npm
package `capsule` is unrelated.

<a id="local-plugin"></a>
<a id="codex-local-plugin-full-trust"></a>

### Codex local plugin (full trust)

Add the reviewed repository root as a local Codex plugin. Its
[manifest](../../.codex-plugin/plugin.json) and [MCP configuration](../../.mcp.json)
register the full server. Review the [bundled hooks](../../hooks/hooks.json)
and approve only trusted configuration and hooks before restarting Codex.
Confirm the local tool is available with `{"action":"doctor","payload":{}}`.

Keep native hooks as the default; use the global fallback only deliberately.
These commands inspect or change local hook configuration:

```sh
npm run hooks:status
npm run hooks:install
npm run hooks:remove-global
npm run hooks:restore
```

Do not keep both hook sources active; the installer preserves unrelated hooks.
Review the [full contract](../../skills/map-token-context/references/capsule-contract.md)
before changing local hook or skill settings. Restore is for an intentional
rollback, not an automatic step after installation.

<a id="the-action-surface"></a>

## Full Codex action surface

Tool arguments have the form `{"action":"...","payload":{...}}`.
The following is a map of common actions, not a complete API or permission grant.

| Need | Actions |
| --- | --- |
| Plan or route specialist work | `advisor`, `skills` |
| Execute or batch commands | `run`, `batch`, `flow` |
| Read or edit a file | `file` |
| Query a codebase | `project` |
| Index and recall durable facts | `index`, `search`, `remember`, `memory` |
| Fetch an authorized URL | `fetch` |
| Derive structured data | `execute` |
| Recover exact evidence | `expand`, `diff` |
| Inspect local measurements | `stats`, `gain`, `insight`, `doctor` |

Examples (execute only against an approved local workspace):

```json
{"action":"run","payload":{"command":"npm test"}}
{"action":"project","payload":{"operation":"query","root":"."}}
{"action":"memory","payload":{"operation":"recall","query":"current task","max_chars":900}}
```

`fetch` needs a real `url` or `requests` array. `expand` takes a previously
issued `capsule_id`; `diff` takes actual `before_id` and `after_id` values.
Never invent recovery IDs or assume an expired one can still be expanded.
Use the [full contract](../../skills/map-token-context/references/capsule-contract.md)
for exact evidence, protected session reads, edit preconditions, delegation
budgets and action details. GPT-6 Astra-specific behavior is documented in
[the model profile](../astra.md).

### Memory and bounded retrieval

For large local memory stores, `memory` with `operation:"index"` returns compact
previews/IDs and `operation:"get"` recovers one selected record. A deterministic
`loadout` (or `binding`) can pre-filter `tags`, `sources`, `layers`/`asset_types`
and `scope` before ranking. `strict_scope:true` excludes incompatible or
unscoped records under the requested scope; this local selection is not an ACL.
`strategy:"bootstrap"` prefers L3/L2 profile/scenario records first, using L1/L0
fact/trace records only if the higher-level stage has no match.

```json
{"action":"memory","payload":{"operation":"recall","query":"release check","loadout":{"tags":["release"],"scope":{"project":"demo"},"strict_scope":true,"strategy":"bootstrap"},"max_chars":900}}
```

## Opt-in client integrations

Negotiated file pairs, final-reader tool views and text-row packets require
separate owner/client permission and implementation of the exact recovery
contract. Ordinary plugin installation does not enable them. Follow the
[client integration guide](../client-integration.md) rather than copying
experimental payloads into another profile.

<a id="lossless-web-mode"></a>

## Full Codex: lossless web mode

The Codex web zero-copy hook is opt-in. It can emit a short lease while the exact
response, URLs and reference IDs remain recoverable via the content hash. Only
for a deliberately selected local hook process, set `CAPSULE_WEB_ZERO_COPY=1`
(for PowerShell, `$env:CAPSULE_WEB_ZERO_COPY="1"`) or enable an individual web
call with `capsule_web_zero_copy:true`. The corresponding media opt-in is
`CAPSULE_MEDIA_ZERO_COPY=1` or `capsule_media_zero_copy:true`.

```sh
npm run benchmark:web:zero-copy
npm run benchmark:media:zero-copy
```

A lease is neither a complete visible result nor proof of a provider-token
saving. Count actual recovery and follow-up costs if exact output is required.

## Safety contract

The full local profile keeps exact recoverable evidence before emitting a compact
projection. Explicit literal, full, raw and verbatim requests, unsafe or
unprofitable candidates follow conservative paths. For leases, the exact
content is hash-addressed and checked. For immutable-baseline edits, stale or
overlapping baselines reject the transaction before writing. Neither a checksum
nor a file-pair allowlist is an authorization or general filesystem sandbox.
See the [security policy](../../SECURITY.md).

## Benchmarks and verification

Run `npm run verify` for tests, source integrity, public readiness, docs and SEO.
Local package smoke testing uses `npm run smoke:portable-package`; it does not
publish anything or install a real host. The [benchmark record](../../BENCHMARK.md)
explains workload-specific controls, including web, project, refactor, file-read,
client-contract and text-row commands. The optional history-dependent
`benchmark:get-content:history` requires explicit local history authorization;
its default `CAPSULE_HISTORY_MAX_BYTES` bound is 2 GB and its aggregate numbers
are not a reproduction from public synthetic fixtures.

## Privacy

The full server uses a Capsule-owned platform state directory; `CAPSULE_STATE`
selects another root. Automatic event/phase/final-memory capture is off unless
`CAPSULE_CAPTURE_MEMORY=1`; explicit state changes such as `purge` require the
appropriate user intent and confirmation. Do not send private session evidence
or enable broad tool approvals for measurement. Read the [privacy policy](../../PRIVACY.md)
for local persistence, host/provider exposure and external-operation boundaries.
