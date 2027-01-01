# Capsule

[Türkçe](README.tr.md) · [Get started](docs/hosts/index.md) · [Download v1.5.0](https://github.com/hakiyaka/capsule/releases/tag/v1.5.0)

<a id="capsule--local-first-mcp-context-compression"></a>
<a id="capsule-local-first-mcp-context-compression"></a>
<a id="why-capsule"></a>
<a id="what-it-does"></a>
<a id="example"></a>
<a id="what-you-can-do"></a>

## 81% fewer tokens in our test

Across [15 commands](BENCHMARK.md#token-savings), Capsule cut the output shown to the AI from **32,218 tokens to 6,123**.

```text
Without Capsule  ████████████▌ 100 tokens
With Capsule     ██▍            19 tokens
```

We recovered **all 15 original results** exactly.

Capsule shows your AI the important parts of long results first. That leaves more room in the conversation, and you can still get the full text back.

In the [image test](docs/hosts/images.md), Capsule sent only the changed area in **7 of 10 screenshots**. All ten matched the originals pixel for pixel.

Capsule automatically saves file versions, command results and original images locally so you can [continue the same conversation after a context reset](docs/hosts/continuity.md).

*Savings vary by task.*

> We gave two tools the same [1,000-line sample report](BENCHMARK.md#one-failed-order). The other tool’s summary showed “0 errors.” Capsule caught the **double charge on order 0742**.

<a id="claude-and-gemini"></a>
<a id="portable-mcp-claude-code-claude-desktop-and-gemini-cli"></a>
<a id="full-local-codex-plugin"></a>
<a id="optional-full-codex-integration"></a>
<a id="supported-apps"></a>
<a id="install"></a>
<a id="get-started"></a>
<a id="requirements"></a>
<a id="checkout"></a>
<a id="local-plugin"></a>
<a id="codex-local-plugin-full-trust"></a>
<a id="codex-full-local-integration-full-trust"></a>
<a id="safety-contract"></a>
<a id="privacy"></a>
<a id="privacy-and-limits"></a>

**[Install Capsule](docs/hosts/multi-host.md)** for T3 Code, Claude Code, Antigravity or Codex.

[See your own savings](docs/hosts/signed-metrics.md) · Ask your assistant “How much did Capsule shorten the results in my project?”

<a id="find-capsule"></a>
<a id="learn-more"></a>
<a id="documentation-and-support"></a>
<a id="measure-the-workload-not-just-the-compact-view"></a>
<a id="what-it-covers"></a>
<a id="what-the-full-plugin-covers"></a>
<a id="what-the-full-codex-profile-covers"></a>
<a id="the-action-surface"></a>
<a id="full-codex-action-surface"></a>
<a id="opt-in-client-integrations-current-checkout"></a>
<a id="lossless-web-mode"></a>
<a id="full-codex-lossless-web-mode"></a>
<a id="benchmarks-and-verification"></a>
<a id="repository-map"></a>
<a id="contributing"></a>

[See the results](BENCHMARK.md#token-savings) · [Privacy](PRIVACY.md) · [Security](SECURITY.md) · [Contribute](CONTRIBUTING.md)

<details>
<summary>Download and verify</summary>

[Source ZIP](https://github.com/hakiyaka/capsule/releases/download/v1.5.0/capsule-1.5.0-source.zip) · [Checksum](https://github.com/hakiyaka/capsule/releases/download/v1.5.0/capsule-1.5.0-source.zip.sha256) · [Signed build record](https://github.com/hakiyaka/capsule/releases/download/v1.5.0/capsule-1.5.0-source.zip.sigstore.json)

Run `npm run verify` from the extracted folder to check the code and tests.

</details>
