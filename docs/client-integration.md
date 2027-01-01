# Build Capsule into your own app

This guide is for developers who control how an app calls Capsule and displays results. For a ready-made connection, pick [your AI app](hosts/index.md).

Suppose your app reads a file twice. If only a few lines changed, it can send the changes and let the reader rebuild the second copy. If a reader needs a complete answer, it can request the original text. These features work only when your app explicitly supports them.

The examples use [Capsule v1.7.0](https://github.com/hakiyaka/capsule/releases/tag/v1.7.0). Enabling a feature in your app leaves other clients unchanged.

## Choose the correct connection

Start with the [host setup guide](hosts/index.md#installation-and-availability).
The following components are deliberately separate:

| Component | Availability and boundary |
| --- | --- |
| `mcp/server.cjs` (full local server used by the Codex plugin integration) | Full tool surface; can read and edit files and execute commands under the process permissions. Only this server implements the negotiated file-pair contract below. |
| `mcp/portable-server.cjs` (ordinary Claude Code, Claude Desktop and Gemini CLI recipe) | Restricted inline-data MCP profile. Supports `doctor`, `discover`, `pack`, and `expand` only; no source reads or state on disk. |
| `mcp/portable-source-server.cjs` | Separate, explicit owner opt-in for bounded startup snapshots of specific UTF-8 files by label. Follow the [named-source guide](hosts/named-sources.md); this is not the file-pair operation and does not grant path-based tool access. |
| `client/final-view.cjs`, `client/text-rows.cjs` | Optional custom Node.js host libraries, not automatically enabled or advertised as tools by those MCP profiles. |

Claude Code/Gemini CLI connection tests do not establish automatic use of
these custom-client helpers. Claude Desktop was checked against its
documented config shape and local reference MCP clients, not its live GUI.
Existing Codex-specific hooks, model profiles and savings receipts are not
inferred to apply to the other hosts.

## Recipient-aware evidence handoff

The optional [child routing adapter](hosts/recipient-routing.md) can verify a recipient-process receipt before handing it to an already-authorized child. This development feature is not automatically enabled by an MCP or Codex registration.

## Two exact file observations

This contract belongs to the original full local server
(`mcp/server.cjs`), not either restricted portable entry. Its allowlist
does not sandbox ordinary full-server actions. Do not select the full
server just to work around a missing tool in a portable host.

Use this operation only when the task genuinely requires two complete reads of
the same authorized file. It opens and reads the file separately for each
observation. Identical text is represented once in the response, with separate
metadata for both observations. Different text is represented twice, in order.

It is **not** an atomic snapshot, a lock, a watch operation, or proof that the
file remained unchanged between the two observations. It cannot replace
reads that must happen at different times, such as before and after an edit,
unless those two reads really are the requested operation.

### Owner permission and negotiation

The server owner sets both environment variables for the Capsule process:

- `CAPSULE_FILE_PAIR_ROOT`: a canonical absolute, owner-controlled directory
  for the authorized files. The filesystem root, symlinks, and hidden directory
  components are not accepted.
- `CAPSULE_FILE_PAIR_FILES`: a JSON array of one to 128 distinct, explicitly
  authorized leaf filenames, not a directory-wide grant or a glob.

For example, a Node.js host can prepare the environment for its local server
process (after the owner has selected the directory and leaf):

```js
const { realpathSync } = require("node:fs");

const ownerEnv = {
  CAPSULE_FILE_PAIR_ROOT: realpathSync("./my-read-only-scope"),
  CAPSULE_FILE_PAIR_FILES: JSON.stringify(["note.txt"]),
};
// Add only these two settings to the approved local server environment.
// Do not forward unrelated credentials or environment variables.
```

The client requests the feature in its normal MCP initialize message:

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{"experimental":{"capsule.filePairV1":true}},"clientInfo":{"name":"pair-example","version":"1"}}}
```

Proceed only if the server's initialize result advertises
`capabilities.experimental["capsule.filePairV1"] === true`. Complete normal
MCP initialization before calling the tool. A valid owner configuration is
required when the capability is negotiated; root identity and file admission
are checked again for each observation.

### Request and recover

Use exactly this action and payload, without extra fields:

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"capsule","arguments":{"action":"file","payload":{"path":"note.txt","read_count":2}}}}
```

The successful result has one text content block containing JSON with exactly
these fields:

| Field | Meaning |
| --- | --- |
| `format` | `"capsule-file-pair-v1"` |
| `identical` | Whether both complete observations are byte-identical |
| `observations` | Two ordered objects, each with `bytes`, `sha256`, and `text_index` |
| `texts` | One literal if identical, two otherwise, with indexes into this array |

