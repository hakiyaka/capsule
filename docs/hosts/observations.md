# Tell two identical results apart

A test can print “Done” on two runs even if the second run fails. If the text is identical, both runs may have the same content ID.

An **observation** records the circumstances of one result. Depending on the setup, that can include the source, question or exit status. Keep the observation when you need to explain which run produced the text.

## Owner-managed CLI (Linux)
Use a reviewed source checkout containing `bin/capsule-observe.cjs`, or a package
that explicitly contains this launcher. Node.js 18+ and Linux with procfs are
required. No hook, MCP connection or other program is launched. The independent
entry point takes **already acquired bytes**, never a new source path, command
or URL. Configure only your own dedicated, local state directory.

```sh
mkdir -m 700 ./my-receipts
D="$(cd ./my-receipts && pwd -P)"
node bin/capsule-observe.cjs init --state "$D" --scope task-a
node bin/capsule-observe.cjs save --state "$D" --scope task-a \
  --kind file --source report-a --cwd project-a --run review-a --query retry \
  < my-reviewed-report.txt
```

This returns the immutable `id`, SHA-256, byte count and expiry. Use the actual
ID from that response:

```sh
node bin/capsule-observe.cjs inspect --state "$D" --scope task-a --id OBS_ID
node bin/capsule-observe.cjs expand --state "$D" --scope task-a --id OBS_ID > recovered.bin
```

Original bytes are returned verbatim (including BOM, mixed newlines or binary
bytes), even after the source changes. Each save produces a distinct
observation; identical bytes share one blob within that store. `--kind command`
requires `--status N` (0–255), a **caller-declared** status, not an independent
observation of process exit. `--source`, `--cwd` and `--run` are owner-declared
short ASCII labels, not filesystem paths or proofs of identity. The query is
hashed, not saved literally; avoid private text on a command line in any case.
The CLI does not capture separate streams atomically: use the
[existing completed-output CLI](hookless-cli.md) for an already completed
stdout/stderr pair and its declared status.

Limits: 64 KiB per observation, 16 observations and 1 MiB of blobs per state
directory, default 900 seconds, `--ttl` between 5 and 1800 seconds. An expired
record cannot be read or inspected; the clock must not be earlier than its
creation time. This wall-clock policy cannot detect arbitrary rollback within
the valid interval. Existing records are not evicted or extended. When full,
stop using that directory, even if some records have expired. The CLI will
not remove an expired record, a stranded temporary file or a writer lock. After
stopping all readers and writers, the local owner can inspect and remove this
dedicated directory with their normal filesystem tools. Do not point it at
your repository, another user’s state, home, a host config/session folder,
shared or network storage. Expiry is not a secure deletion guarantee.

State is plaintext and owned by the invoking user (0700 directory, 0600
single-link files, no symlinks, checked ancestors). Same-UID processes can
still access or change their own files; this is not an OS security boundary.
An untrusted mount or a racing same-user process is outside this contract.
A receipt or label does not grant permissions. No automatic capture,
retention extension, telemetry, or provider request occurs.

## Explicit immutable provenance in the full local MCP server
The normal full server retains its established content-based `cap_*` IDs,
source index, cache, and archive retention. Metadata under a content ID is
**mutable content-cache metadata**, not a durable historical observation.
A later identical text can update that entry's question, source, anchors or
details. Legacy anchor lookups without an observation ID use the current
cache; they can no longer resolve an older observation's anchor. The line or
exact-byte view still identifies the archived text, not its historical source
or command status. New command responses use their current actual execution
details, rather than looking them up again in this mutable cache.

For a dedicated, trusted full stdio process only, the local owner can launch
with `CAPSULE_OBSERVATION_RECEIPTS=1`. This is off by default. No other
profile or source permissions change. For eligible file/command captures
that return an archived result, a returned `observation_id` is a separate
short-lived immutable metadata receipt for that observation. Keep **both** IDs.

An explicit metadata lookup uses the actual returned identifiers:
```json
{"action":"expand","payload":{"capsule_id":"COPY_CAP_ID","observation_id":"COPY_OBSERVATION_ID","mode":"observation"}}
```
The response identifies the observation, full archived-text SHA-256 and size,
kind, source and query SHA-256 digests, and the observed execution status
for commands. The digest is not a provenance signature or an access
credential. Literal source, query and command arguments are not retained in
the volatile book. It only retains metadata and anchors; command text is
the archived UTF-8 display, not arbitrary raw stdout/stderr bytes.

To recover an original anchor, use both IDs together with the `anchor_id`
returned by that observation. Ordinary line or exact-byte expansion can
also validate both IDs. The original anchor metadata is independent of
later observations of identical text. If the archive was deleted, changed,
the pair is wrong, the receipt was evicted/expired, the physical state
directory changed, or the process was restarted or initialized again, the
observation lookup fails; no fallback to another observation and no rerun.
The normal content-ID archive read remains available under the existing
full server access. At most 32 metadata records / 256 KiB, 15 minutes,
FIFO eviction, no disk writes for the volatile book; no new archive
lifetime or retention guarantee. Do not share a full process between agents
or projects. The separate portable profiles do not gain this feature.
Owner-saved CLI IDs and full-process observation IDs are distinct and do not
interoperate. Disabling the environment setting and restarting removes the
volatile book. It does not erase the existing full archive.

These are integrity and recovery improvements, not a general token-saving
claim. An independently prepared local SQLite helper can be cheaper for
an equivalent immutable receipt workflow.
