"use strict";

// Explicitly negotiated, owner-scoped, exact two-observation file read.
// This does not alter ordinary file reads or create/cache an archive.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const CAPABILITY = "capsule.filePairV1";
const FORMAT = "capsule-file-pair-v1";
const MAX_BYTES = 512 * 1024;
const MAX_FILES = 128;
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const obj = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const exact = (value, keys) => obj(value) &&
  Object.keys(value).length === keys.length && keys.every((key) => own(value, key));
const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const validHash = (value) => typeof value === "string" && value.length === 64 && !/[^a-f0-9]/.test(value);
const safeInt = (value) => Number.isSafeInteger(value) && value >= 0;
const fail = () => { throw new Error("Exact file pair unavailable or not authorized"); };

function safeLeaf(value) {
  return typeof value === "string" && value.length >= 1 && value.length <= 160 &&
    /^[A-Za-z0-9]/.test(value) && !/[^A-Za-z0-9_.-]/.test(value) &&
    !value.endsWith(".") && !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(value);
}

function supported() {
  // Fail closed on filesystems/platforms where we cannot request safe opens.
  return Number.isInteger(fs.constants.O_NOFOLLOW) && fs.constants.O_NOFOLLOW > 0 &&
    Number.isInteger(fs.constants.O_NONBLOCK) && fs.constants.O_NONBLOCK > 0;
}

function sameId(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

function sameFile(left, right) {
  return sameId(left, right) && left.size === right.size &&
    left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs &&
    left.nlink === right.nlink;
}

function checkedRoot(config) {
  if (fs.realpathSync(config.root) !== config.root) fail();
  const info = fs.lstatSync(config.root, { bigint: true });
  if (!info.isDirectory() || info.isSymbolicLink() ||
      (config.identity && !sameId(info, config.identity))) fail();
  return info;
}

function ownerConfig(env) {
  const root = env.CAPSULE_FILE_PAIR_ROOT;
  const files = env.CAPSULE_FILE_PAIR_FILES;
  // This feature is for explicitly authorized, passive leaf files in an
  // owner-controlled workspace, not for protected application directories.
  if (!supported() || typeof root !== "string" || !path.isAbsolute(root) ||
      path.resolve(root) !== root || root === path.parse(root).root ||
      root.replace(/\\/g, "/").split("/").some((part) => part.startsWith(".")) ||
      typeof files !== "string" || files.length > 32768) return null;
  const allowed = JSON.parse(files);
  if (!Array.isArray(allowed) || !allowed.length || allowed.length > MAX_FILES ||
      !allowed.every(safeLeaf) || new Set(allowed).size !== allowed.length) return null;
  const config = { root, allowed: new Set(allowed) };
  config.identity = checkedRoot(config);
  return config;
}

function checkedFile(config, leaf) {
  checkedRoot(config);
  if (!safeLeaf(leaf) || !config.allowed.has(leaf)) fail();
  const file = path.join(config.root, leaf);
  if (fs.realpathSync(file) !== file) fail();
  const info = fs.lstatSync(file, { bigint: true });
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1n ||
      info.size < 0n || info.size > BigInt(MAX_BYTES)) fail();
  return { file, info };
}

function decodeText(buffer) {
  // Round-trip verification preserves BOM, CRLF, final LF and missing LF,
  // and rejects malformed UTF-8 rather than silently replacing bytes.
  if (buffer.includes(0)) fail();
  const text = buffer.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(buffer)) fail();
  return text;
}

function observe(config, leaf) {
  const { file, info } = checkedFile(config, leaf);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    if (!before.isFile() || !sameFile(info, before) || before.nlink !== 1n ||
        before.size > BigInt(MAX_BYTES)) fail();
    // Bind the opened descriptor to the same authorized path before reading.
    if (!sameFile(checkedFile(config, leaf).info, before)) fail();
    const expected = Number(before.size);
    const bounded = Buffer.alloc(expected + 1);
    let offset = 0;
    while (offset < bounded.length) {
      const count = fs.readSync(fd, bounded, offset, bounded.length - offset, null);
      if (count === 0) break;
      offset += count;
    }
    if (offset !== expected || !sameFile(before, fs.fstatSync(fd, { bigint: true })) ||
        !sameFile(checkedFile(config, leaf).info, before)) fail();
    const bytes = bounded.subarray(0, offset);
    return { bytes: offset, sha256: sha256(bytes), text: decodeText(bytes) };
  } finally {
    fs.closeSync(fd);
  }
}

