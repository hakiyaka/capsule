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
[v1.2.0 source release](https://github.com/hakiyaka/capsule/releases/tag/v1.2.0)
and verify its [SHA-256 sidecar](https://github.com/hakiyaka/capsule/releases/download/v1.2.0/capsule-1.2.0-source.zip.sha256)
before unpacking. The portable and opt-in integrations are included in the v1.2.0 source tree. This repository's package remains private; the public npm
package `capsule` is unrelated.

<a id="local-plugin"></a>
<a id="codex-local-plugin-full-trust"></a>

### Codex local plugin (full trust)

**Running these commands authorizes Capsule's bundled hooks to execute commands
with your user permissions, including changed hooks on update.** Review the
[manifest](../../.codex-plugin/plugin.json), [MCP configuration](../../.mcp.json)
and [bundled hooks](../../hooks/hooks.json) before running the installer.
Use a Codex CLI with local marketplace and app-server hook support.

```sh
npm run codex:install
```

After fetching and reviewing a new checkout, run `npm run codex:update`.
Both commands stage the local plugin under `$CODEX_HOME/capsule-marketplace`
and register `capsule@hakiyaka`. They check the installed hook files against
the checkout, save pending Capsule trust records through Codex without a
second prompt and read back the result. Unchanged trusted hooks are skipped.
These commands enroll Codex in the [six-hour release updater](multi-host.md#automatic-releases).
Use `npm run updates:disable` to stop automatic updates. Installing through a different marketplace
or updating outside these commands may still trigger Codex review.

For an existing local plugin from another marketplace, use
`npm run hooks:install` from its matching checkout to apply the same automatic
trust step, or disable the old plugin before switching marketplaces.
For manual review, add the plugin through Codex and use `/hooks` instead.
Restart Codex to reload.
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

### File operations

Omit `operation` for ordinary reads, or use `operation:"read"` or
`operation:"inspect"`. The mutation and preview operations are `edit`,
`preview` and `undo`. An unrecognized or malformed operation returns
`CAPSULE_UNSUPPORTED_FILE_OPERATION` without reading or changing the requested
file. In particular, `operation:"delete"`, `"remove"` and `"unlink"` are not
supported. The edit tuple `["d", "exact text"]` removes matching file contents,
not the file itself, even if the resulting file is empty. Creation is an edit
with `exclusive_create:true` (require absence) or legacy `create:true`
(create if missing, edit if present), not a separate `create` operation.
Confirmed transaction undo may remove a file created by that transaction.

For arbitrary whole-file removal, use the host's explicitly authorized file
operation; Capsule's file action does not add that capability or grant
filesystem permissions. Mutating file actions must remain explicit and serial,
not embedded in a flow.

Use an explicit containing `root` for each edit or preview. `allow_outside_root`
does not authorize a mutation or verification outside that root. Existing
regular files keep their ordinary permission bits; edits refuse ambiguous
parent paths, symlinks, hard-linked files, special permission bits, and unsafe
or stale targets. On macOS only, the verified root-owned system aliases
`/var` and `/tmp` may normalize to their stock `/private` counterparts before
containment and full-path link checks. Other aliases, including any links
inside those directories, are still refused for edits. An `allow_noop:true` edit whose bytes remain identical will
not replace the target, change its mode, or include it in the undo mutation
list. Undo requires `confirm:true` and exact committed identity, SHA-256 and
mode; a restored byte sequence alone is not sufficient after an external write.
Legacy transaction receipts without complete permission metadata cannot be
safely undone by guessing; inspect their backups manually instead.

For no-clobber creation, use an explicit absence requirement, including when
creating a zero-length file:

```json
{"action":"file","payload":{"operation":"edit","root":"/approved/workspace","path":"/approved/workspace/new.txt","exclusive_create":true,"create_mode":384,"ops":[["e",""]]}}
```

`exclusive_create:true` requires Linux descriptor anchoring and filesystem
hard-link publication; if unsupported, it fails closed. It rejects any
occupied destination (including empty files) with `EEXIST`. New exclusive files
default to 0600; `create_mode` is a numeric ordinary mode (384=0600, 420=0644),
not a chmod operation on existing files. Legacy `create:true` keeps its normal
umask-dependent default. Successful creation of empty files does not need
`allow_noop`. Missing exclusive-path parents are created privately; transaction
rollback removes only matching unchanged new files and empty directories it
created. Normal confirmed undo removes the known file, not arbitrary directories.

File edits and immutable baselines reject malformed UTF-8, embedded NUL and
unpaired Unicode surrogates before writing the transaction. Leading BOM and
mixed CRLF/LF/CR byte sequences are not normalized out of archives. Content IDs
remain deduplicated; an immutable file baseline must still be observed for the
specific source and match the current SHA-256 and bytes.

For literal archived bytes, use `expand` with `mode:"exact"`, an issued
`exact_before` or `exact_after` ID, `offset_bytes:0` and `max_bytes:4096`.
Decode `data_base64` pages in order and verify their `page_sha256` and the full
archive `sha256`, following `next_offset_bytes` (null at EOF). Pages may split a
UTF-8 character; page size is 1–8192 bytes. The ordinary numbered-line view is
unchanged. Exact mode reads the stored verified snapshot, not the live file;
old archives which did not contain an omitted BOM cannot reconstruct it.
New cache directories and receipts use private POSIX modes (0700/0600), not a
recursive permission rewrite of old operator state.

Linux edit paths are descriptor-anchored with identity rechecks. Other hosts
have best-effort conservative path and ordinary mode checks; filesystem support
varies and unsupported exact permissions are refused. This is not a sandbox
against a hostile same-UID writer, a guarantee of ACL/xattr preservation, or a
crash-atomic multi-file transaction. Do not relocate or concurrently mutate
target directories; review any refused rollback and never override stale data.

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
