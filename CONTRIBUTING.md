# Contributing to Capsule

When you shorten an output, show how a reader can get the original back. If part of the original will be lost, say exactly what will be missing before the user chooses that option.

A good test starts with a question. Can a reader find the failed order, see the surrounding lines and retrieve the complete report? Try the [1,000-line example](BENCHMARK.md#one-failed-order) with your change. Check what happens when the saved copy expires, too. A preview should always be easy to distinguish from the full text.

## Profile boundaries

The full local entry (`mcp/server.cjs`), including its established Codex
hook/configuration behavior, must remain compatible. The standalone `mcp/portable-server.cjs` is a restricted
stdio text interface. Do not add filesystem, shell, network, session-history,
pricing or persistent-memory actions to it to achieve apparent feature parity.
Do not import the full dispatcher into it. The separate named-source launcher
may read only operator-selected physical files at startup and serve bounded
immutable snapshots by label. A caller cannot switch profiles or grant new
paths. Keep these entry points independent and opt-in host configuration
examples explicit; never broaden tool approval automatically.

For changes to MCP lifecycle, schemas or host launchers, exercise the documented
protocol versions and both legacy handshake and modern discovery paths. Test
real stdio from an unrelated working directory, using synthetic inputs and
isolated homes. Include unknown/forbidden actions, expired handles, byte and
entry caps, invalid UTF-8/Unicode and named-source boundary cases. Protocol and
configuration tests do not establish authenticated GUI or model integration.

## Before submitting

1. Create a focused branch.
2. Add or update tests for behavior changes.
3. Run:

   ```sh
   npm run verify
   ```

4. Document user-visible changes in `CHANGELOG.md`.

Use [BENCHMARK.md](BENCHMARK.md) for supported local measurements. Compare equal
information requirements to a strong ordinary control, charging startup and
required recovery/follow-up operations as well as the first preview. Report
counterexamples, transport bytes and local token estimates separately from
provider-reported usage; do not claim provider billing or cross-host savings
from a local fixture.

Do not commit credentials, local state, generated capsules, machine-specific
absolute paths, user prompts, session databases, or personal benchmark data.
Benchmark receipts may keep reproducible aggregates and bounded sample metadata,
but must not include local roots, session filenames, or raw session content.

Use the shared primitives in `mcp/storage.cjs` for new local JSON state. Do not
reintroduce ad-hoc temporary-file names, direct state writes, or a second
general-purpose compression/router surface. Native `apply_patch`/Write/Edit/
Update remains preferred for small repository edits; temporary scripts are not
required for ordinary text changes.

Keep the product name `Capsule` and the MCP tool/server identifier `capsule`.
Existing Codex package/plugin identifiers, including `capsule` and
`capsule@personal`, require a documented compatibility plan before changing.
A new distribution name or executable must not silently change launch profile.

Pull requests should explain the problem, behavior before and after, test
evidence, portability impact, privacy impact, and any migration requirement.