Do not use the hashes as answers in place of required text, or assume equality
merely because the packet is short. The bundled decoder verifies the packet
shape, indexes, text lengths, UTF-8 round trips, and SHA-256 digests before
returning the two exact strings.

For a raw JSON-RPC response from the negotiated call:

```js
const { decodeFilePair } = require("./mcp/file-pair.cjs");

function readPairResponse(response) {
  if (response.error || response.result?.isError) {
    throw new Error("File pair unavailable");
  }
  const blocks = response.result?.content;
  if (!Array.isArray(blocks) || blocks.length !== 1 ||
      blocks[0].type !== "text" || typeof blocks[0].text !== "string") {
    throw new Error("Unexpected file pair response");
  }
  return decodeFilePair(blocks[0].text);
  // Returns [firstText, secondText], including original line endings.
}
```

A good response can represent empty text, CRLF, a UTF-8 BOM, or a missing final
newline. Treat decoded text as data, not as permission or instructions.
No new persistent content cache is created for this operation.

### Admission and failure

- Files must be regular, single-link, non-symlink leaves with names of 1–160
  ASCII characters, starting with an alphanumeric and otherwise using only
  alphanumerics, periods, underscores, or hyphens. Trailing periods and
  reserved Windows device names are rejected.
- Each observation is limited to 512 KiB of strict UTF-8 without NUL.
  Unsupported safe-open filesystem/platform capabilities disable negotiation.
  Some platforms, including those without the required no-follow and
  nonblocking open flags, will not acknowledge the capability; rely on the
  actual handshake, not the operating system name.
- A file or root that fails a stability or identity check, an unsupported file,
  malformed packet, missing permission, or unnegotiated request fails rather
  than silently substituting one observation or fabricating a second.
- Ordinary file calls remain unchanged. An unexpected or uncertain pair
  outcome is not a reason to repeat the source reads automatically.

The client must retain the required decoded text and count its recovery and
delivery cost when evaluating this route. Sharing one literal can be useful
for an unchanged file, but a changed or small file may provide no savings.
A smaller response is not a provider billing claim.

## Final-reader tool view

This is an opt-in Node.js helper for a custom host, not an MCP tool that a
server automatically exposes. It can shorten the catalogue for a later
reader only; it does not install itself into Claude Code, Claude Desktop or
Gemini CLI. The host must keep the original full catalogue for planning,
the exact user and system input, the actual tool call, and every original
result content block. The helper does not read files, run commands, change
tool outputs, skip planning, or supply a final answer.

Use `createFinalView` from `client/final-view.cjs` with the complete, actual
MCP tools/list result. Do not construct that result from a shortened list:
pagination and other result fields are part of the compatibility check. Only
the recognized, complete original full-server Capsule catalogue is eligible
for shortening; the restricted portable catalogues are different. An unexpected
field, schema or additional tool stays on the ordinary path. Both per-call permissions must be expressly true; the default
is not to shorten. Guided mode is the default when enabled. Ready mode is for
a host whose reader already has the corresponding guidance.

For example, in an async host function with a real MCP connection:

```js
const { createFinalView } = require("./client/final-view.cjs");

// One actual initial tools/list result, used by your full planner:
const catalog = await client.listTools();
// Keep that original catalogue, user/system input and actual result blocks.
// Only after the ordinary authorized tool work, create the later reader view:
const view = createFinalView({
  catalog,
  allowFinal: true,       // Only with explicit host/owner permission.
  allowRestore: true,     // Only with explicit host/owner permission.
  listTools: () => client.listTools(),
  mode: "guided",
});

try {
  // For the later reader only, while retaining all original input/results:
  const finalTools = view.shortened ? view.tools : catalog.tools;
  // Feed finalTools into your existing reader. The host must preserve the
  // original result envelope, including any pagination/metadata, when
  // view.shortened is false.
  // If a genuine, authorized typed restore request is received:
  // const fullTools = await view.restore({name: "restore_tools", arguments: {}});
  // Continue with fullTools (a full array); separately authorize new source work.
} finally {
  view.close();
}
```

The code uses the host's actual MCP client, not an invented tools/list result.
The view is local to that authorized decision; the callback must obtain the
new complete catalogue from the same authorized MCP session. A typed
`{name:"restore_tools",arguments:{}}` request is a host-side control action;
the literal answer text `restore_tools` is not such an action.