async function pair(config, leaf) {
  const first = observe(config, leaf);
  // A distinct observation opens a new descriptor. The event-loop boundary
  // also allows normal concurrent file updates; this is not an atomic snapshot.
  await new Promise((resolve) => setImmediate(resolve));
  const second = observe(config, leaf);
  const identical = first.text === second.text;
  const observations = [
    { bytes: first.bytes, sha256: first.sha256, text_index: 0 },
    { bytes: second.bytes, sha256: second.sha256, text_index: identical ? 0 : 1 },
  ];
  return {
    response: { format: FORMAT, identical, observations, texts: identical ? [first.text] : [first.text, second.text] },
    capturedChars: first.text.length + second.text.length,
    route: "file-pair",
  };
}

function isPairRequest(args) {
  if (!obj(args) || args.action !== "file") return false;
  if (own(args, "read_count")) return true;
  if (obj(args.payload)) return own(args.payload, "read_count");
  if (typeof args.payload === "string") {
    try { const payload = JSON.parse(args.payload); return obj(payload) && own(payload, "read_count"); }
    catch { return false; }
  }
  return false;
}

function createFilePairSession(env = process.env) {
  let config = null;
  return {
    matches: isPairRequest,
    initialize(params) {
      config = null;
      const experimental = params?.capabilities?.experimental;
      if (!obj(experimental) || !own(experimental, CAPABILITY) || experimental[CAPABILITY] !== true) return false;
      try { config = ownerConfig(env); } catch { config = null; }
      return config !== null;
    },
    async handle(args) {
      if (!isPairRequest(args)) return null;
      if (!config || !exact(args, ["action", "payload"]) ||
          !exact(args.payload, ["path", "read_count"]) || args.payload.read_count !== 2 ||
          !safeLeaf(args.payload.path) || !config.allowed.has(args.payload.path)) fail();
      try { return await pair(config, args.payload.path); } catch { fail(); }
    },
  };
}

function decodeFilePair(value) {
  const frame = typeof value === "string" ? JSON.parse(value) : value;
  if (!exact(frame, ["format", "identical", "observations", "texts"]) ||
      frame.format !== FORMAT || typeof frame.identical !== "boolean" ||
      !Array.isArray(frame.texts) || frame.texts.length !== (frame.identical ? 1 : 2) ||
      !Array.isArray(frame.observations) || frame.observations.length !== 2 ||
      !own(frame.observations, 0) || !own(frame.observations, 1) ||
      !own(frame.texts, 0) || (!frame.identical && !own(frame.texts, 1))) fail();
  // Validate the bounds and literal round trip before accepting references.
  const actual = frame.texts.map((text) => {
    if (typeof text !== "string" || text.length > MAX_BYTES) fail();
    const bytes = Buffer.from(text, "utf8");
    if (bytes.length > MAX_BYTES || decodeText(bytes) !== text) fail();
    return { bytes: bytes.length, sha256: sha256(bytes) };
  });
  if (!frame.identical && frame.texts[0] === frame.texts[1]) fail();
  return frame.observations.map((item, index) => {
    const expected = frame.identical ? 0 : index;
    if (!exact(item, ["bytes", "sha256", "text_index"]) || !safeInt(item.bytes) ||
        !validHash(item.sha256) || item.text_index !== expected ||
        item.bytes !== actual[expected].bytes || item.sha256 !== actual[expected].sha256) fail();
    return frame.texts[expected];
  });
}

module.exports = { CAPABILITY, FORMAT, MAX_BYTES, createFilePairSession, decodeFilePair };
