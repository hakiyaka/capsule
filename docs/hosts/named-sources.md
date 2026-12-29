# Read an owner-selected report without sending the entire file

The standard portable entry never opens a supplied path. Use this *separate*
launcher only when you want the host to read from one or more specific local
UTF-8 files. It captures each file **once**, at startup. It cannot list
directories, accept a path in a tool call, watch or change the original, or
fetch a URL. The default portable server has no `source` action.

Use your host's normal stdio setup with absolute paths. For example, set
`command` to your Node executable and supply each of these values as a
separate argument (replace the two example paths, don't add shell quotes):

```json
["/path/to/capsule/mcp/portable-source-server.cjs",
 "--source", "build", "/path/to/my/build report.txt"]
```

Use the full physical file path, without symlinks or dot segments, in
directories you control. Do not bind a secrets file, home directory,
network share or a file someone else can swap while the server starts.
Windows paths must be drive-qualified. Startup rejects unreadable, oversized,
non-regular or invalid UTF-8 inputs as a unit; correct the local launch
settings and restart. Labels are unique, start with an ASCII letter, and
contain up to 32 letters, digits, underscores or hyphens.

- **Find a passage:** Send `{"action":"source","payload":{"operation":"find","label":"build","query":"FAIL:"}}`. Matching is literal and case-sensitive. The result returns a bounded excerpt at the first match plus its offset, or `match_offset: null`.
- **Read a page:** Send `{"action":"source","payload":{"operation":"read","label":"build","offset":0,"limit":512}}`. Follow `next_offset` until null to reconstruct the exact text, retaining line endings, BOM and Unicode. Offsets and limits count Unicode code points (not UTF-16 units or bytes).
- **Identify a snapshot:** `{"action":"source","payload":{"operation":"list"}}` returns the labels, byte counts, code-point counts and SHA-256 digests; it returns no text or paths. Compare the digest of the complete recovered UTF-8 bytes if needed.

At most eight source files are accepted, 256 KiB per file and 1 MiB total.
Each read is capped at 2,048 code points; each literal query is capped at
128. The same four inline-data actions remain available. The server does
not automatically send selected contents to a model, but a caller with access
to this process **can request all pages of every selected file**. Bind only
what you intend that host and its provider to see. Restart without a binding
to remove it; restart with the same path for an updated snapshot. Data the
host has already received is outside the server's control.

A short answer to a narrow question can require less visible text than
pasting an entire file. There is no guaranteed saving: startup, calls and
recovery pages still count on whatever boundary your host or provider uses.
