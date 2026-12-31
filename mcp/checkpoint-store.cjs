"use strict";
// Linux-only, opt-in, single-record store. Caller paths belong to the local
// owner at launch, never to an MCP request. No legacy state or HOME discovery.
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomBytes } = require("node:crypto");
const C = fs.constants;
const LIMIT = 8192;
const NAME = "capsule-checkpoint.v1", LOCK = ".capsule-checkpoint.lock", TEMP = ".capsule-checkpoint.pending";
const MAGIC = Buffer.from("CPSNOTE1\0", "ascii"), MAX_META = 256;
const MAX_RECORD = MAGIC.length + 2 + MAX_META + LIMIT + 32;
const digest = bytes => createHash("sha256").update(bytes).digest();
const validScope = s => typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(s);
const validId = s => typeof s === "string" && /^ck_[0-9a-f]{32}$/.test(s);
const proc = fd => "/proc/self/fd/" + fd;
const at = (fd, name) => proc(fd) + "/" + name;
class CheckpointError extends Error {}
const fail = m => { throw new CheckpointError(m); };
const unavailable = () => fail("Checkpoint unavailable in this scope.");
const unsafe = () => fail("Dedicated private Linux directory and intact checkpoint required.");
const changed = () => fail("Checkpoint revision does not match.");
const sanitized = e => e instanceof CheckpointError ? e.message : "Checkpoint I/O unavailable.";
function trustDir(st, leaf) {
  if (!st.isDirectory() || (leaf
    ? st.uid !== process.getuid() || (st.mode & 0o7777) !== 0o700
    : ((st.uid !== 0 && st.uid !== process.getuid()) ||
      ((st.mode & 0o022) !== 0 && (st.mode & 0o1000) === 0)))) unsafe();
}
function openDir(name, leaf) {
  const fd = fs.openSync(name, C.O_RDONLY | C.O_NOFOLLOW | C.O_DIRECTORY);
  try { trustDir(fs.fstatSync(fd), leaf); return fd; } catch (e) { fs.closeSync(fd); throw e; }
}
function openRoot(location) {
  if (process.platform !== "linux" || typeof process.getuid !== "function" ||
      !C.O_NOFOLLOW || !C.O_DIRECTORY || !C.O_NONBLOCK) fail("Persistent checkpoint requires Linux and procfs.");
  if (typeof location !== "string" || !path.isAbsolute(location) || location === "/" ||
      path.resolve(location) !== location || location.includes("\0")) unsafe();
  const parts = location.slice(1).split("/");
  let root = openDir("/", false);
  try {
    if (!sameObject(fs.fstatSync(root, { bigint: true }), fs.statSync(proc(root), { bigint: true }))) unsafe();
    for (let i = 0; i < parts.length; i++) {
      const next = openDir(at(root, parts[i]), i === parts.length - 1);
      fs.closeSync(root); root = next;
    }
    return root;
  } catch (e) { fs.closeSync(root); throw e; }
}
const sameObject = (a, b) => a.dev === b.dev && a.ino === b.ino;
const sameFile = (a, b) => sameObject(a,b) &&
  ["uid", "mode", "nlink", "size", "ctimeNs", "mtimeNs"].every(k => a[k] === b[k]);