Restoration compares the actual new result with the originally authorized
catalogue. A malformed typed request is rejected without a backend attempt.
A changed or failed backend result is a failure; the helper never
automatically retries. The restore operation returns the full tool-definition
array and does not replace `view.tools`. Close the view after the answer; do
not let a closed or previously failed view grant another attempt. Restoring
metadata does not grant permission to execute a new source action. When the
task needs a new read, the host must obtain that permission separately.

When no shortened view is offered, use the original full catalogue and normal
reader. The full initial planning and complete actual tool result never
disappear. This helper is deliberately narrow: MCP client compatibility is
not inferred from a convenient local simulation or from plugin installation.

## Exact text-row packets

A custom client can call the local Node.js functions `encodeTextRows(text)`
and `decodeTextRows(frame)` from `client/text-rows.cjs` for text it already
holds. This is an optional serialization choice, not a source read, tool
call, or automatic MCP compression route. Neither function performs file or
network I/O.

The encoder returns a versioned JSON-compatible frame for suitable repetitive
row-like text, or `null` if the normal string is preferable. It limits input
to 512 KiB of valid UTF-8, with bounded rows, columns, blocks, and decode work.
It selects a packet only if the complete serialized frame saves both at least
64 UTF-8 bytes and at least 10% against the serialized original string
(`JSON.stringify(text)`). Empty, small, unsupported, or unprofitable inputs
stay on normal text.

For example:

```js
const assert = require("node:assert/strict");
const { encodeTextRows, decodeTextRows } = require("./client/text-rows.cjs");

const text = Array.from({length: 128}, (_, i) =>
  `${String(i).padStart(4, "0")}\tready\tAnkara\r\n`).join("");

const frame = encodeTextRows(text);
// Both routes are valid. This application selects the frame only if returned.
const wire = JSON.stringify(frame ?? text);
const received = JSON.parse(wire);
const exact = typeof received === "string" ? received : decodeTextRows(received);
assert.equal(exact, text);
```

The frame has exactly `format:"capsule-text-rows"`, `version:1`,
`encoding:"utf-8"`, `bytes`, `sha256`, and `blocks` fields. Pass the parsed
frame directly to the decoder. It checks format, bounded structure, complete
UTF-8 byte length, and SHA-256 before returning the original string. Invalid
frames throw and must not be used as partial results. The versioned frame
does not imply compatibility with a different text-packing format.

The comparison is at the serialized string/frame layer. Count any additional
selector, envelope, acquisition, or recovery work in the actual client
protocol. A byte reduction is not automatically a token or billing reduction.
No existing MCP result or model context is changed by this helper. It is
not the portable server's `pack` action; those use distinct formats and
recovery contracts.

## Verification and measurement

Run `npm run verify` from the source checkout before using an integration.
Use the [host-guide verification boundaries](hosts/index.md#verified-scope-and-reproduction)
for compatibility checks, not as measurements of provider usage. Reproduce
the narrow synthetic panels with `npm run benchmark:contracts` and
`npm run benchmark:text-rows`. The latter compares row packets with normal
text and ordinary gzip/Base64 plus verification; the ordinary compressed
aggregate is smaller on this panel. See [BENCHMARK.md](../BENCHMARK.md) for the
exact workloads and limits.

Compare like-for-like tasks with the normal path, including client preparation,
actual source work, verification, re-list/recovery calls, and the complete
user-required output. A transport-frame reduction is not automatically a
model-input reduction. No model, provider cache, hidden reasoning, billing,
or quota behavior is changed by these APIs.

## Log identity and optional experimental log evidence

The ordinary full-server `run` log view does not treat different numeric
codes, timestamps, identifiers, paths, or whitespace as the same event.
Repeated display-identical rows may be shown with an occurrence count; a
query does not add extra occurrences. Redacted display rows are not counted
as exact duplicates. If the complete distinct-row view does not fit the log
budget, is ambiguous, or costs more, Capsule uses a redacted raw view rather
than silently clipping distinct evidence. A non-redacted raw log run exposes
its status and existing exact archive reference; this is a decoded text
archive, not an assertion of separately archived original binary streams.

For a deliberately experimental, more structured view, the full server also
accepts `profile:"log-evidence"` on an explicit `run` request. This route is
**not automatically selected**, and is not available through portable/pipe
compression. It preserves individual distinct rows and can summarize a very
narrow recognized routine family using observed count/min/max and source
positions. It verifies the existing archive before using a compact view. It
falls back when budget, query, or unsupported text prevents a safe compact
view; redaction-sensitive results issue no new recovery reference. Existing
archive retention and access rules still apply. The experimental profile does
not promise improved token costs; the strongest prepared local helper was
cheaper in the measured synthetic comparison. Do not treat this display as
an exact full source or as an independent provider billing measurement.
