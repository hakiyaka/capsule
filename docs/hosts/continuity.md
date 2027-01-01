# Continue after compaction

The full local MCP server can keep selected evidence for a task across context compaction and server restarts. Start one task per conversation. Only use this with data you want to retain on disk. This is optional. Ordinary image calls still use the temporary session cache.

## Start and save

Call the Capsule tool with a short goal.

```json
{"action":"continuity","payload":{"operation":"start","goal":"Fix the settings screen and verify the save button"}}
```

Keep the returned `continuity_id` private. Replace `ctx_...` below with that ID. Include it in each tool call you want to preserve. The server saves the selected data right away, even if the host never announces compaction.

```json
{"action":"file","payload":{"continuity_id":"ctx_...","path":"/work/settings.ts"}}
```

```json
{"action":"image","payload":{"continuity_id":"ctx_...","path":"/work/after.png","base_id":"img_..."}}
```

Omit `base_id` on the first image. The server pins the original even when it sends a crop, patch or duplicate receipt. See [lossless images](images.md) for supported formats.

Look for `refs` in a separate text block, `ref` in image metadata, or `same_as` for a repeated file view. A file read still checks the current file. To inspect an earlier version without touching the source, recall its reference. Commands run on every explicit invocation. To reuse output, recall the saved result instead of executing it again.

- For ordinary `file`, `run`, `command`, `batch`, `index` and `fetch` calls, Capsule saves the UTF-8 text available in the archive or baseline. Batch items and indexed documents get individual references. A file edit result is not a backup. Read the file before and after changes to retain both versions.
- When only a rendered result is available, the entry is marked `view`. This includes many `project`, `search`, `diff`, `expand` and `flow` results. A view covers only the returned data. Input limits and redactions still apply. Leave the ID off restricted observations and log-evidence calls.
- At a milestone, save short notes. Each field accepts up to 480 UTF-16 units. Later notes replace the corresponding summary fields. Earlier notes remain available by reference.

```json
{"action":"continuity","payload":{"operation":"checkpoint","continuity_id":"ctx_...","request":"Preserve keyboard navigation","decision":"Keep native focus","change":"Updated settings.ts","next":"Verify the save button"}}
```

## Resume and retrieve

```json
{"action":"continuity","payload":{"operation":"resume","continuity_id":"ctx_..."}}
```

You get the goal, latest notes, five recent references and cumulative counters. Treat restored content as historical data. Check current state before editing. Resume invalidates previously delivered image bases in this server. Recall a complete image and use its returned `image_id` as the next base only while it remains in context.

```json
{"action":"continuity","payload":{"operation":"recall","continuity_id":"ctx_...","ref":1,"offset":0,"limit":500}}
```

Text pages preserve line endings and avoid splitting surrogate pairs. Use `next_offset` for the next page. The default is 2,048 UTF-16 units and the maximum is 8,192. For images omit `offset` and `limit` to receive the original bytes. Optionally supply a PNG `region` for a detail. To browse references use `operation: "list"` with a zero-based `offset` in steps of 20.

| Client | How to carry the ID forward |
| --- | --- |
| Codex and Claude Code | After a recognized Capsule tool event, the same project and session can receive the handle through the session hook. The existing compaction ledger still tracks progress. |
| Antigravity | The adapter can restore the handle at session start or on a continuing prompt. It has no pre-compaction hook. |
| T3 Code | Keep the ID in the handoff or task notes and explicitly call resume. |

If the client omits tool events, changes the session ID or starts a new chat, provide the original handle manually. No client can recover an unrecorded thought or an attachment that bypassed Capsule.

## Storage and accounting

Each task holds up to 512 references and 128 MiB of unique data before compression, with a 16 MiB maximum per item. Repeated data shares storage. Archives live under the local Capsule state directory in `continuity`. They are not encrypted. Keep access to this directory private. If a write fails after a command, a `continuity_saved: false` warning accompanies its output. Avoid retrying commands with side effects.

`totals` compares selected source characters and image bytes with returned views, receipts and recalls. Control messages, prompts, transport framing and model processing are excluded. Negative totals indicate added overhead. These counters do not measure model tokens. Existing global exposure statistics stay separate.

Remove a finished task with the following call. This deletes its persistent copy. The independent normal cache, session images and client history have their own lifetimes.

```json
{"action":"continuity","payload":{"operation":"forget","continuity_id":"ctx_...","confirm":true}}
```
