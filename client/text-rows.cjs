"use strict";

// Explicit, local, best-effort text codec. Not the historical ROW/1 wire format.
// No I/O, external dependency, model/provider, or server capability is involved.
const { createHash } = require("node:crypto");

const FORMAT = "capsule-text-rows";
const MAX_BYTES = 512 * 1024;
const MAX_ROWS = 16384;
const MAX_COLUMNS = 128;
const MAX_BLOCKS = 1024;
const MAX_STEPS = 1048576;
const MAX_PERIOD = 32;
const MAX_PAD = 32;
const MAX_INPUT_CHARS = MAX_BYTES * 2;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

function need(condition, why) {
  if (!condition) throw new TypeError(`Invalid text rows frame: ${why}`);
}

function plainObject(value, keys) {
  need(value !== null && typeof value === "object" && !Array.isArray(value), "object expected");
  const proto = Object.getPrototypeOf(value);
  need(proto === Object.prototype || proto === null, "plain object expected");
  const own = Reflect.ownKeys(value);
  need(own.length === keys.length && keys.every((k) => own.includes(k)), "unexpected object keys");
  const descriptors = Object.getOwnPropertyDescriptors(value);
  need(keys.every((k) => Object.hasOwn(descriptors[k], "value") && descriptors[k].enumerable), "data fields expected");
}

function plainArray(value, max, min = 1) {
  need(Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype, "array expected");
  need(Number.isSafeInteger(value.length) && value.length >= min && value.length <= max, "array bound");
  const own = Reflect.ownKeys(value);
  need(own.length === value.length + 1, "sparse or extra array fields");
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    need(d && Object.hasOwn(d, "value") && d.enumerable, "array data elements expected");
  }
}

const integer = (v, lo, hi) => Number.isSafeInteger(v) && v >= lo && v <= hi;

function bytesOf(s) {
  need(typeof s === "string" && s.length <= MAX_BYTES, "string bound");
  const bytes = Buffer.from(s, "utf8");
  need(bytes.toString("utf8") === s, "invalid Unicode (unpaired surrogate)");
  return bytes;
}

function decodeTextRows(frame) {
  plainObject(frame, ["format", "version", "encoding", "bytes", "sha256", "blocks"]);
  need(frame.format === FORMAT && frame.version === 1 && frame.encoding === "utf-8", "format/version");
  need(integer(frame.bytes, 1, MAX_BYTES) && typeof frame.sha256 === "string" && /^[a-f0-9]{64}$/.test(frame.sha256), "artifact bounds or digest");
  plainArray(frame.blocks, MAX_BLOCKS);
  const chunks = [];
  let outputBytes = 0, suppliedChars = 0, steps = 0, rowsSeen = 0;

  function step(n) {
    steps += n;
    need(steps <= MAX_STEPS, "decode work limit");
  }

  // Validate each supplied string once, before expansion. A second independent
  // output-byte limit constrains repeated columns even with tiny input.
  function literal(s) {
    need(typeof s === "string" && s.length > 0, "empty or non-string field");
    suppliedChars += s.length;
    need(suppliedChars <= MAX_INPUT_CHARS, "supplied string budget");
    const bytes = bytesOf(s);
    need(bytes.length <= frame.bytes, "oversized literal");
    return [s, bytes.length];
  }

  function append(pair) {
    outputBytes += pair[1];
    need(outputBytes <= frame.bytes, "output exceeds declared byte length");
    chunks.push(pair[0]);
  }

  for (const block of frame.blocks) {
    step(1);
    if (typeof block === "string") {
      append(literal(block));
      continue;
    }
    plainObject(block, ["rows", "columns"]);
    const {rows, columns} = block;
    need(integer(rows, 1, MAX_ROWS), "row bound");
    rowsSeen += rows;
    need(rowsSeen <= MAX_ROWS, "total row bound");
    plainArray(columns, MAX_COLUMNS);
    step(rows * columns.length); // includes every cell, even malformed zero-width attempts
    const functions = [];
    for (const c of columns) {
      if (typeof c === "string") {
        const v = literal(c);
        functions.push(() => v);
        continue;
      }
      need(c !== null && typeof c === "object" && !Array.isArray(c), "column descriptor");
      // Read only a verified own data field before selecting its exact schema.
      const kind = Object.getOwnPropertyDescriptor(c, "kind");
      need(kind && Object.hasOwn(kind, "value"), "column kind");
      if (kind.value === "ramp") {
        plainObject(c, ["kind", "start", "step", "pad"]);
        need(integer(c.start, 0, Number.MAX_SAFE_INTEGER) &&
          integer(c.step, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER) &&
          integer(c.pad, 0, MAX_PAD), "ramp bounds");
        const start = BigInt(c.start), increment = BigInt(c.step);
        const last = start + increment * BigInt(rows - 1);
        need(last >= 0n && last <= MAX_SAFE, "ramp overflow");
        functions.push((i) => {
          const value = (start + increment * BigInt(i)).toString().padStart(c.pad, "0");
          return [value,value.length]; // ASCII decimal
        });
      } else if (kind.value === "cycle" || kind.value === "values") {
        plainObject(c, ["kind", "values"]);
        plainArray(c.values, kind.value === "cycle" ? Math.min(MAX_PERIOD, rows) : rows);
        if (kind.value === "values") need(c.values.length === rows, "column length mismatch");
        const values = c.values.map(literal);
        functions.push(kind.value === "cycle" ? (i) => values[i % values.length] : (i) => values[i]);
      } else {
        need(false, "unknown column kind");
      }
    }
    for (let i = 0; i < rows; i++) {
      for (const f of functions) append(f(i));
    }
  }
  need(outputBytes === frame.bytes, "byte length mismatch");
  const text = chunks.join("");
  const bytes = bytesOf(text);
  need(bytes.length === frame.bytes && hash(bytes) === frame.sha256, "artifact digest mismatch");
  return text;
}

