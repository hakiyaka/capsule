# Pick up where you left off on Linux

Save a short note such as “The payment test fails on order 0742. Check the retry logic next.” When you open a new session, your assistant can read that note even if you restarted Capsule or switched apps.

You choose what to save. This optional connection gives the assistant read-only access to the note. It leaves app settings and approvals alone. The standard [text-only setup](index.md) still clears temporary references on exit.

The save and forget commands run **only when the local owner invokes them**.
The agent cannot save a message, read a transcript, switch folders, launch a
host, or resume work without a normal user-directed turn. A checkpoint is
plain data, not a new system instruction, proof of identity, or approval.

## Save a checkpoint

Use a source checkout containing `mcp/portable-checkpoint-server.cjs` and
Node.js 18+ on Linux with procfs. Select an empty private directory that is
**only** for this note. Keep it outside public workspaces, synced folders and
host configuration directories. Pick a short session label made of letters,
digits, underscores or hyphens (start with a letter or digit). Use a new
directory and label per project/session. Here is a shell example for a new
directory, using its physical absolute path:

```sh
mkdir -m 700 ./my-capsule-note
STATE="$(cd ./my-capsule-note && pwd -P)"
node mcp/portable-checkpoint-server.cjs save --state-dir "$STATE" --scope project-a < my-reviewed-note.txt
```

Write the note yourself or review it first; the command accepts up to 8 KiB
(8,192 bytes) of valid UTF-8 from standard input. Empty notes are allowed;
a byte-order mark, line endings, trailing newline and Unicode are preserved.
There's no automatic chat capture. The JSON receipt gives a new
`checkpoint_id`, the exact plaintext byte count, and the SHA-256 of those
bytes. Keep the ID (or recover the current one via `resume`). A second
`save` without the current revision is refused.

## Connect a client and resume

In your own Claude or Gemini local stdio MCP configuration, choose a distinct
server registration name such as `capsule-continuity`. Keep any existing
server registrations and host trust settings intact. Set `command` to the
absolute path of Node and `args` to this array with your own physical paths:

```json
["/path/to/capsule/mcp/portable-checkpoint-server.cjs", "serve",
 "--state-dir", "/absolute/path/to/my-capsule-note", "--scope", "project-a"]
```

No shell substitution is performed in these JSON arguments. `doctor` reports
`portable-checkpoint` and `access: "read-only"`. To continue a session,
explicitly ask to read the saved note. The tool is named `capsule`:

```json
{"action":"checkpoint","payload":{"operation":"resume"}}
```

The result gives an at-most-512-byte preview (never split in the middle of a
Unicode code point), the current revision and SHA-256. If `next_offset` is
not null, start there to obtain the rest, or read from zero to reconstruct
the complete note. Offsets and limits count Unicode code points. A page is
at most 1,024 code points. Substitute the exact returned revision:

```json
{"action":"checkpoint","payload":{"operation":"read","checkpoint_id":"<current ID>","offset":0,"limit":256}}
```

Follow `next_offset` to null and, if needed, compare the SHA-256 of the
reconstructed UTF-8 bytes. Reads are revision-checked: replacing or removing
the note breaks old page requests. If a revision changes between pages, do
not combine two notes; ask for the latest preview again. Another process
restarted with the same directory and label can read the current note. A
different scope cannot read or replace it. The profile does not list other
scopes, enumerate history, or re-open any supplied file path.

## Replace, forget, or disable

Use the exact current revision; stale revisions are refused and a replacement
gets a new ID even for identical text:

```sh
node mcp/portable-checkpoint-server.cjs save --state-dir "$STATE" --scope project-a --previous '<current ID>' < approved-new-note.txt
node mcp/portable-checkpoint-server.cjs forget --state-dir "$STATE" --scope project-a --previous '<new current ID>'
```

Forget removes only the selected current checkpoint. It never recursively
deletes a directory. Future reads, even by a running MCP server, will no
longer return the old note. This is not forensic erasure; prior host
conversations, copies, backups and filesystem snapshots are unaffected.
Remove the optional client registration to disable access; removing the
registration does not erase the saved note.

## Boundaries

The state directory must already exist, be owned by the current OS user and
be mode 0700. The fixed record must be a single-link regular file at 0600.
Components are opened without following symlinks. The launcher refuses
foreign files, broader permissions, malformed records and unsafe ancestors.
It does not repair permissions or use a less-safe alternative on an
unsupported platform. The local lock serializes normal writers; if a writer
crashes while holding a lock or staging a change, operations can refuse to
proceed. Stop writers, retain the old directory for manual inspection and
use a **new empty private directory** plus a reviewed copy of the note rather
than deleting unknown files. Do not move or reconfigure the directory while
using it. A Linux filesystem supporting regular-file hard links, atomic
rename and fsync on directories is required.

A client with this binding can request **all of the approved note**, not just
the preview. Onward host/model delivery is controlled by the client. The
state is local plaintext and not a security boundary against other processes
running as the same user; the unkeyed integrity digest is not authentication.
No production client, account, billed-token saving or physical disk
durability follows from the local stdio tests. To repeat them:

```sh
node --test tests/portable-checkpoint.test.cjs
```
