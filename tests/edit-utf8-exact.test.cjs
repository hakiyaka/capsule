"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const readline = require("node:readline");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const test = require("node:test");

const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

async function fixture(t, entries = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-utf8-fixture-"));
  const root = path.join(home, "work");
  const state = path.join(home, "state");
  const codex = path.join(home, "codex");
  fs.mkdirSync(root);
  fs.mkdirSync(codex);
  for (const [name, data] of Object.entries(entries)) {
    fs.writeFileSync(path.join(root, name), data, { mode: 0o600 });
  }
  const child = spawn(process.execPath, [path.join(__dirname, "../mcp/server.cjs"), "stdio"], {
    cwd: root,
    env: { ...process.env, HOME: home, CODEX_HOME: codex, CAPSULE_STATE: state, CAPSULE_VERBOSE_ERRORS: "0" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (part) => { stderr += part.toString("utf8"); });
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const exit = once(child, "exit");
  let seq = 0;
  async function rpc(method, params) {
    const id = ++seq;
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, id, params }) + "\n");
    const frame = await lines.next();
    assert.equal(frame.done, false, `server ended: ${stderr}`);
    const response = JSON.parse(frame.value);
    assert.equal(response.id, id);
    assert.ok(response.result, JSON.stringify(response));
    return response.result;
  }
  async function call(action, payload) {
    const reply = await rpc("tools/call", { name: "capsule", arguments: { action, payload } });
    const text = reply.content[0].text;
    let result;
    try { result = JSON.parse(text); } catch { result = text; }
    return { isError: reply.isError, result };
  }
  t.after(async () => {
    child.stdin.end();
    const [code] = await exit;
    assert.equal(code, 0, stderr);
    fs.rmSync(home, { recursive: true, force: true });
  });
  await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "utf8-exact-test", version: "1" } });
  await rpc("tools/list", {});
  return {
    root, state, call,
    read: (name) => fs.readFileSync(path.join(root, name)),
    write: (name, bytes) => fs.writeFileSync(path.join(root, name), bytes),
    exists: (name) => fs.existsSync(path.join(root, name)),
    path: (name) => path.join(root, name),
  };
}

function errorCode(reply, code) {
  assert.equal(reply.isError, true);
  assert.match(reply.result.error, new RegExp(code));
}
async function exact(f, id, wanted, page = 3) {
  let offset = 0;
  const chunks = [];
  do {
    const result = await f.call("expand", { capsule_id: id, mode: "exact", offset_bytes: offset, max_bytes: page });
    assert.equal(result.isError, false);
    const r = result.result;
    assert.equal(r.capsule_id, id);
    assert.equal(r.encoding, "base64");
    assert.equal(r.sha256, hash(wanted));
    assert.equal(r.size_bytes, wanted.length);
    assert.equal(r.offset_bytes, offset);
    const chunk = Buffer.from(r.data_base64, "base64");
    assert.equal(r.page_sha256, hash(chunk));
    assert.equal(r.end_offset_bytes, offset + chunk.length);
    assert.ok(chunk.length <= page);
    chunks.push(chunk);
    if (r.next_offset_bytes === null) break;
    assert.equal(r.next_offset_bytes, r.end_offset_bytes);
    assert.ok(r.next_offset_bytes > offset, "pagination must progress");
    offset = r.next_offset_bytes;
  } while (true);
  assert.deepEqual(Buffer.concat(chunks), wanted);
}

