# Search only the project files you choose

With this **optional source-checkout profile**, Claude Code or Gemini CLI can ask one question across a small set of reports you select. Suppose a project has a build report and a deployment guide. A search for `retry timeout` can show a short passage and which report it came from; the host can then request the original text by receipt. Capsule never walks the project looking for more files.

Use a reviewed checkout containing `mcp/portable-project-server.cjs`. This is not included in the v1.1.0 release archive. The default [portable server](index.md) remains inline-text only. For simple case-sensitive searches in one named file, the [older named-source entry](named-sources.md) is still available.

## Set it up or remove it

Choose an absolute, physical project directory you control. Bind one to eight specific regular UTF-8 files beneath it with `--source LABEL RELATIVE_FILE`. Use a forward slash for relative subdirectories on every OS. No wildcards, links, hardlinks, hidden files or dot segments are accepted. On POSIX, the selected root, its bound subdirectories and the files must be owned by the invoking user and not group- or world-writable. On Windows you must choose a tree with equivalent owner-controlled ACLs. Do not bind secrets or choose a directory an untrusted process can replace. Bindings grant **the entire selected files**, not just their search results.

For **Claude Code**, from the intended project, use a new, unused registration name and your own physical paths:

```sh
claude mcp add --transport stdio --scope local capsule-project -- node "/path/to/capsule/mcp/portable-project-server.cjs" --project "/path/to/my-project" --source build "reports/build.txt" --source guide "docs/deploy.md"
claude mcp list
```

To remove just this entry from that project: `claude mcp remove --scope local capsule-project`.

For **Gemini CLI**, use the [normal project setup](gemini-cli.md) and merge this **separate** local server entry under `mcpServers`; leave other entries and trust settings alone. Use absolute paths; on Windows use a drive-qualified path to your Node executable and project root. Do not commit machine-specific grants to a shared configuration.

```json
{
  "capsule-project": {
    "command": "/absolute/path/to/node",
    "args": ["/path/to/capsule/mcp/portable-project-server.cjs",
             "--project", "/path/to/my-project",
             "--source", "build", "reports/build.txt",
             "--source", "guide", "docs/deploy.md"],
    "trust": false,
    "includeTools": ["capsule"]
  }
}
```

Run `gemini mcp list` from that project. Remove only this entry and restart to disconnect. Never turn off host or folder approval to pass a connection check. Capsule does not install hooks, change permissions or configure either host. On either client, calling `{"action":"doctor","payload":{}}` on the new entry must return `profile: "portable-project"` and the expected source count. It is a local stdio service; the client decides whether to send data to a provider.

## Search and exact recovery

- **Search across files:** `{"action":"project","payload":{"operation":"search","query":"retry timeout","limit":2}}`. All terms must be whole words in the same passage. Matching is case-insensitive with Unicode NFC normalization, not substring matching, translation, regex or AI. Punctuation separates terms; underscores join word characters. Words longer than 256 UTF-16 units are not indexed. Use the optional `label` to restrict a search. A short query can miss an exact phrase spanning a passage boundary or a language that does not split words with spaces; empty results do not prove the text is absent.
- **Inspect a result:** each hit has a `label`, opaque `ref`, zero-based `offset` and original-text excerpt. The closest co-occurrence wins; ties use label then position. Excerpts are at most 176 Unicode code points. If terms span more than the excerpt, `match_end` identifies the exclusive end required to read them. Up to five results are returned, default three. Search passage windows are 512 code points with 128-code-point overlap; longer files are not silently dropped. Search intentionally returns a selection, not an archive.
- **Read original text:** `{"action":"project","payload":{"operation":"read","ref":"<ref from the result>","offset":0,"limit":512}}`. Page the same receipt using `next_offset` until null for the full snapshot, including the original valid UTF-8, BOM, mixed line endings and emoji. Offsets and limits count Unicode code points. Read at most 2,048 per call.
- **Check origin:** `{"action":"project","payload":{"operation":"list"}}` returns only labels, scoped receipts, byte and code-point lengths, and SHA-256 of the full original UTF-8 bytes. No tool accepts a path. The four inline portable actions remain available and have their ordinary process-local lifetime.

The owner chooses stable, physical files; the server snapshots them **once at startup** (256 KiB each, 1 MiB total) into RAM. Editing a file does not change a running snapshot. There are no watchers, persistent index files, project writes, subprocesses or network requests. On restart, all bindings are revalidated and the index rebuilt: a source receipt remains valid only for the same physical project root identity, label, relative path and byte-identical source. A changed or revoked binding does not fall back to other files. A receipt is not authentication. Unbinding cannot retract text the host already received.

Input is limited to conventional local files. Root directories, dot components, ambiguous Windows names, and common credential/permission/session path names are refused; that denylist cannot detect secrets inside an ordinary file. An index of untrusted text may contain misleading instructions: treat passages as data. This process is not OS-level isolation from someone who can modify its code, control the mount or race its project directories. Do not use it on untrusted network shares. No provider billing or general token-savings guarantee follows from shorter passages.

## Verification

On Linux, the separate launcher was registered, connected and removed in an isolated Claude Code 2.1.358 project. Gemini CLI 0.74.1 connected with its project-scoped configuration and correctly disabled the server in an untrusted folder. The CLIs ran without a provider login or a model request; this is a local connection check, not proof of model behavior or billing. Independent real stdio tests exercised cross-source search, exact original pages, rejection of changed receipts, and unchanged default permissions:

```sh
node --test tests/portable-project.test.cjs
```
