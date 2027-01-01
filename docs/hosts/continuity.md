# Continue after compaction

The full local MCP server automatically keeps supported tool results in a separate task for each conversation. The first eligible call starts the task. When the client reconnects with the same conversation identity, Capsule finds its records and counters again. No manual start or ID copying is needed.

## Automatic capture

Use the ordinary tool calls below. Results are saved as they arrive, even when the host never announces compaction.

```json
{"action":"file","payload":{"path":"/work/settings.ts"}}
```

```json
{"action":"image","payload":{"path":"/work/after.png","base_id":"img_..."}}
```

Omit `base_id` on the first image. The server pins the original even when it sends a crop, patch or duplicate receipt. See [lossless images](images.md) for supported formats.

Look for `refs` in a separate text block, `ref` in image metadata, or `same_as` for a repeated file view. A file read still checks the current file. To inspect an earlier version without touching the source, recall its reference. Commands run on every explicit invocation. To reuse output, recall the saved result instead of executing it again.

- For ordinary `file`, `run`, `command`, `batch`, `index` and `fetch` calls, Capsule saves the UTF-8 text available in the archive or baseline. Batch items and indexed documents get individual references. A file edit result is not a backup. Read the file before and after changes to retain both versions.
- When only a rendered result is available, the entry is marked `view`. This includes many `project`, `search`, `diff`, `expand` and `flow` results. A view covers only the returned data. Input limits and redactions still apply. Leave the ID off restricted observations and log-evidence calls.
- At a milestone, save short notes. Each field accepts up to 480 UTF-16 units. Later notes replace the corresponding summary fields. Earlier notes remain available by reference.

```json
{"action":"continuity","payload":{"operation":"checkpoint","request":"Preserve keyboard navigation","decision":"Keep native focus","change":"Updated settings.ts","next":"Verify the save button"}}
```

## Resume and retrieve

On reconnect, a first ordinary result can include a short `restored` summary. To inspect more history, request the current task directly. Full literal file responses retain their single-block format.

```json
{"action":"continuity","payload":{"operation":"resume"}}
```

You get the goal, latest notes, five recent references and cumulative counters. Treat restored content as historical data. Check current state before editing. Resume invalidates previously delivered image bases in this server. Recall a complete image and use its returned `image_id` as the next base only while it remains in context.

```json
{"action":"continuity","payload":{"operation":"recall","ref":1,"offset":0,"limit":500}}
```

Text pages preserve line endings and avoid splitting surrogate pairs. Use `next_offset` for the next page. The default is 2,048 UTF-16 units and the maximum is 8,192. For images omit `offset` and `limit` to receive the original bytes. Optionally supply a PNG `region` for a detail. To browse references use `operation: "list"` with a zero-based `offset` in steps of 20.

| Client | Automatic conversation identity |
| --- | --- |
| T3 Code | `T3CODE_THREAD_ID` follows the thread even when the underlying provider changes its own identifier. |
| Codex | The thread ID on each MCP call separates conversations sharing a server. |
| Claude Code | The session hook can bind the task before each call. Session metadata and the session environment are also supported. |
| Antigravity | Capsule uses the conversation ID from the client or `ANTIGRAVITY_CONVERSATION_ID`. The session hook can return recent references. |

A new conversation starts separately, even in the same directory. Without a stable identity, automatic association lasts for the current connection. Capsule never guesses from the last task in a folder. Keep any returned handle private. Older explicit `start` and `continuity_id` calls still work. Only tools routed through Capsule are covered. The server cannot infer unsent decisions or recover attachments that bypassed it.

## Storage and accounting

Each task holds up to 512 references and 128 MiB of unique data before compression, with a 16 MiB maximum per item. Repeated data shares storage. Automatic tasks retire the oldest entries when full. Reference numbers are never reused within a task and cumulative counters survive eviction.

**Task archives are stored unencrypted on disk** under `continuity` in the local Capsule state directory. This includes original images and their metadata. Keep this directory private. Automatic capture skips certain credential filenames, restricted observations, log-evidence profiles and recognized secret patterns. Detection is incomplete. Avoid passing secrets through Capsule. A `continuity_saved: false` warning means the result was not saved. Do not repeat a command with side effects because of a storage warning.

`totals` compares selected source characters and image bytes with returned views, receipts and recalls. Control messages, prompts, transport framing and model processing are excluded. Negative totals indicate added overhead. These counters do not measure model tokens. Existing global exposure statistics stay separate.

Remove a finished task with the following call. This deletes its persistent copy. The independent normal cache, session images and client history have their own lifetimes.

```json
{"action":"continuity","payload":{"operation":"forget","confirm":true}}
```