test("actual MCP rejects invalid UTF-8 before a multi-file edit, preview, or backup", async (t) => {
  const invalid = Buffer.from([0x61, 0x0a, 0xff, 0x62, 0x0a]);
  const valid = Buffer.from("old\n");
  const f = await fixture(t, { "first.txt": valid, "bad.txt": invalid, "KEEP.txt": "sentinel\n" });
  const payload = {
    root: f.root, files: [
      { path: f.path("first.txt"), ops: [["r", "old", "new"]] },
      { path: f.path("bad.txt"), ops: [["r", "a", "A"]] },
      { path: f.path("new.txt"), create: true, ops: [["e", "new\n"]] },
    ],
  };
  for (const operation of ["preview", "edit"]) {
    errorCode(await f.call("file", { ...payload, operation }), "CAPSULE_INVALID_UTF8");
    assert.deepEqual(f.read("first.txt"), valid);
    assert.deepEqual(f.read("bad.txt"), invalid);
    assert.equal(f.exists("new.txt"), false);
    assert.equal(f.read("KEEP.txt").toString(), "sentinel\n");
    const tx = path.join(f.state, "edit-transactions");
    assert.ok(!fs.existsSync(tx) || fs.readdirSync(tx).length === 0);
  }
  errorCode(await f.call("file", { path: f.path("bad.txt"), mode: "full" }), "CAPSULE_INVALID_UTF8");
});

test("actual MCP rejects NUL beyond the former 8 KiB scan and binary output", async (t) => {
  const binary = Buffer.concat([Buffer.alloc(9000, 0x61), Buffer.from([0, 0x62])]);
  const f = await fixture(t, { "binary.txt": binary, "valid.txt": "good\n" });
  errorCode(await f.call("file", { path: f.path("binary.txt"), mode: "full" }), "CAPSULE_BINARY_FILE");
  errorCode(await f.call("file", { operation: "edit", root: f.root, path: f.path("binary.txt"), ops: [["r", "a", "A"]] }), "CAPSULE_BINARY_FILE");
  errorCode(await f.call("file", { operation: "edit", root: f.root, path: f.path("valid.txt"), ops: [["e", "\0"]] }), "CAPSULE_BINARY_FILE");
  assert.deepEqual(f.read("binary.txt"), binary);
  assert.equal(f.read("valid.txt").toString(), "good\n");
});

test("actual MCP input rejects unpaired UTF-16 surrogate and preserves real replacement characters", async (t) => {
  const before = Buffer.from("literal \uFFFD — 🐈\n");
  const f = await fixture(t, { "unicode.txt": before });
  errorCode(await f.call("file", { operation: "edit", root: f.root, path: f.path("unicode.txt"), ops: [["e", "\uD800"]] }), "CAPSULE_INVALID_UNICODE");
  errorCode(await f.call("file", { operation: "edit", root: f.root, path: f.path("new.txt"), create: true, ops: [["e", "\uDC00"]] }), "CAPSULE_INVALID_UNICODE");
  assert.equal(f.exists("new.txt"), false);
  const baseline = await f.call("file", { path: f.path("unicode.txt"), start_line: 1, end_line: 1 });
  assert.equal(baseline.isError, false);
  const line = { operation: "edit", root: f.root, path: f.path("unicode.txt"), baseline_capsule_id: baseline.result.capsule_id };
  errorCode(await f.call("file", { ...line, ops: [["l", 1, 1, "\uD800"]] }), "CAPSULE_INVALID_UNICODE");
  errorCode(await f.call("file", { ...line, ops: [["l", 1, 1, "\0"]] }), "CAPSULE_BINARY_FILE");
  errorCode(await f.call("file", { operation: "edit", root: f.root, path: f.path("unicode.txt"), ops: [["e", "\uD800"], ["d", "\uD800"]] }), "CAPSULE_INVALID_UNICODE");
  assert.deepEqual(f.read("unicode.txt"), before);
  const edit = await f.call("file", { operation: "edit", root: f.root, path: f.path("unicode.txt"), ops: [["r", "literal", "kept"]] });
  assert.equal(edit.isError, false);
  assert.deepEqual(f.read("unicode.txt"), Buffer.from("kept \uFFFD — 🐈\n"));
});

