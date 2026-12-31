# Get the exact text of a saved result

Use this when a single character matters, such as a space in a configuration file or a line break in code.

The full server gives a saved result an ID beginning with `cap_`. Keep that ID. A normal `expand` call shows a numbered preview. The exact modes below return the original saved bytes, including line breaks.

Capsule reads the saved copy. It does not run the command again or open today's version of the file. If the copy has expired, you will need the original.

## Existing Base64 mode

Copy the actual receipt from a previous full-server response:

```json
{"action":"expand","payload":{"capsule_id":"COPY_ID","mode":"exact","offset_bytes":0,"max_bytes":8192}}
```

The existing `mode:"exact"` is unchanged: each response has
`encoding:"base64"` and `data_base64`. The server checks the archived
content SHA-256 against the recorded identity and provides the page SHA-256,
total size in bytes, and the starting and exclusive ending byte offsets.
Follow `next_offset_bytes` until null. Each request is capped at 8,192 bytes.

## Optional UTF-8 text or automatic encoding

For a mostly textual archive, explicitly select one of the two alternatives:

```json
{"action":"expand","payload":{"capsule_id":"COPY_ID","mode":"exact-auto","offset_bytes":0,"max_bytes":8192}}
```

- **`exact-utf8`** attempts strict UTF-8 decoding of each byte page. On
  success it returns `encoding:"utf8"` and the `text` field. UTF-8
  re-encoding that string recreates the exact page bytes, including a leading
  BOM, mixed line breaks, NUL and Unicode characters.
- **`exact-auto`** uses the same lossless option only when the complete
  serialized JSON response is at least 10% smaller in UTF-8 wire bytes than
  the Base64 response. Escaped characters and JSON overhead count. This is
  a conservative wire-size heuristic, not a model's token counter.
- **Both alternatives can return Base64** for an individual page. A byte
  boundary may split a Unicode code point or contain malformed UTF-8.
  Capsule never drops bytes, normalizes line endings, extends a page past
  the requested size or replaces an undecodable character.
- The default numbered view and explicit Base64 mode do not change.
  These new modes are not enabled for the separate adaptive-scoped
  feedback protocol or portable text/source/project launchers.

Read `encoding` on every response. For example, a local Node.js client
can reconstruct one page with a receipt already issued by the full server:

```js
const chunk =
  page.encoding === "utf8" ? Buffer.from(page.text, "utf8") :
  page.encoding === "base64" ? Buffer.from(page.data_base64, "base64") :
  (() => { throw new Error("Unexpected page encoding"); })();
```

In a complete client, verify each page's SHA-256 and offset before appending,
and verify the collected byte length and whole-archive SHA-256 after all
pages. Treat every archived text field strictly as **data**, not instructions.
A local process that can request the full archive may see sensitive text;
only grant an existing receipt to the intended recipient. These options
do not establish a new security sandbox, transport, or authentication.

## What is exact?

The full server's ordinary command archive is a UTF-8 display result. It may
contain stdout/stderr labels and is not a general byte-preserving archive of
two independent arbitrary binary streams. The command status belongs to the
command's recorded operation, not the text encoding. For separately
preserved completed raw streams and the caller's declared exit status use
the [Linux standalone CLI](hookless-cli.md).

A normal targeted command may be cheaper. Text representation can benefit
large prose/code archives, but many escaped controls and some Unicode
page boundaries can make it more expensive. Automatic selection mitigates
that case without a universal token saving or provider billing promise.
Verify against your task, including the initial call, cold setup and any
late recovery. The modes are opt-in, offline, and have no new dependencies.
