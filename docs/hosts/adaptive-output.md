# When you keep reopening the same report

If you repeatedly ask for the full output of a command, a preview can add an extra step. Capsule can use those requests to decide when to show the next eligible result in full.

This option starts off. Use it only with a **dedicated full server for one trusted agent**. The agent must be allowed to see the complete output. It changes how Capsule displays results and leaves command permissions, hooks and the text-only and terminal setups unchanged.

**Try it.** Set `CAPSULE_ADAPTIVE_OUTPUT=1` in the full server's launch
environment. Do not set it on shared or multiplexed servers. First call:

```json
{"action":"adaptive","payload":{"operation":"open","cwd":"/absolute/path/to/your/project"}}
```

The reply contains an opaque `scope`. Do not share it, log it in a public
report, or pass it to subagents. For one command, copy it into the normal
request, using the same project working directory:

```json
{"action":"run","payload":{"command":"node","args":["report.cjs"],"cwd":"/absolute/path/to/your/project","adaptive_scope":"COPY_SCOPE"}}
```

If the first result was compact and you need the whole report, use ordinary
numbered expansion or exact byte pages; copy the returned `capsule_id`. For
example:

```json
{"action":"expand","payload":{"capsule_id":"COPY_ID","start_line":1,"end_line":1000,"max_chars":12000,"adaptive_scope":"COPY_SCOPE"}}
```

A complete numbered view earns feedback only when its reconstructed content
matches the original SHA-256. Cropped or partial line views do not. For
`mode:"exact"`, use the ordinary `offset_bytes` and `max_bytes` (up to
8192); verified, non-overlapping bytes count. Repeating a page twice does not.
At half the original bytes, or after a verified complete line view, the
**next matching scoped command** may return `route:"adaptive-full"`, the
original plain report, the real exit code and its receipt. It runs only once.
Retrieving a previous receipt does not execute its command again. The
preserved content is the full command tool's UTF-8 `# stdout` / `# stderr`
**display text**, not the original arbitrary binary streams. For byte-exact
recovery of completed raw streams, use the separate
[Linux CLI view](hookless-cli.md).

Only bounded plain, successful, otherwise compressed reports between 512
and 16,384 UTF-8 bytes are candidates. Explicit length limits win;
custom filters, structured JSON, recognized credentials, control characters,
error results and other unsupported profiles do not widen. These guards
are not a complete privacy classifier: never enroll a command if future full
output could be unsuitable for the recipient. Ordinary `expand` without
`adaptive_scope` still works for a genuine full-server receipt, under that
server's existing permissions. In the feedback scope only issued, tracked
receipts count; an ineligible or evicted one cannot train it.

The signal is for an identical command, arguments, options, and workspace
identity. It is consumed once, even if the next matching run fails. Unrelated
agents should have their own server process and never reuse a scope. Scope
tokens do not grant execution or additional filesystem access. Feedback adds
no disk storage; ordinary command archives still follow full-profile storage
and retention. At most 16 scopes, 32 tracked receipts per scope, and 32
disjoint byte ranges per receipt are remembered. Scopes expire after
15 minutes, on a new initialize, or on process restart. To clear feedback
while retaining the scope use `{"action":"adaptive","payload":{"operation":"reset","scope":"COPY_SCOPE"}}`.
Use `"close"` to revoke it altogether; neither operation erases ordinary archives.

**Measure the whole task.** If you always need the whole output, direct
ordinary execution is simpler and may be cheaper; for a fixed short fact,
a targeted standard tool is often better. This behavior is aimed at
uncertain follow-ups and can regress if the next result only needed a summary.
In the source checkout, `bench/adaptive-output-ab.py` exercises
those cases through real stdio servers, including opening/closing the adaptive
scope and delayed expansion. Local token counts are not provider invoices.
