# Read an owner-selected report without sending the entire file

Capsule's standard [portable profile](index.md#three-distinct-local-profiles)
works with inline text for local context compression and exact recovery; it
never opens a supplied path. Use this **separate, owner-configured opt-in**
only when you want the connected host to read one or more specific local
UTF-8 files. It captures each file once, at startup. Use the
[portable-capable source tree](index.md#installation-and-availability);
the v1.1.0 source tree includes this launcher, unlike the older v1.0.7 archive. It cannot list
directories, accept a path in a tool call, watch or change the original, or
fetch a URL. The default portable server has no `source` action.

## Configure the binding yourself

Follow the setup instructions for your [local MCP host](index.md).
Do not ask a model to invent or widen a binding, and do not replace an
existing server registration without reviewing it. In your local settings,
set `command` to the absolute path to Node and `args` to the following array.
The path to the launcher and the specific report must be replaced with your
own reviewed physical paths. Each item is a separate argument; don't add
shell quotes inside the JSON strings:

```json
["/path/to/capsule/mcp/portable-source-server.cjs",
 "--source", "build", "/path/to/my/build report.txt"]
```

For more than one file, repeat the three items `"--source", "<label>",
"<absolute file path>"` after the first binding in the same args array.
Keep this configuration local; do not publish machine paths or source grants
in a shared project's committed settings. If a host has a separate trust or
approval system, keep it enabled. These are launch-time owner grants, not
model-supplied tool parameters.

Use the full physical file path, without symlinks or dot segments, in
directories you control. Do not bind a secrets file, home directory,
network share or a file someone else can swap while the server starts.
Windows paths must be drive-qualified (not a UNC share). Startup rejects
unreadable, oversized, non-regular, NUL-containing or invalid UTF-8 inputs
as a unit; correct the local launch settings and restart. Do not use this
launcher where an untrusted process can race or replace the selected file.
Labels are unique, start with an ASCII letter, and are at most 32 characters
using ASCII letters, digits, underscores or hyphens.

After connecting, call `{"action":"doctor","payload":{}}`. It should report
`profile: "portable-sources"` and the expected `source_count`. If you see
another profile or a startup error, stop and review the configuration.

## Read only those captured snapshots

- **Find a passage:** Send `{"action":"source","payload":{"operation":"find","label":"build","query":"FAIL:"}}`. Matching is literal and case-sensitive. The result returns a bounded excerpt at the first match plus its offset, or `match_offset: null`.
- **Read a page:** Send `{"action":"source","payload":{"operation":"read","label":"build","offset":0,"limit":512}}`. Follow `next_offset` until null to reconstruct the exact text, retaining line endings, BOM and Unicode. Offsets and limits count Unicode code points (not UTF-16 units or bytes).
- **Identify a snapshot:** `{"action":"source","payload":{"operation":"list"}}` returns the labels, byte counts, code-point counts and SHA-256 digests; it returns no text or paths. Compare the digest of the complete recovered UTF-8 bytes if needed.

At most eight source files are accepted, 256 KiB per file and 1 MiB total.
Each read is capped at 2,048 code points; each literal query is capped at
128. The same four inline-data actions remain available. The server does
not automatically send selected contents to a model, but a caller with access
to this process **can request all pages of every selected file**. Bind only
what you intend that host and its provider to see. The caller does not
reopen the original on each request. Edit the local server config to remove
a binding and restart, or return to the normal portable launcher to turn off
all file bindings. Restart with the intended path for an updated snapshot.
Data the host has already received is outside the server's control. This
profile does not apply a host's own access or data-retention policy and is
not a general workspace sandbox.

A short answer to a narrow question can require less visible text than
pasting an entire file. There is no guaranteed saving: startup, calls and
recovery pages still count on whatever boundary your host or provider uses.

## Verification scope

The local source-tree tests in `tests/portable-source-snapshots.test.cjs`
exercise real fixtures, exact recovery, permitted labels and rejected startup
or tool arguments. Run from a complete source tree which includes the tests:

```sh
node --test tests/portable-source-snapshots.test.cjs
```

The normal host-specific connection checks used the separate inline-data
entry. Do not infer provider account, model or billing behavior for named
sources from those tests.

Need to search several selected files at once? The separate [project search
profile](project-search.md) indexes bounded passages from named files within
one owner-selected project root. Its receipts can be checked against the
original UTF-8 bytes; no persistent index is created.