test("actual MCP exact edit receipts preserve leading BOM, mixed EOL, Unicode and archived bytes", async (t) => {
  const before = Buffer.from("\uFEFF\uFEFFone\r\n中\n🐈\rlast");
  const after = Buffer.from("\uFEFF\uFEFFONE\r\n中\n🐈\rlast");
  const f = await fixture(t, { "doc.txt": before });
  const edit = await f.call("file", { operation: "edit", root: f.root, path: f.path("doc.txt"), ops: [["r", "one", "ONE"]] });
  assert.equal(edit.isError, false);
  const r = edit.result.files[0];
  assert.equal(r.before_sha256, hash(before));
  assert.equal(r.after_sha256, hash(after));
  assert.deepEqual(f.read("doc.txt"), after);
  await exact(f, r.exact_before, before);
  await exact(f, r.exact_after, after);
  f.write("doc.txt", "different source contents");
  await exact(f, r.exact_before, before, 5);
  await exact(f, r.exact_after, after, 5);
  const stale = await f.call("file", { operation: "undo", transaction_id: edit.result.transaction_id, confirm: true });
  assert.equal(stale.isError, true);
  assert.equal(f.read("doc.txt").toString(), "different source contents");
  // Byte parity alone does not authorize undo after an external write: the
  // integrated transaction also binds the committed inode and metadata.
  f.write("doc.txt", after);
  const externalRestore = await f.call("file", { operation: "undo", transaction_id: edit.result.transaction_id, confirm: true });
  assert.equal(externalRestore.isError, true);
  assert.deepEqual(f.read("doc.txt"), after);
  const clean = await fixture(t, { "doc.txt": before });
  const cleanEdit = await clean.call("file", { operation: "edit", root: clean.root, path: clean.path("doc.txt"), ops: [["r", "one", "ONE"]] });
  assert.equal(cleanEdit.isError, false);
  const undo = await clean.call("file", { operation: "undo", transaction_id: cleanEdit.result.transaction_id, confirm: true });
  assert.equal(undo.isError, false);
  assert.deepEqual(clean.read("doc.txt"), before);
});

test("actual MCP immutable baseline line ranges preserve CR, CRLF, LF and BOM", async (t) => {
  const before = Buffer.from("\uFEFFone\rβ\r\nthree\nlast");
  const after = Buffer.from("\uFEFFone\rΒ\r\nthree\nLAST");
  const f = await fixture(t, { "lines.txt": before });
  const baseline = await f.call("file", { path: f.path("lines.txt"), start_line: 1, end_line: 4 });
  assert.equal(baseline.isError, false);
  const edit = await f.call("file", { operation: "edit", root: f.root, path: f.path("lines.txt"), baseline_capsule_id: baseline.result.capsule_id, ops: [["l", 2, 2, "Β"], ["l", 4, 4, "LAST"]] });
  assert.equal(edit.isError, false);
  assert.deepEqual(f.read("lines.txt"), after);
  await exact(f, edit.result.files[0].exact_before, before, 7);
  await exact(f, edit.result.files[0].exact_after, after, 7);
  assert.equal((await f.call("file", { operation: "undo", transaction_id: edit.result.transaction_id, confirm: true })).isError, false);
  assert.deepEqual(f.read("lines.txt"), before);
});

test("exact mode is bounded and fails on archive hash mismatch", async (t) => {
  const source = Buffer.from("a🐈\r\nβ");
  const f = await fixture(t, { "file.txt": source });
  const baseline = await f.call("file", { path: f.path("file.txt"), start_line: 1, end_line: 2 });
  assert.equal(baseline.isError, false);
  const id = baseline.result.capsule_id;
  await exact(f, id, source);
  for (const params of [{ offset_bytes: -1 }, { offset_bytes: source.length + 1 }, { max_bytes: 0 }, { max_bytes: 8193 }, { offset_bytes: 1.5 }, { start_line: 1 }]) {
    errorCode(await f.call("expand", { capsule_id: id, mode: "exact", ...params }), "CAPSULE_EXACT_RANGE");
  }
  const eof = await f.call("expand", { capsule_id: id, mode: "exact", offset_bytes: source.length });
  assert.equal(eof.isError, false);
  assert.equal(eof.result.data_base64, "");
  assert.equal(eof.result.next_offset_bytes, null);
  fs.writeFileSync(path.join(f.state, "capsules", id + ".txt.gz"), zlib.gzipSync("different archive bytes"));
  errorCode(await f.call("expand", { capsule_id: id, mode: "exact" }), "CAPSULE_ARCHIVE_MISMATCH");
});
