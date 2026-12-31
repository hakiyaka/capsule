# Find a line in a report without pasting the whole file

Say you have 1,000 order checks and want to know which one failed. You can give Capsule just that report. Your assistant can search it for `FAIL:`, show the nearby lines and retrieve the rest if needed. [See the worked example](../../BENCHMARK.md#one-failed-order).

**Choose the file yourself.** This setup takes a copy when the server starts. Your assistant can read every page of that copy. It cannot pick another path, browse directories, change the file or fetch a web address. Restart the server to pick up a new version of the report.

The [text-only setup](index.md#three-distinct-local-profiles) has no file access. To use the steps below, select the separate file reader included in the [source release](index.md#installation-and-availability).

<a id="configure-the-binding-yourself"></a>

## Give the file a short name

Follow the guide for [your app](index.md). In its local settings, set `command` to the full path to Node. For `args`, use the example below. Replace the two paths with your own. Keep each argument separate.

Here `build` is the name your assistant will use. To follow the order example, replace `build` with `orders` in both the configuration and the calls below.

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

<a id="read-only-those-captured-snapshots"></a>

## Find a failure and check the original

For a report named `build`, try asking your assistant “Find the first line containing `FAIL:` in the build report and show the surrounding lines.”

The assistant can make the following Capsule call.

```json
{"action":"source","payload":{"operation":"find","label":"build","query":"FAIL:"}}
```

The search is case-sensitive. If Capsule returns `match_offset: null`, check the spelling and capitalization. A match includes a short excerpt and its position.

### Read further

```json
{"action":"source","payload":{"operation":"read","label":"build","offset":0,"limit":512}}
```

To read the whole report, use each `next_offset` as the next request's `offset`. Stop at `null`. These positions count Unicode code points. Joining the pages preserves the original line endings and any byte order mark.

### Confirm which copy you read

```json
{"action":"source","payload":{"operation":"list"}}
```

The list shows labels, byte counts, character counts and SHA-256 fingerprints. It leaves out text and file paths. Compare the fingerprint with the recovered UTF-8 bytes to confirm a complete match.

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
