"use strict";

// Optional owner-side startup adapter. No tool call below accepts a pathname;
// the lookup table is built once from explicit local launch arguments.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { TextDecoder } = require("node:util");

const LIMITS = Object.freeze({ files: 8, fileBytes: 256 * 1024, totalBytes: 1024 * 1024, page: 2048, query: 128 });
const LABEL = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;

function fail(reason) { throw new Error(reason); }
function samePath(a, b) { return path.relative(a, b) === ""; }
function sameFile(a, b) { return a.dev === b.dev && a.ino === b.ino; }

function parseBindings(argv) {
  if (!Array.isArray(argv) || !argv.length || argv.length % 3 || argv.length > 3 * LIMITS.files) {
    fail("Specify one to eight --source LABEL ABSOLUTE_FILE triples");
  }
  const labels = new Set();
  const bindings = [];
  for (let i = 0; i < argv.length; i += 3) {
    const [flag, label, file] = argv.slice(i, i + 3);
    if (flag !== "--source" || typeof label !== "string" || !LABEL.test(label) || labels.has(label)) {
      fail("Invalid or duplicate source label");
    }
    if (typeof file !== "string" || !path.isAbsolute(file) || file.includes("\0") ||
        (process.platform === "win32" && (!/^[A-Za-z]:[\\/]/.test(file) || file.slice(2).includes(":"))) ||
        file.split(/[\\/]/).some(segment => segment === "." || segment === "..")) {
      fail("Source must use an absolute physical file path without dot segments");
    }
    labels.add(label);
    bindings.push({ label, file: path.resolve(file) });
  }
  return bindings;
}

function capture(file, remainingBytes, projectSelection) {
  let fd;
  try {
    if (!samePath(fs.realpathSync.native(file), file)) fail("Invalid physical file");
    const selected = fs.lstatSync(file);
    if (selected.isSymbolicLink() || !selected.isFile()) fail("Not a regular file");
    if (projectSelection && (selected.nlink !== 1 || selected.mode !== projectSelection.mode || !sameFile(selected, projectSelection))) fail("Changed binding");
    const upper = Math.min(LIMITS.fileBytes, remainingBytes);
    if (selected.size > upper) fail("Source exceeds byte limit");
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || !sameFile(selected, opened) || (projectSelection && (opened.nlink !== 1 || opened.mode !== projectSelection.mode)) || opened.size !== selected.size ||
        !samePath(fs.realpathSync.native(file), file) || !sameFile(fs.lstatSync(file), opened)) {
      fail("Changed source");
    }
    // Allocate only selected.size + 1, and never stream beyond that bound.
    const bytes = Buffer.alloc(opened.size + 1);
    let size = 0;
    while (size < bytes.length) {
      const got = fs.readSync(fd, bytes, size, bytes.length - size, size);
      if (!got) break;
      size += got;
    }
    const after = fs.fstatSync(fd);
    if (size !== opened.size || after.size !== opened.size || (projectSelection && (after.nlink !== 1 || after.mode !== projectSelection.mode)) || after.mtimeMs !== opened.mtimeMs ||
        after.ctimeMs !== opened.ctimeMs) fail("Changed source");
    const value = bytes.subarray(0, size);
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(value);
    if (text.includes("\0")) fail("NUL is not supported");
    return { bytes: size, chars: Array.from(text), text, sha256: createHash("sha256").update(value).digest("hex") };
  } catch {
    // Do not echo paths, file contents, or host error strings into protocol logs.
    fail("Source must be a stable, bounded regular UTF-8 file at its physical path");
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function optionsOnly(obj, keys) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj) || Object.keys(obj).some(k => !keys.includes(k))) {
    fail("Invalid source arguments");
  }
}

function integer(value, def, min, max) {
  if (value === undefined) return def;
  if (!Number.isSafeInteger(value) || value < min || value > max) fail("Value outside supported range");
  return value;
}

function createSourceSnapshots(argv) {
  const snapshots = new Map();
  let totalBytes = 0;
  for (const { label, file } of parseBindings(argv)) {
    const data = capture(file, LIMITS.totalBytes - totalBytes);
    totalBytes += data.bytes;
    snapshots.set(label, data);
  }
  const receipt = (label, data) => ({ label, bytes: data.bytes, code_points: data.chars.length, sha256: data.sha256 });
  function page(label, data, start, size) {
    const end = Math.min(data.chars.length, start + size);
    return { ...receipt(label, data), offset: start, text: data.chars.slice(start, end).join(""),
      next_offset: end < data.chars.length ? end : null };
  }
  return Object.freeze({
    size: snapshots.size,
    run(payload) {
      const operation = payload?.operation;
      if (operation === "list") {
        optionsOnly(payload, ["operation"]);
        return { sources: Array.from(snapshots, ([label, data]) => receipt(label, data)) };
      }
      const label = payload?.label;
      if (typeof label !== "string" || !snapshots.has(label)) fail("Unknown source label");
      const data = snapshots.get(label);
      if (operation === "read") {
        optionsOnly(payload, ["operation", "label", "offset", "limit"]);
        return page(label, data, integer(payload.offset, 0, 0, data.chars.length), integer(payload.limit, 512, 1, LIMITS.page));
      }
      if (operation === "find") {
        optionsOnly(payload, ["operation", "label", "query", "offset"]);
        const query = payload.query;
        if (typeof query !== "string" || !query.length || Array.from(query).length > LIMITS.query ||
            Buffer.from(query, "utf8").toString("utf8") !== query) fail("Invalid literal query");
        const offset = integer(payload.offset, 0, 0, data.chars.length);
        const unit = offset === 0 ? 0 : data.chars.slice(0, offset).join("").length;
        const pos = data.text.indexOf(query, unit);
        if (pos < 0) return { ...receipt(label, data), match_offset: null };
        const match = Array.from(data.text.slice(0, pos)).length;
        const begin = Math.max(0, match - 64);
        return { ...page(label, data, begin, match - begin + Array.from(query).length + 64), match_offset: match };
      }
      fail("Use source.list, source.read, or source.find");
    },
  });
}

module.exports = { LIMITS, createSourceSnapshots, capture };
