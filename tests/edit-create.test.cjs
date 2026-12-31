"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { spawn } = require("node:child_process");
const test = require("node:test");
const edit = require("../mcp/edit.cjs");
const { anchored, createFile, rollbackCreated } = require("../mcp/exclusive-create.cjs");

const emptyHash = crypto.createHash("sha256").update("").digest("hex");
function fixture(t) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "capsule-create-test-")));
  const root = path.join(tmp, "root");
  const outside = path.join(tmp, "outside");
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  return { tmp, root, outside, p: (name) => path.join(root, name) };
}

function writeRequest(root, target, extra = {}) {
  return { root, path: target, exclusive_create: true, ops: [["e", "created\n"]], ...extra };
}

test("legacy create:true remains create-if-missing, supports empty create, retains existing edit intent", (t) => {
  const { root, p } = fixture(t);
  const target = p("legacy.txt");
  const before = edit.edit({ root, path: target, create: true, expected_sha256: emptyHash, ops: [["e", ""]] }).response;
  assert.equal(before.files[0].created, true);
  assert.equal(fs.readFileSync(target).length, 0);
  if (process.platform !== "win32") assert.equal(fs.statSync(target).mode & 0o777, 0o666 & ~process.umask());
  const after = edit.edit({ root, path: target, create: true, expected_sha256: emptyHash, ops: [["e", "explicit change"]] }).response;
  assert.equal(after.committed, true);
  assert.equal(after.files[0].created, undefined);
  assert.equal(fs.readFileSync(target, "utf8"), "explicit change");
});

test("exclusive create empty file is a state change; existing empty or regular file and retry refuse", { skip: !anchored }, (t) => {
  const { root, p } = fixture(t);
  const target = p("exclusive-empty");
  const payload = writeRequest(root, target, { expected_sha256: emptyHash, ops: [["e", ""]] });
  const preview = edit.edit({ ...payload, operation: "preview" }).response;
  assert.equal(preview.committed, false);
  assert.equal(preview.files[0].created, true);
  assert.equal(fs.existsSync(target), false);
  const result = edit.edit(payload).response;
  assert.equal(result.committed, true);
  assert.equal(result.files[0].created, true);
  assert.equal(result.files[0].before_sha256, emptyHash);
  assert.equal(result.files[0].after_sha256, emptyHash);
  assert.equal(fs.readFileSync(target).length, 0);
  assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  const original = fs.statSync(target, { bigint: true });
  assert.throws(() => edit.edit(payload), { code: "EEXIST" });
  assert.throws(() => edit.edit(writeRequest(root, target, { expected_sha256: emptyHash })), { code: "EEXIST" });
  assert.equal(fs.statSync(target, { bigint: true }).ino, original.ino);
  fs.writeFileSync(target, "existing");
  assert.throws(() => edit.edit(writeRequest(root, target)), { code: "EEXIST" });
  assert.equal(fs.readFileSync(target, "utf8"), "existing");
});

test("batch preflight rejects occupied empty target before any file, checks exact SHA and modes", { skip: !anchored }, (t) => {
  const { root, p } = fixture(t);
  const occupied = p("empty");
  fs.writeFileSync(occupied, "", { mode: 0o600 });
  const files = [
    { path: p("nested/new.txt"), exclusive_create: true, ops: [["e", "first"]] },
    { path: occupied, exclusive_create: true, expected_sha256: emptyHash, ops: [["e", "second"]] },
  ];
  assert.throws(() => edit.edit({ root, files }), { code: "EEXIST" });
  assert.equal(fs.existsSync(p("nested")), false);
  assert.equal(fs.readFileSync(occupied).length, 0);
  assert.throws(() => edit.edit(writeRequest(root, p("a"), { expected_sha256: "0".repeat(64) })), /sha256 precondition/);
  assert.equal(fs.existsSync(p("a")), false);
  for (const mode of [0o1000, -1, 1.5, "0600", null]) {
    assert.throws(() => edit.edit(writeRequest(root, p("new"), { create_mode: mode })), /create_mode/);
  }
  assert.equal(fs.existsSync(p("new")), false);
  assert.throws(() => edit.edit({ root, path: occupied, create: true, create_mode: 0o644, ops: [["e", "stealth"]] }), /only supported for a missing/);
  assert.throws(() => edit.edit(writeRequest(root, occupied, { exclusive_create: "true" })), /exclusive_create must be boolean/);
  const output = edit.edit({ root, exclusive_create: true, files: [
    { path: p("nested/first"), create_mode: 0o644, ops: [["e", "first"]] },
    { path: p("nested/zero"), create_mode: 0o600, ops: [["e", ""]] },
  ] }).response;
  assert.equal(output.files.length, 2);
  assert.equal(fs.readFileSync(p("nested/first"), "utf8"), "first");
  assert.equal(fs.statSync(p("nested/first")).mode & 0o777, 0o644);
  assert.equal(fs.statSync(p("nested/zero")).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(p("nested/zero")).length, 0);
});

