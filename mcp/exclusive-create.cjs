"use strict";

// Publish a fully written temporary inode by hard link, never rename over a
// destination. On Linux, walk a canonical parent from a directory descriptor
// (O_NOFOLLOW at each step), then keep all publication/cleanup relative to that
// descriptor. This avoids following a substituted symlink after preflight.
// Node has no openat2/renameat2/unlinkat primitives: this is not a sandbox
// against a malicious process with the same UID relocating directories or
// modifying file contents concurrently.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { readSnapshot, unlinkSnapshot } = require("./edit-atomic.cjs");

function conflict(message, code = "EEXIST") {
  return Object.assign(new Error(message), { code });
}

function lstatMaybe(target) {
  try {
    return fs.lstatSync(target, { bigint: true });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function sameInode(left, right) {
  return !!left && !!right && left.dev === right.dev && left.ino === right.ino;
}

function anchoredPath(fd, name = ".") {
  return `/proc/self/fd/${fd}/${name}`;
}

const anchored = process.platform === "linux" &&
  fs.constants.O_DIRECTORY !== undefined && fs.constants.O_NOFOLLOW !== undefined &&
  fs.existsSync("/proc/self/fd");

function checkDir(named, fd) {
  const stat = fs.fstatSync(fd, { bigint: true });
  const current = lstatMaybe(named);
  if (!current?.isDirectory() || !sameInode(stat, current) || fs.realpathSync(anchoredPath(fd)) !== named) {
    throw conflict(`creation parent changed: ${named}`, "ESTALE");
  }
}

function openLinuxParent(parent, makeParents, exclusive) {
  const flags = fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW;
  const fds = [];
  const made = [];
  const root = path.parse(parent).root;
  try {
    fds.push(fs.openSync(root, flags));
    let full = root;
    for (const component of path.relative(root, parent).split(path.sep).filter(Boolean)) {
      const parentFd = fds[fds.length - 1];
      const next = anchoredPath(parentFd, component);
      full = path.join(full, component);
      try {
        fds.push(fs.openSync(next, flags));
      } catch (error) {
        if (!makeParents || error.code !== "ENOENT") throw error;
        try {
          fs.mkdirSync(next, { mode: exclusive ? 0o700 : 0o777 });
          made.push({ name: next, stat: lstatMaybe(next), full });
        } catch (mkdirError) {
          if (mkdirError.code !== "EEXIST") throw mkdirError;
        }
        fds.push(fs.openSync(next, flags));
      }
      checkDir(full, fds[fds.length - 1]);
    }
    const fd = fds[fds.length - 1];
    checkDir(parent, fd);
    return {
      child(name) { return anchoredPath(fd, name); },
      check() { checkDir(parent, fd); },
      made: made.map(({ full, stat }) => ({ path: full, stat })),
      cleanupDirs() {
        for (const item of made.slice().reverse()) {
          try {
            const current = lstatMaybe(item.name);
            if (current?.isDirectory() && sameInode(current, item.stat)) fs.rmdirSync(item.name);
          } catch {}
        }
      },
      close() { for (const handle of fds.slice().reverse()) fs.closeSync(handle); },
    };
  } catch (error) {
    for (const item of made.slice().reverse()) {
      try {
        const current = lstatMaybe(item.name);
        if (current?.isDirectory() && sameInode(current, item.stat)) fs.rmdirSync(item.name);
      } catch {}
    }
    for (const fd of fds.slice().reverse()) fs.closeSync(fd);
    throw error;
  }
}

function openPortableParent(parent, makeParents) {
  // Only legacy create-if-missing on non-Linux. O_EXCL temp + fs.linkSync
  // still prevents replacement at the destination, but pathname checks do not
  // provide the Linux descriptor anchoring guarantee.
  const made = [];
  const missing = [];
  let current = parent;
  while (!lstatMaybe(current)) {
    missing.unshift(current);
    const next = path.dirname(current);
    if (next === current) throw conflict("no existing creation ancestor", "ENOENT");
    current = next;
  }
  if (fs.realpathSync(current) !== current || !lstatMaybe(current)?.isDirectory()) {
    throw conflict(`creation parent changed: ${current}`, "ESTALE");
  }
  try {
    for (const item of missing) {
      if (!makeParents) throw conflict(`missing creation parent: ${item}`, "ENOENT");
      try {
        fs.mkdirSync(item, { mode: 0o777 });
        made.push({ path: item, stat: lstatMaybe(item) });
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
      if (!lstatMaybe(item)?.isDirectory() || fs.realpathSync(item) !== item) {
        throw conflict(`creation parent changed: ${item}`, "ESTALE");
      }
    }
    const original = lstatMaybe(parent);
    function check() {
      if (!lstatMaybe(parent)?.isDirectory() || !sameInode(original, lstatMaybe(parent)) || fs.realpathSync(parent) !== parent) {
        throw conflict(`creation parent changed: ${parent}`, "ESTALE");
      }
    }
    check();
    return {
      child(name) { return path.join(parent, name); },
      check, made, close() {},
      cleanupDirs() { cleanPortableDirs(made); },
    };
  } catch (error) {
    cleanPortableDirs(made);
    throw error;
  }
}

function cleanPortableDirs(made) {
  for (const item of made.slice().reverse()) {
    try {
      const current = lstatMaybe(item.path);
      if (current?.isDirectory() && sameInode(current, item.stat) && fs.realpathSync(item.path) === item.path) fs.rmdirSync(item.path);
    } catch {}
  }
}

function openParent(parent, exclusive, makeParents) {
  if (anchored) return openLinuxParent(parent, makeParents, exclusive);
  if (exclusive) throw conflict("exclusive_create requires Linux descriptor-anchored creation", "ENOTSUP");
  return openPortableParent(parent, makeParents);
}

function validateTarget(target, root) {
  const resolved = path.resolve(target);
  if (resolved !== target) throw conflict("creation target must be canonical absolute path", "EINVAL");
  const relative = path.relative(root, target);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw conflict(`creation target outside root: ${target}`, "EACCES");
  }
}

function unlinkOwn(target, stat) {
  const current = lstatMaybe(target);
  if (current?.isFile() && sameInode(stat, current)) {
    fs.unlinkSync(target);
    return true;
  }
  return false;
}

function descriptorMatches(fd, snapshot) {
  const current = fs.fstatSync(fd, { bigint: true });
  if (!current.isFile() || !sameInode(current, snapshot.stat) ||
      Number(current.mode & 0o7777n) !== snapshot.mode || current.size !== BigInt(snapshot.bytes.length)) return false;
  const observed = Buffer.alloc(snapshot.bytes.length);
  let offset = 0;
  while (offset < observed.length) {
    const count = fs.readSync(fd, observed, offset, observed.length - offset, offset);
    if (!count) return false;
    offset += count;
  }
  const afterRead = fs.fstatSync(fd, { bigint: true });
  return sameInode(current, afterRead) && current.mode === afterRead.mode && current.size === afterRead.size &&
    current.mtimeNs === afterRead.mtimeNs && current.ctimeNs === afterRead.ctimeNs &&
    observed.equals(snapshot.bytes);
}

// The act of linking/unlinking a name can change ctime. Everything else
// (including single-link status, write time, identity and bytes) must remain
// the same as the already-closed private temporary file.
function matchesPublished(current, source) {
  return sameInode(current.stat, source.stat) &&
    current.stat.nlink === 1n &&
    ["mode", "uid", "gid", "size", "mtimeNs"].every(key => current.stat[key] === source.stat[key]) &&
    current.bytes.equals(source.bytes);
}

function createFile(target, bytes, { root = path.parse(target).root, exclusive = false, mode = 0o600, exactMode = exclusive } = {}) {
  validateTarget(target, root);
  if (!Buffer.isBuffer(bytes)) throw new TypeError("creation bytes must be Buffer");
  const parent = openParent(path.dirname(target), exclusive, true);
  const final = parent.child(path.basename(target));
  const temporary = parent.child(`.capsule-create-${process.pid}-${crypto.randomBytes(16).toString("hex")}.tmp`);
  let fd;
  let ownedStat;
  let closedSource;
  let published = false;
  let success = false;
  let closed = false;
  const release = () => {
    if (fd !== undefined && !closed) {
      closed = true;
      fs.closeSync(fd);
    }
  };
  try {
    parent.check();
    if (lstatMaybe(final)) throw conflict(`create target already exists: ${target}`);
    fd = fs.openSync(temporary, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o600);
    ownedStat = fs.fstatSync(fd, { bigint: true });
    fs.writeFileSync(fd, bytes);
    fs.fchmodSync(fd, mode);
    ownedStat = fs.fstatSync(fd, { bigint: true });
    if (exactMode && Number(ownedStat.mode & 0o7777n) !== mode) {
      throw conflict("requested create_mode is not supported exactly on this filesystem", "ENOTSUP");
    }
    if (process.platform === "win32") {
      // NTFS can defer link deletion and metadata updates while the writing
      // descriptor stays open. Finish it *before* publishing, then use fresh
      // stable, single-link snapshots rather than a pre-close fstat in the
      // undo manifest. This is only the legacy, non-anchored create path.
      fs.fsyncSync(fd);
      release();
      closedSource = readSnapshot(temporary);
      if (!sameInode(ownedStat, closedSource.stat) ||
          Number(ownedStat.mode & 0o7777n) !== closedSource.mode ||
          !closedSource.bytes.equals(bytes)) {
        throw conflict("creation temporary changed after close", "ESTALE");
      }
      ownedStat = closedSource.stat;
    }
    parent.check();
    if (!sameInode(ownedStat, lstatMaybe(temporary))) throw conflict("creation temporary changed", "ESTALE");
    // Atomic publication: EEXIST (including dangling symlink) is a refusal,
    // not an invitation to retry as an edit or overwrite the winner.
    fs.linkSync(temporary, final);
    published = true;
    if (!sameInode(ownedStat, lstatMaybe(final))) throw conflict("created inode changed", "ESTALE");
    parent.check();
    if (!unlinkOwn(temporary, ownedStat)) throw conflict("creation temporary changed", "ESTALE");
    if (closedSource) {
      const snapshot = readSnapshot(target);
      if (!matchesPublished(snapshot, closedSource)) throw conflict("created inode changed after publication", "ESTALE");
      snapshot.createdDirs = parent.made;
      snapshot.postClose = true;
      snapshot.release = release;
      success = true;
      return snapshot;
    }
    const stat = fs.fstatSync(fd, { bigint: true });
    const snapshot = { stat, bytes: Buffer.from(bytes), mode: Number(stat.mode & 0o7777n), createdDirs: parent.made };
    // Keep this private descriptor only until the transaction publishes every
    // file. Rollback can verify even a 000/write-only file without chmod.
    snapshot.matches = () => !closed && descriptorMatches(fd, snapshot);
    snapshot.release = release;
    success = true;
    return snapshot;
  } finally {
    let rollbackRefused = false;
    if (!success && published && ownedStat) {
      try {
        if (closedSource) {
          // If publication was interrupted before the private link was
          // removed, clear only that known inode first. Never remove a
          // changed, multiply-linked or unverifiable final entry.
          parent.check();
          unlinkOwn(temporary, ownedStat);
          const snapshot = readSnapshot(target);
          if (!matchesPublished(snapshot, closedSource)) rollbackRefused = true;
          else unlinkSnapshot(target, snapshot);
        } else {
          const snapshot = { stat: ownedStat, bytes, mode: Number(ownedStat.mode & 0o7777n) };
          if (!descriptorMatches(fd, snapshot) || !unlinkOwn(final, ownedStat)) rollbackRefused = true;
        }
      } catch { rollbackRefused = true; }
    }
    if (fd !== undefined) {
      try { if (ownedStat) unlinkOwn(temporary, ownedStat); } catch {}
      if (!success) release();
    }
    if (!success) parent.cleanupDirs();
    parent.close();
    if (rollbackRefused) throw conflict(`creation rollback refused changed file: ${target}`, "ESTALE");
  }
}

function rollbackCreated(target, snapshot, { exclusive = false } = {}) {
  // A rollback may only delete the exact inode Capsule created, if it still
  // has the committed mode/content. Never delete an unknown collision winner.
  const parent = openParent(path.dirname(target), exclusive, false);
  try {
    parent.check();
    const actual = parent.child(path.basename(target));
    const stat = lstatMaybe(actual);
    const refused = () => conflict(`creation rollback refused changed file: ${target}`, "ESTALE");
    if (snapshot.postClose) {
      // The Windows snapshot has no live writer. The normal exact unlink
      // guard rechecks bytes and every identity field, including timestamps.
      parent.check();
      unlinkSnapshot(target, snapshot);
    } else {
      if (!stat?.isFile() || !sameInode(stat, snapshot.stat) ||
          Number(stat.mode & 0o7777n) !== snapshot.mode || !snapshot.matches?.()) throw refused();
      parent.check();
      if (!unlinkOwn(actual, snapshot.stat)) throw refused();
    }
  } finally {
    snapshot.release?.();
    parent.close();
  }
  // Remove only the specific empty directories created for this transaction.
  // Never recursively remove a directory tree or any later content.
  if (!anchored) {
    cleanPortableDirs(snapshot.createdDirs || []);
    return;
  }
  for (const item of (snapshot.createdDirs || []).slice().reverse()) {
    let owner;
    try {
      owner = openParent(path.dirname(item.path), exclusive, false);
      const child = owner.child(path.basename(item.path));
      owner.check();
      const stat = lstatMaybe(child);
      if (stat?.isDirectory() && sameInode(stat, item.stat)) fs.rmdirSync(child);
    } catch {} finally { if (owner) owner.close(); }
  }
}

module.exports = { createFile, rollbackCreated, lstatMaybe, anchored };
