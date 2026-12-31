# Optional exact version delta for custom local hosts

`client/exact-delta.cjs` is a deliberately opt-in Node.js host library, not an
MCP tool, plugin hook, provider feature or automatically installed integration.
It does not read files, run commands, connect to a recipient, modify approval
settings, find source paths or inspect model contexts. It only serializes
already-authorized exact UTF-8 text. A sender and recipient decoder must live
inside the same trusted host process. Remote clients, model processes and
ordinary Codex, Claude Code, Claude Desktop or Gemini CLI installations are not
automatically compatible.

## Usage

The host creates the private, dedicated receiver and then binds one sender to
that exact live object. Both ends require explicit opt-in and independent live
access checks for the same immutable scope object and allowlisted logical
source labels. Labels are not filesystem paths.

```js
const { createExactDeltaReceiver, createExactDeltaSender } =
  require("capsule/client/exact-delta.cjs");

// Use actual, current owner/session permission checks here, not unconditional
// approvals. The scope and recipient are selected by the trusted host only.
const scope = Object.freeze({ session: currentHostSessionId });
const sources = ["build-log"];
const receiver = createExactDeltaReceiver({
  enabled: ownerEnabledExactDelta,
  scope, sources, allow: checkCurrentRecipientAccess,
});
const sender = createExactDeltaSender({
  enabled: ownerEnabledExactDelta,
  scope, sources, receiver, allow: checkCurrentSenderAccess,
});
try {
  const a = sender.prepare("build-log", firstAuthorizedText);
  // Pass the actual emitted wire to the chosen receiver. This can be a local
  // transport; the decoder must receive the unchanged frame.
  const ackA = receiver.receive(a.wire);
  const base = sender.acknowledge(ackA);
  const first = receiver.recover(base);

  // This is a new, separately authorized source observation, not a reread by
  // Capsule. A tiny/dense/unsupported baseline may favor the full packet.
  const b = sender.prepare("build-log", secondAuthorizedText, base);
  const ackB = receiver.receive(b.wire);
  const latest = receiver.recover(sender.acknowledge(ackB));

  // Use first/latest as data in the application; neither hashes nor offsets
  // are substitutes for human/model-required exact text.
} finally {
  sender.close(); // closes both ends; no persisted cache
}
```

The host access callbacks receive a frozen descriptor with the same scope,
source label, UTF-8 byte count, SHA-256 and operation. They must synchronously
return exactly true only for presently authorized data. The library rechecks
both sides at prepare, baseline use, receive, acknowledgement and recovery.
Revocation closes the pair. A receiver cannot be rebound, a different scope
object is rejected, and acknowledgements must be the real object emitted by
the paired decoder (a matching JSON object is not proof). Wire tampering,
replay, stale/evicted state and unauthorized use fail rather than silently
inventing an exact result. Missing available baseline at preparation selects an
independent full or dictionary frame. Do not retry an underlying command or
source read because a frame became unavailable.

The full, exact-line dictionary, repeat and sparse byte-splice routes use
versioned JSON packets with per-delivery random ticket and epoch. Every
materialized result is checked against its UTF-8 length, SHA-256 and the
selected original. CRLF, BOM, Unicode and mixed line endings are supported
without normalization; unpaired surrogates, NUL, binary/non-string values and
over-budget text are rejected. Maximum 32 KiB of text per record; 8 entries
and 128 KiB retained exact text per endpoint, 8 pending packets, 48 splices,
2,048 dictionary/anchor lines. A 10-minute absolute maximum lifetime and
explicit close apply. The in-memory pending envelopes add bounded memory
overhead; ordinary JS garbage collection is not secure zeroization.

The library is not an OS sandbox or external authorization system. An
untrusted component with arbitrary code execution in the same host process
is outside its security contract. Keep it private to the trusted host,
never expose prepare/receive/acknowledge/recover as model tools, never
multiplex recipients or use the same scope for unrelated work, and handle
captured secrets under the caller's preexisting policy.

## Savings boundary

Selection compares the actual serialized UTF-8 frame sizes; compact routes
must save at least 64 bytes and 10% against the full frame. This is transport
size, not a model tokenizer or billing guarantee. The receiver's local
acknowledgement proves exact reconstruction, never that a model read or
remembered the text. A host that materializes full text into a model prompt
may save no model tokens at all. Measure the real cold/changed/late-retrieval
session against a normal full transfer and the strongest equivalent ready
native helper, including the entire receiver/protocol overhead. Prototype
tests found gains on sparse warm updates against the stock full-server
path but did not beat the strongest equivalent ordinary helper over the
complete benchmark. No provider/model usage reduction is claimed.

## Test-run correctness

For the full local server's `test` projection, positive runner rows are
reported, never treated as proof of a successful command. Actual captured
exit code and signal remain separate metadata, including on raw fallback.
Failed/interrupted tests retain redacted complete output. On other test
captures all meaningful non-pass lines and stderr remain visible, or the
projection falls back to redacted original text if the budget is insufficient.
The conservative test projection takes priority over text-only custom filters.
The normal exact archive contract is unchanged; a newly typed redacted
passthrough does not reveal previously hidden archive handles.