test("exclusive and legacy creation refuse occupied dangling symlink; outside parent rejected", { skip: !anchored }, (t) => {
  const { root, outside, p } = fixture(t);
  const outsideTarget = path.join(outside, "missing");
  fs.symlinkSync(outsideTarget, p("dangling"));
  assert.throws(() => edit.edit(writeRequest(root, p("dangling"))), { code: "EEXIST" });
  assert.throws(() => edit.edit({ root, path: p("dangling"), create: true, ops: [["e", "no"]] }), { code: "EEXIST" });
  assert.equal(fs.readlinkSync(p("dangling")), outsideTarget);
  fs.symlinkSync(outside, p("redirect"), "dir");
  assert.throws(() => edit.edit(writeRequest(root, p("redirect/new"))), /outside root/);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test("atomic link collision after preflight refuses and rolls back only the earlier created inode", { skip: !anchored }, (t) => {
  const { root, p } = fixture(t);
  const first = p("nested/first");
  const second = p("second");
  const link = fs.linkSync;
  let calls = 0;
  fs.linkSync = function(source, destination) {
    if (++calls === 2) fs.writeFileSync(second, "external winner", { flag: "wx", mode: 0o600 });
    return link(source, destination);
  };
  try {
    assert.throws(() => edit.edit({ root, exclusive_create: true, files: [
      { path: first, create_mode: 0, ops: [["e", "one"]] },
      { path: second, ops: [["e", "two"]] },
    ] }), { code: "EEXIST" });
  } finally {
    fs.linkSync = link;
  }
  assert.equal(calls, 2);
  assert.equal(fs.existsSync(first), false);
  assert.equal(fs.existsSync(p("nested")), false);
  assert.equal(fs.readFileSync(second, "utf8"), "external winner");
  assert.deepEqual(fs.readdirSync(root), ["second"]);
});

test("parent symlink substitution at publication never writes the redirected path", { skip: !anchored }, (t) => {
  const { root, outside, p } = fixture(t);
  const parent = p("parent");
  const moved = p("moved");
  fs.mkdirSync(parent);
  const link = fs.linkSync;
  fs.linkSync = function(source, destination) {
    fs.renameSync(parent, moved);
    fs.symlinkSync(outside, parent, "dir");
    return link(source, destination);
  };
  try {
    assert.throws(() => edit.edit(writeRequest(root, p("parent/target"))), { code: "ESTALE" });
  } finally {
    fs.linkSync = link;
  }
  assert.deepEqual(fs.readdirSync(outside), []);
  assert.deepEqual(fs.readdirSync(moved), []);
  assert.equal(fs.readlinkSync(parent), outside);
});

test("created inode rollback refuses unknown replacements even equal bytes", { skip: !anchored }, (t) => {
  const { root, p } = fixture(t);
  const target = p("target");
  const bytes = Buffer.from("same");
  const snapshot = createFile(target, bytes, { root, exclusive: true, mode: 0o600 });
  fs.renameSync(target, p("original"));
  fs.writeFileSync(target, bytes, { mode: 0o600 });
  assert.throws(() => rollbackCreated(target, snapshot, { exclusive: true }), { code: "ESTALE" });
  assert.equal(fs.readFileSync(target, "utf8"), "same");
  assert.equal(fs.readFileSync(p("original"), "utf8"), "same");
});

test("explicit exclusive_create unsupported platform refuses, not a legacy fallback", { skip: anchored }, (t) => {
  const { root, p } = fixture(t);
  assert.throws(() => edit.edit(writeRequest(root, p("exclusive"))), { code: "ENOTSUP" });
  assert.equal(fs.existsSync(p("exclusive")), false);
});

test("real stdio MCP exclusive empty, exact mode, collision and repeat contract", { skip: !anchored }, async (t) => {
  const { tmp, root, p } = fixture(t);
  const child = spawn(process.execPath, [path.join(__dirname, "../mcp/server.cjs")], {
    env: { ...process.env, CAPSULE_STATE: path.join(tmp, "state"), CODEX_HOME: path.join(tmp, "codex"), CAPSULE_VERBOSE_ERRORS: "0" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  t.after(() => child.kill());
  const pending = new Map();
  let id = 0;
  let stderr = "";
  child.stderr.on("data", (data) => { stderr += data; });
  const reader = readline.createInterface({ input: child.stdout });
  reader.on("line", (line) => {
    const message = JSON.parse(line);
    pending.get(message.id)?.(message);
  });
  function request(method, params) {
    return new Promise((resolve, reject) => {
      const key = ++id;
      const timer = setTimeout(() => reject(new Error(`MCP timeout: ${method}: ${stderr}`)), 5000);
      pending.set(key, message => { clearTimeout(timer); pending.delete(key); resolve(message); });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: key, method, params }) + "\n");
    });
  }
  assert.equal((await request("initialize", { protocolVersion: "2025-03-26", capabilities: {} })).result.serverInfo.name, "capsule");
  async function call(payload) {
    const result = (await request("tools/call", { name: "capsule", arguments: { action: "file", payload: { operation: "edit", ...payload } } })).result;
    return { error: result.isError, body: JSON.parse(result.content[0].text) };
  }
  const target = p("zero");
  const payload = writeRequest(root, target, { expected_sha256: emptyHash, create_mode: 0o640, ops: [["e", ""]] });
  const created = await call(payload);
  assert.equal(created.error, false);
  assert.equal(created.body.files[0].created, true);
  assert.equal(created.body.files[0].after_sha256, emptyHash);
  assert.equal(fs.statSync(target).mode & 0o777, 0o640);
  assert.equal(fs.readFileSync(target).length, 0);
  const repeat = await call(payload);
  assert.equal(repeat.error, true);
  assert.deepEqual(repeat.body, { error: "Error (EEXIST)" });
  const batch = await call({ root, exclusive_create: true, files: [
    { path: p("new"), ops: [["e", "one"]] },
    { path: target, ops: [["e", "two"]] },
  ] });
  assert.equal(batch.error, true);
  assert.deepEqual(batch.body, { error: "Error (EEXIST)" });
  assert.equal(fs.existsSync(p("new")), false);
  assert.equal(fs.readFileSync(target).length, 0);
  const updated = await call({ root, path: target, create: true, expected_sha256: emptyHash, ops: [["e", "edit"]] });
  assert.equal(updated.error, false);
  assert.equal(fs.readFileSync(target, "utf8"), "edit");
});
