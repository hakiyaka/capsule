# Choose how to use Capsule

Start with the question you want answered. Then choose how much your assistant needs to see.

| I want to… | Start here | What the assistant can access |
| --- | --- | --- |
| Shorten text already in a chat | [Claude Code](claude-code.md), [Claude Desktop](claude-desktop.md) or [Gemini CLI](gemini-cli.md) | Only the text you supply |
| Find one line in a long report | [Select a file](named-sources.md) | A copy of each file you choose at startup |
| Find where a setting appears in my project | [Search selected project files](project-search.md) | Up to eight files you choose |
| Inspect the results of a finished command | [Terminal guide](hookless-cli.md) | Saved output you provide on Linux |
| Let my assistant work with files, commands and saved results | [Full installation](multi-host.md) | Your local account's file, command and network access |

**Unsure? Start with text only.** You can add access to files later. A connected app can request the complete contents of a shared file.

## Installation and availability

Download [Capsule v1.8.0](https://github.com/hakiyaka/capsule/releases/tag/v1.8.0), check the release files and unzip the archive. Use Node.js 18 or newer. Some apps require a newer version. The public npm package named `capsule` is unrelated.

Three terms will help you follow the setup guides.

- **MCP** is the standard that lets your AI app call a local tool such as Capsule.
- A **server** is the program that answers those calls. Here it runs on your computer.
- A **hook** is a script that runs at a particular moment, such as when a session starts or a tool finishes.

The full installer supports [Codex](codex.md), Claude Code, Antigravity and T3 Code. It checks for signed releases every six hours. Read the [permissions and update controls](multi-host.md#automatic-releases) before installing.

## Three distinct local profiles

If your app asks which file to launch, use the one that matches your choice.

| Setup | File to launch | Limits |
| --- | --- | --- |
| Text only | `mcp/portable-server.cjs` | No file reads, commands, network requests or saved history |
| Selected reports | `mcp/portable-source-server.cjs` | You supply file paths at startup. The assistant can request copies by label only. |
| Full tools | `mcp/server.cjs` | The server can edit files, run commands and make web requests. Use it only in a trusted environment. |

Each setup offers a tool called `capsule`. Your app may add a prefix. If you already have a tool with that name, check where it points before changing it.

## The four data-only actions

For the text-only setup, ask your assistant to run Capsule's `doctor` action. A successful response includes `"profile": "portable"`.

| Action | What it does |
| --- | --- |
| `doctor` | Checks the connection and identifies your setup |
| `discover` | Lists the available actions and limits |
| `pack` | Returns a short preview and a temporary reference to the text |
| `expand` | Retrieves the exact text using that reference |

For a direct tool call, use `{"action":"doctor","payload":{}}`.

Capsule accepts up to 256 KiB of UTF-8 text per entry and holds at most 32 entries or 1 MiB in this setup. Older entries can expire as new ones arrive. Restarting the server clears the copies. Keep the originals.

Using `pack` sends all the supplied text once. For a file that has never been in the conversation, try a [selected report](named-sources.md) so the assistant can request only the passage it needs.

<a id="optional-additions-in-this-working-tree"></a>

## What you can do next

| Task | Guide |
| --- | --- |
| Compare screenshots or inspect part of a photo | [Lossless images](images.md) |
| Continue a task after context compaction or a restart | [Task recovery](continuity.md) |
| Read the lines surrounding a search result | [Short passages](search-passages.md) |
| Recover a saved result with its line breaks intact | [Exact recovery](exact-recovery.md) |
| Find a line in a completed Linux command without running it again | [Search saved output](hookless-cli.md#find-a-line-in-an-existing-receipt) |
| Leave a note for your next session | [Linux checkpoints](checkpoints.md) |
| Keep a record of when a command ran or a file was read | [Observations](observations.md) |
| See when shorter replies actually reduce the total text exchanged | [Local measurements](signed-metrics.md) |
| Avoid repeatedly shortening results that you keep reopening | [Adaptive output](adaptive-output.md) |

Building your own app? See [sharing evidence with another agent](recipient-routing.md), [sending only changed text](exact-delta-client.md) and the [integration reference](../client-integration.md).

## Verified scope and reproduction

- **Windows, v1.2.0.** The release test upgraded isolated profiles for T3 Code, Claude Code, Antigravity and Codex. We checked each configured server, searched for a test passage and recovered the original UTF-8 bytes. The three native plugins also ran 17 hook handlers on sample inputs. T3 Code uses its agent's hooks.
- **Linux, text-only setup.** We checked local connections with Claude Code 2.1.358 and Gemini CLI 0.74.1. The Gemini test also exercised the tool call without sending a model prompt.
- **Claude Desktop.** We checked the configuration format for Windows and macOS and tested the server independently. We did not run the desktop interface.

Run `npm run smoke:portable-package` for offline packaging checks. Run `npm run test:hosts` to test the full integrations with all four command-line apps installed. Neither test measures a provider bill. See [how the tests work](../../BENCHMARK.md).