function inspectDirectory(root, ownLock = false) {
  // Never traverse or open any unrelated entry. In particular, a stranded
  // temp/lock blocks access instead of being treated as disposable user data.
  const d = fs.opendirSync(proc(root));
  try {
    for (let e; (e = d.readSync()) !== null;) {
      if (e.name === NAME && e.isFile()) continue;
      if (e.name === LOCK && ownLock && e.isFile()) continue;
      if (e.name === LOCK || e.name === TEMP) fail("Checkpoint busy or interrupted; stop writers and inspect the dedicated directory.");
      unsafe();
    }
  } finally { d.closeSync(); }
}
function ownedFile(fd, max) {
  const s = fs.fstatSync(fd, { bigint: true });
  if (!s.isFile() || s.uid !== BigInt(process.getuid()) || s.nlink !== 1n ||
      (s.mode & 0o7777n) !== 0o600n || s.size > BigInt(max)) unsafe();
  return s;
}
function textOf(bytes) {
  const s = bytes.toString("utf8");
  if (bytes.length > LIMIT || !Buffer.from(s, "utf8").equals(bytes))
    fail("Expected at most 8192 bytes of valid UTF-8.");
  return s;
}
function encode(scope, id, bytes) {
  const meta = Buffer.from(JSON.stringify([scope, id]), "ascii");
  const n = Buffer.alloc(2); n.writeUInt16BE(meta.length);
  const body = Buffer.concat([MAGIC, n, meta, bytes]);
  return Buffer.concat([body, digest(body)]);
}
function readExact(fd, buffer, position) {
  for (let n = 0; n < buffer.length;) {
    const k = fs.readSync(fd,buffer,n,buffer.length-n,position+n);
    if (k === 0) unavailable();
    n += k;
  }
}
function readRecord(root, scope, allowMissing) {
  let fd;
  try { fd = fs.openSync(at(root, NAME), C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK); }
  catch (e) { if (e.code === "ENOENT") { if (allowMissing) return null; unavailable(); } throw e; }
  try {
    const before = ownedFile(fd, MAX_RECORD);
    const h = MAGIC.length + 2, end = Number(before.size) - 32;
    if (end < h) unavailable();
    const prefix = Buffer.alloc(h); readExact(fd,prefix,0);
    if (!prefix.subarray(0,MAGIC.length).equals(MAGIC)) unavailable();
    const ml = prefix.readUInt16BE(MAGIC.length);
    if (ml > MAX_META || h + ml > end || end - h - ml > LIMIT) unavailable();
    // Enforce the owner-selected scope before reading the note body at all.
    const metaBytes = Buffer.alloc(ml); readExact(fd,metaBytes,h);
    let meta;
    try { meta = JSON.parse(metaBytes.toString("utf8")); } catch { unavailable(); }
    if (!Array.isArray(meta) || meta.length !== 2 || meta[0] !== scope || !validId(meta[1])) unavailable();
    const bytes = Buffer.alloc(end-h-ml), hash = Buffer.alloc(32);
    readExact(fd,bytes,h+ml); readExact(fd,hash,end);
    if (!sameFile(before, fs.fstatSync(fd, { bigint: true })) ||
        !sameFile(before, fs.lstatSync(at(root, NAME), { bigint: true })) ||
        !digest(Buffer.concat([prefix,metaBytes,bytes])).equals(hash)) unavailable();
    return { checkpoint_id:meta[1], sha256:digest(bytes).toString("hex"), bytes:bytes.length, text:textOf(bytes) };
  } finally { fs.closeSync(fd); }
}
function createPrivate(root, name) {
  const fd = fs.openSync(at(root, name), C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600);
  try { ownedFile(fd, 0); return fd; }
  catch (e) {
    // A restrictive umask may have made our new file unreadable. Do not
    // broaden its permissions or leave an invalid lock/pending file behind.
    try { unlinkOwn(root,name,fd); } finally { fs.closeSync(fd); }
    throw e;
  }
}
function unlinkOwn(root, name, fd) {
  // No recursive cleanup, and never remove a file substituted for ours.
  if (!sameObject(fs.fstatSync(fd, { bigint:true }), fs.lstatSync(at(root, name), { bigint:true }))) unsafe();
  fs.unlinkSync(at(root, name));
}
function selected(location, scope) {
  if (!validScope(scope)) fail("Invalid checkpoint scope.");
  const fixed = openRoot(location);
  try { inspectDirectory(fixed); } catch (e) { fs.closeSync(fixed); throw e; }
  function verifyPath() {
    if (closed) unavailable();
    const now = openRoot(location);
    try {
      if (!sameObject(fs.fstatSync(fixed, { bigint:true }), fs.fstatSync(now, { bigint:true }))) unavailable();
    } finally { fs.closeSync(now); }
  }
  let closed = false;
  return {
    read() {
      verifyPath(); inspectDirectory(fixed);
      return readRecord(fixed, scope, false);
    },
    change(note, previous, removing) {
      if (removing ? !validId(previous) : previous !== undefined && !validId(previous)) changed();
      if (!removing) {
        if (!Buffer.isBuffer(note) || note.length > LIMIT) fail("Expected at most 8192 bytes of valid UTF-8.");
        textOf(note);
      }
      verifyPath(); inspectDirectory(fixed);
      const lock = createPrivate(fixed, LOCK);
      try {
        inspectDirectory(fixed, true);
        const old = readRecord(fixed, scope, true);
        if (old ? old.checkpoint_id !== previous : previous !== undefined) changed();
        if (removing) {
          if (!old) changed();
          fs.unlinkSync(at(fixed, NAME)); fs.fsyncSync(fixed);
          return { forgotten: true };
        }
        const id = "ck_" + randomBytes(16).toString("hex");
        const fd = createPrivate(fixed, TEMP);
        let publishedByRename = false;
        try {
          fs.writeFileSync(fd, encode(scope, id, note)); fs.fsyncSync(fd);
          // No-clobber publication for the first checkpoint. The exclusive
          // cooperating-writer lock protects checked replacements and forget.
          if (old) { fs.renameSync(at(fixed, TEMP), at(fixed, NAME)); publishedByRename = true; }
          else fs.linkSync(at(fixed, TEMP), at(fixed, NAME));
        } finally {
          try { if (!publishedByRename) unlinkOwn(fixed, TEMP, fd); } finally { fs.closeSync(fd); }
        }
        fs.fsyncSync(fixed);
        return { checkpoint_id: id, sha256: digest(note).toString("hex"), bytes: note.length };
      } finally {
        try { unlinkOwn(fixed, LOCK, lock); fs.fsyncSync(fixed); } finally { fs.closeSync(lock); }
      }
    },
    close() { if (!closed) { closed = true; fs.closeSync(fixed); } },
  };
}
module.exports = { selected, validId, validScope, LIMIT, sanitized, fail };
