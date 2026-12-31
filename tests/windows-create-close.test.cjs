"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const vm = require("node:vm");
const test = require("node:test");
const { statId, readSnapshot } = require("../mcp/edit-atomic.cjs");

const modulePath = require.resolve("../mcp/exclusive-create.cjs");

// Linux can exercise the Windows branch's control flow and ordering with the
// actual native file operations, but cannot emulate NTFS's metadata timing.
// On the real Windows CI jobs use the actual module as-is.
function closeBeforePublishBranch() {
  if (process.platform === "win32") return require(modulePath);
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(modulePath, "utf8"), {
    module, require: createRequire(modulePath), Buffer,
    process: { platform: "win32", pid: process.pid },
  }, { filename: modulePath });
  return module.exports;
}

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "capsule-close-create-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("Windows creation branch closes the writer before linking and returns a stable exact rollback snapshot", (t) => {
  const root = fixture(t);
  const target = path.join(root, "new.txt");
  const bytes = Buffer.from("created\r\n");
  const { createFile, rollbackCreated } = closeBeforePublishBranch();
  const originals = { open: fs.openSync, close: fs.closeSync, link: fs.linkSync };
  let writer;
  let closed = false;
  let linked = false;
  fs.openSync = function(name, flags, ...args) {
    const fd = originals.open(name, flags, ...args);
    if (typeof name === "string" && name.includes(".capsule-create-") && (flags & fs.constants.O_CREAT)) writer = fd;
    return fd;
  };
  fs.closeSync = function(fd) {
    const result = originals.close(fd);
    if (fd === writer) closed = true;
    return result;
  };
  fs.linkSync = function(src, dst) {
    assert.ok(writer !== undefined && closed, "temporary writer must be closed before publication");
    linked = true;
    return originals.link(src, dst);
  };
  let snapshot;
  try {
    snapshot = createFile(target, bytes, { root, mode: 0o600, exactMode: false });
  } finally {
    fs.openSync = originals.open;
    fs.closeSync = originals.close;
    fs.linkSync = originals.link;
  }
  assert.equal(linked, true);
  assert.equal(snapshot.postClose, true);
  assert.equal(snapshot.stat.nlink, 1n);
  assert.deepEqual(statId(snapshot.stat), statId(readSnapshot(target).stat));
  assert.deepEqual(snapshot.bytes, bytes);
  assert.deepEqual(fs.readdirSync(root), ["new.txt"]);
  rollbackCreated(target, snapshot);
  assert.deepEqual(fs.readdirSync(root), []);
});

test("Windows creation rollback refuses a later metadata change even if bytes and inode are unchanged", t => {
  const root = fixture(t);
  const target = path.join(root, "new.txt");
  const bytes = Buffer.from("same");
  const { createFile, rollbackCreated } = closeBeforePublishBranch();
  const snapshot = createFile(target, bytes, { root, exactMode: false });
  fs.utimesSync(target, 1000000000, 1000000000);
  const changed = statId(readSnapshot(target).stat);
  assert.throws(() => rollbackCreated(target, snapshot), /file changed/);
  assert.deepEqual(statId(readSnapshot(target).stat), changed);
  assert.deepEqual(fs.readFileSync(target), bytes);
});

test("Windows branch refuses a collision without overwriting or deleting the winner", t => {
  const root = fixture(t);
  const target = path.join(root, "winner.txt");
  const { createFile } = closeBeforePublishBranch();
  const link = fs.linkSync;
  fs.linkSync = function(src, dst) {
    fs.writeFileSync(target, "external", { flag: "wx" });
    return link(src, dst);
  };
  try {
    assert.throws(() => createFile(target, Buffer.from("ours"), { root, exactMode: false }), { code: "EEXIST" });
  } finally {
    fs.linkSync = link;
  }
  assert.equal(fs.readFileSync(target, "utf8"), "external");
  assert.deepEqual(fs.readdirSync(root), ["winner.txt"]);
});

test("Windows branch leaves a changed final inode and reports refusal rather than rolling it back", t => {
  const root = fixture(t);
  const target = path.join(root, "changed.txt");
  const { createFile } = closeBeforePublishBranch();
  const link = fs.linkSync;
  fs.linkSync = function(src, dst) {
    link(src, dst);
    fs.writeFileSync(dst, "external");
  };
  try {
    assert.throws(() => createFile(target, Buffer.from("ours"), { root, exactMode: false }), { code: "ESTALE" });
  } finally {
    fs.linkSync = link;
  }
  assert.equal(fs.readFileSync(target, "utf8"), "external");
  assert.deepEqual(fs.readdirSync(root), ["changed.txt"]);
});
