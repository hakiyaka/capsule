# How much shorter was the output?

A shorter first reply can lead to more reading later. The full local server can show how much text it removed **and** how much it added.

Imagine that Capsule shortens a log by 900 characters. You then request another 200 characters to check a detail. Across those two changes, you read 700 fewer characters. If the follow-up adds 1,100 characters instead, the net reduction is −200. You read 200 more characters overall.

## Check your own project

Replace the example path with the full path to your project and call the `capsule` tool.

```json
{"action":"gain","payload":{"measurement":"signed-v2","project":"/explicit/project"}}
```

This optional report uses existing local records. It needs no extra permissions, model calls or network access.

| Field | How to read it |
| --- | --- |
| `raw_chars` | Characters captured before processing |
| `emitted_chars` | Characters returned after processing |
| `gross_reduced_chars` | All decreases added together |
| `gross_added_chars` | All increases added together |
| `net_chars` | Decreases minus increases. A negative number means the output grew. |
| `net_ratio` | Net change relative to the original size. `null` means there was no original size to divide by. |
| `input_events` | How many events the report considered |

The ordinary `gain`, `ledger`/`stats` and `insight` reports also show net change. The older `avoided` field counts only positive savings after totals are calculated. Adding that field across groups can hide increases. Use the net figures instead.

## What the numbers cover

- Each grouping adds up to the same total. Read one grouping at a time to avoid counting an event twice.
- The report considers up to 50,000 recent records. The size limit per event is 256 Mi characters. Missing or invalid sizes, dates and damaged records are excluded. Check the exclusion counts and the flag for a missing or malformed list.
- Each grouping shows up to 128 labels and puts the rest under `(other labels)`. The counts include those extra events. Shortening labels does not isolate users.
- `stats` and `ledger` leave their own responses out of the totals. A `gain` response appears in later measurements.

## Can I use this to predict my bill?

Use it to understand text volume. A token is a piece of text a model processes. Capsule estimates tokens by dividing characters by four and rounding up. The detailed report rounds each event separately. The older report rounds the totals. The estimates can differ even when character totals match.

Actual cost depends on the model, instructions, caching, retries, follow-up reads and final answer. Any displayed dollar figure is a hypothetical estimate. To compare two approaches, count everything needed to reach the same correct answer. [See the benchmark guide](../../BENCHMARK.md).
