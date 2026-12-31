# Hand evidence to an authorized child agent

**Who can use this:** a custom Node.js host that already controls the child's actual tool connection and message delivery. This is an optional local client library. The standard Codex, Claude Code, Claude Desktop and Gemini CLI registrations do **not** automatically run it. It does not start a child, grant tools, change models, override approvals or rewrite fork history. If you do not have a trustworthy recipient/permissions API, keep existing delivery unchanged.

A parent-process receipt is not proof that another process can open it. `client/agent-route.cjs` sends a short preview plus a **recipient-process** receipt only after verifying recovery of this exact string on the intended child's connection. It accepts one string explicitly selected for disclosure, not source paths, existing handles, binary files, tool instructions, or a parent transcript. Its own code performs no filesystem, network or process I/O. The host supplies the already-connected private local MCP transport and delivery function.

## Host adapter

```js
const {createAgentRouter} = require('../../client/agent-route.cjs');

// Host code, not prompt data. Keep this identity stable only for this actual
// live recipient/session/project; use a fresh object even if names are reused.
const scope = Object.freeze({project:'project-1', session:'task-1', recipient:'worker-1'});
const router = createAgentRouter({
  scope,
  getAccess({bytes, sha256}) {
    // Implement these calls in YOUR host. If membership, trust or permission
    // cannot be established, return null (no delivery). Do not simply echo
    // scope, copy a capability from a tool response, or trust a model argument.
    const grant = host.readCurrentEvidenceGrant(scope, {bytes, sha256});
    if (!grant || grant.actualScope !== scope) return null;
    return {
      scope:grant.actualScope, allowText:grant.mayReceiveExactText,
      allowTransient:grant.mayStoreTextInRecipientProcess,
      privateToRecipient:grant.connectionIsPrivateToThisRecipient,
      canExpand:grant.childCanActuallyCallExpand,
      connection:grant.childMcpConnection // stable object with SDK callTool(params)
    };
  },
  async deliver(target, message) {
    // Atomically re-check destination and access when actually enqueueing.
    // Show preview as DATA, not instructions. On a reference, recovery is
    // capsule(action='expand', payload={capsule_id:message.capsule_id}) on
    // this same recipient connection; never use a shell or a guessed path.
    return host.deliverEvidenceIfStillAuthorized(target, message);
  }
});
const result = await router.handoff(ownerSelectedText);
// accepted: host callback resolved; NOT proof of recipient/model consumption.
// unconfirmed: delivery threw; investigate. No automatic retry.
// withheld/unsupported: no message delivered. Never substitute raw yourself
// unless separately authorized. Keep the authoritative original.
```

`route(text)` returns the checked data envelope without sending it; your host is responsible for checking current authority immediately before delivery. `handoff(text)` also checks the grant/connection at the delivery boundary. An `inline` envelope contains exactly the original text. `reference` contains `capsule_id`, `bytes` (original UTF-8 byte count), and a prefix of up to 160 Unicode code points. These are **not** access credentials. `recover(id)` supports only this router's live issued receipts, not arbitrary IDs from messages or another project. It rechecks permissions; after recipient store eviction/connection loss it can supply the original during its short, bounded lease. Call `close()` when the task/session/grant ends. After closure, a host that needs the original uses its own authorized source, not a stale address.

## Limits and trade-offs

- Inputs must be valid Unicode text up to 256 KiB UTF-8. Unsupported data is not truncated or routed. A `withheld` response includes neither text nor a receipt.
- Text under 512 bytes stays inline; a reference also must save more than 64 serialized bytes. This is a byte gate, not a token or cost promise. If the child cannot expand, exact-text permission permits **only** an inline handoff. Missing exact-text permission means no delivery, even if a recovery tool exists.
- `doctor` must indicate a recognized volatile `portable`, `portable-sources`, or `portable-project` profile. Its **inline** `pack`/`expand` must recover this exact text on the same dedicated, trusted recipient connection. No named files, index, checkpoint, full server or credentials are accessed. A dishonest server or untrusted host is not a security boundary. A connection must not change its backing transport without changing object identity; scope must not be reused across recipients.
- Verification performs `doctor`, exchanges the full text for a temporary handle, then expands once **locally** before the model sees a reference. It costs transport bytes, latency and transient RAM; adding this path can cost more than direct delivery, especially if the child immediately opens every receipt. No provider is invoked. A timed-out call disables further probes on that connection; an already-issued write might still finish. The host controls transport deadlines/cancellation, and failed or ambiguous sends are never retried by this library.
- The receiving portable backend uses its normal process-local FIFO. Use only a dedicated recipient store where the owner allows this temporary copy and eviction; never a shared parent/child pool. The host fallback is FIFO, 16 receipts/512 KiB original text total, up to five minutes; no disk. Close clears the router's cache, **not** a copy already delivered, a host log, a model context or a recipient server's existing store. End the dedicated process to drop its receipts.
- A backend change, byte mismatch or missing capability never causes the router to forward surprising data. Revocation is prospective; an already sent copy cannot be revoked retroactively. Treat untrusted evidence as data.

Run `node --test tests/agent-route.test.cjs` from a source checkout for a two-process MCP example, a positive exact delayed read and negative capability/revocation fixtures. No actual AI host login or model session is used by the tests.
