# Capsule

[![CI](https://github.com/hakiyaka/capsule/actions/workflows/ci.yml/badge.svg)](https://github.com/hakiyaka/capsule/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Website](https://img.shields.io/badge/website-GitHub%20Pages-222?logo=github)](https://hakiyaka.github.io/capsule/)

**Give your AI the useful part, not the same long text again.**

<a id="capsule--local-first-mcp-context-compression"></a>
<a id="capsule-local-first-mcp-context-compression"></a>
<a id="why-capsule"></a>

## What it does

Capsule is an open-source tool that helps AI assistants work with long text without repeating the whole thing. It can show a short preview and let your AI ask for the exact original wording later.

It runs on your computer and connects to AI apps through MCP, a standard way for apps to use tools.

**Prefer the terminal?** Use the [standalone CLI](docs/hosts/hookless-cli.md) from the current source. No MCP server or hook is needed. On Linux, you can preview completed logs and recover their original text. An [optional Linux setup command](docs/hosts/hookless-cli.md#optional-codex-startup-guidance-linux) adds a Codex startup reminder; it does not skip approval.

In **v1.2.0**, the [new local tools](docs/hosts/index.md#optional-additions-in-this-working-tree) include safer test and error summaries, search inside a saved log without running it again, optional smaller exact-text recovery, and clearer local usage estimates.

## Example

Imagine you have a long festival schedule saved as a text file. You want to know when the ticket desk closes on Saturday. Instead of pasting the entire schedule into the chat, you can choose the file in advance with Capsule's optional [file reader](docs/hosts/named-sources.md). Your AI can find the passage around “Saturday” and ask for more, including the exact original text.

<a id="claude-and-gemini"></a>
<a id="portable-mcp-claude-code-claude-desktop-and-gemini-cli"></a>
<a id="full-local-codex-plugin"></a>
<a id="optional-full-codex-integration"></a>

## Supported apps

| AI app | Setup |
| --- | --- |
| Claude Code | [Text only](docs/hosts/claude-code.md) or [full local plugin](docs/hosts/multi-host.md) |
| Claude Desktop | [Get started](docs/hosts/claude-desktop.md) |
| Gemini CLI | [Get started](docs/hosts/gemini-cli.md) |
| Codex | [Get started](docs/hosts/codex.md) · `npm run codex:install` and `npm run codex:update` automatically authorize bundled Capsule hooks. |
| Antigravity | [Full local plugin](docs/hosts/multi-host.md) |
| T3 Code | [Local MCP server and provider hooks](docs/hosts/multi-host.md) |

The three Claude/Gemini apps above use a text-only connection by default. The optional [full local installer](docs/hosts/multi-host.md) supports T3 Code, Claude Code, Antigravity and Codex. It installs code that can read or edit files, run commands and make web requests.

From a trusted checkout, `npm run hosts:install` installs all four integrations and registers one per-user GitHub Releases check **every six hours**. The full installer authorizes bundled Capsule hooks where supported, including verified updates. The updater requires GitHub CLI (`gh`). [Setup, rollback and controls](docs/hosts/multi-host.md#automatic-releases) · `npm run updates:disable` stops automatic checks. Host policies still apply.

## Get started

<a id="install"></a>
<a id="requirements"></a>
<a id="checkout"></a>
<a id="local-plugin"></a>
<a id="codex-local-plugin-full-trust"></a>
<a id="codex-full-local-integration-full-trust"></a>

1. Install Node.js 18 or newer (the program Capsule runs on; your app may require a newer version).
2. On this [GitHub repository](https://github.com/hakiyaka/capsule), choose **Code → Download ZIP**, unzip it and keep the folder somewhere you won't move it.
3. Follow your app’s setup guide above, or try the [terminal guide](docs/hosts/hookless-cli.md).

The [v1.2.0 source release](https://github.com/hakiyaka/capsule/releases/tag/v1.2.0) includes the full installer, portable profiles and standalone CLI. Verify the [SHA-256 checksum](https://github.com/hakiyaka/capsule/releases/download/v1.2.0/capsule-1.2.0-source.zip.sha256) and [signed provenance](https://github.com/hakiyaka/capsule/releases/download/v1.2.0/capsule-1.2.0-source.zip.sigstore.json) before use. The public npm package named `capsule` is unrelated.

<a id="safety-contract"></a>
<a id="privacy"></a>

## Privacy and limits

The text-only connection does not read your files or run commands. Its temporary copies can expire or disappear when Capsule restarts; keep the original. If you choose a report, your AI app can request all of it. Your AI provider may still receive text through the app.

Capsule cannot undo information your AI already processed or guarantee a lower bill.

We checked real Claude Code and Gemini CLI connections on Linux. Claude Desktop settings and the local connection were tested, not its app interface. No hosted model conversations or provider bills were tested. [Verification details](docs/hosts/index.md#verified-scope-and-reproduction).

<a id="find-capsule"></a>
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

## Learn more

- [Website and guides](https://hakiyaka.github.io/capsule/) · [FAQ](https://hakiyaka.github.io/capsule/guide/faq.html)
- [Technical reference](docs/hosts/codex.md) · [Client integrations](docs/client-integration.md)
- [How we measure results](BENCHMARK.md) · [Privacy](PRIVACY.md) · [Security](SECURITY.md)
- [Contribute](CONTRIBUTING.md) · [Questions and ideas](https://github.com/hakiyaka/capsule/discussions) · [Release history](CHANGELOG.md)

Developers: run `npm run verify` to check the source and tests.