function tokenize(row) {
  const tokens = [];
  // Letter runs (including combining marks), ASCII decimal runs and other
  // separators/literals; complete regex coverage preserves every code point.
  const pattern = /[0-9]+|[\p{L}\p{M}_]+|[^0-9\p{L}\p{M}_]+/gu;
  for (const m of row.matchAll(pattern)) {
    if (tokens.length >= MAX_COLUMNS) return null;
    tokens.push(m[0]);
  }
  return tokens.length ? tokens : null;
}

function splitRows(text) {
  const rows = [];
  let pos = 0;
  while (pos < text.length) {
    if (rows.length >= MAX_ROWS) return null;
    let end = text.indexOf("\n", pos);
    if (end < 0) end = text.length;
    else end++;
    rows.push(text.slice(pos, end));
    pos = end;
  }
  return rows;
}

function makeColumn(values) {
  const n = values.length, first = values[0];
  if (values.every((s) => s === first)) return first;

  // Strict nonnegative decimal math; signed values have their sign in the
  // adjacent literal column. A ramp is used only if every output is identical.
  if (values.every((s) => /^[0-9]{1,32}$/.test(s))) {
    const start = BigInt(first), diff = BigInt(values[1]) - start;
    const pad = values.some((s) => s.length > 1 && s.startsWith("0")) && values.every((s) => s.length === first.length) ? first.length : 0;
    const last = start + diff * BigInt(n - 1);
    if (start <= MAX_SAFE && last >= 0n && last <= MAX_SAFE && diff <= MAX_SAFE && diff >= -MAX_SAFE &&
      values.every((s,i) => (start + diff * BigInt(i)).toString().padStart(pad,"0") === s)) {
      return {kind:"ramp",start:Number(start),step:Number(diff),pad};
    }
  }

  for (let period = 2; period <= Math.min(MAX_PERIOD, Math.floor(n / 2)); period++) {
    if (values[period] !== first) continue;
    if (values.every((s,i) => s === values[i % period])) return {kind:"cycle",values:values.slice(0,period)};
  }
  return {kind:"values",values};
}

function encodeTextRows(text) {
  if (typeof text !== "string" || !text.length || text.length > MAX_BYTES) return null;
  const data = Buffer.from(text, "utf8");
  if (data.length > MAX_BYTES || data.toString("utf8") !== text) return null;
  const rows = splitRows(text);
  if (!rows || rows.length < 4) return null;
  const blocks = [];
  let literalRows = [], blockRows = [], width = 0, cells = 0;

  function flushLiteral() {
    if (literalRows.length) blocks.push(literalRows.join(""));
    literalRows = [];
  }
  function flushBlock() {
    if (!blockRows.length) return;
    if (blockRows.length < 4) {
      for (const r of blockRows) literalRows.push(r.join(""));
    } else {
      flushLiteral();
      const columns = Array.from({length:width}, (_,j) => makeColumn(blockRows.map((r) => r[j])));
      blocks.push({rows:blockRows.length,columns});
    }
    blockRows = [];
    width = 0;
  }

  for (const row of rows) {
    const tokens = tokenize(row);
    if (!tokens) {
      flushBlock();
      literalRows.push(row);
    } else {
      cells += tokens.length;
      if (cells > MAX_STEPS - MAX_BLOCKS) return null;
      if (blockRows.length && width !== tokens.length) flushBlock();
      width = tokens.length;
      blockRows.push(tokens);
    }
    if (blocks.length > MAX_BLOCKS) return null;
  }
  flushBlock();
  flushLiteral();
  if (!blocks.length || blocks.length > MAX_BLOCKS) return null;

  const frame = {format:FORMAT,version:1,encoding:"utf-8",bytes:data.length,sha256:hash(data),blocks};
  const originalSize = Buffer.byteLength(JSON.stringify(text),"utf8");
  const frameSize = Buffer.byteLength(JSON.stringify(frame),"utf8");
  // Gate on serialized UTF-8 bytes, not character length or a model tokenizer.
  if (originalSize - frameSize < 64 || frameSize * 10 > originalSize * 9) return null;
  // Check our own produced format; reject instead of returning any doubtful frame.
  try { if (decodeTextRows(frame) !== text) return null; }
  catch { return null; }
  return frame;
}

module.exports = { encodeTextRows, decodeTextRows };
