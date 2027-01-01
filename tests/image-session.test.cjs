"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { deflateSync } = require("node:zlib");
const { createImageSession } = require("../mcp/image-session.cjs");
const png = require("../mcp/image-png.cjs");

// Fixtures use unfiltered rows. Their source pixels are the test oracle.
function chunk(name, data) {
  const buf = Buffer.alloc(12 + data.length);
  buf.writeUInt32BE(data.length);
  buf.write(name, 4);
  data.copy(buf, 8);
  let n = -1;
  for (const x of buf.subarray(4, -4)) {
    n ^= x;
    for (let j = 0; j < 8; j++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  }
  buf.writeUInt32BE((~n) >>> 0, buf.length - 4);
  return buf;
}

function fixture(width, height, rgba, extra = [], level = 0) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = 4 * width;
  const raw = Buffer.alloc((stride + 1) * height);
  if (rgba) {
    for (let i = 0; i < height; i++) rgba.copy(raw, (stride + 1) * i + 1, stride * i, stride * (i + 1));
  }
  return Buffer.concat([png.signature, chunk("IHDR", ihdr), ...extra,
    chunk("IDAT", deflateSync(raw, { level })), chunk("IEND", Buffer.alloc(0))]);
}

function setup(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-img-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const file = path.join(tmp, "görüntü.png");
  const session = createImageSession();
  function send(payload) {
    const [text, image] = session.handle(payload);
    assert.equal(text.type, "text");
    assert.ok(!text.text.includes(tmp));
    if (image) assert.equal(image.type, "image");
    return { ...JSON.parse(text.text), data: image && Buffer.from(image.data, "base64") };
  }
  function view(bytes, args = {}) {
    fs.writeFileSync(file, bytes);
    return send({ path: file, ...args });
  }
  return { file, send, view, session };
}

test("lossless repack, duplicate, changed alpha and exact original after source removal", t => {
  const { file, send, view } = setup(t);
  const a = Buffer.alloc(96 * 72 * 4, 255);
  const original = fixture(96, 72, a);
  const first = view(original);
  assert.equal(first.mode, "full");
  assert.ok(first.data.length < original.length);
  assert.deepEqual(png.decode(png.parse(first.data)).pixels, a);
  const again = view(original, { base_id: first.image_id });
  assert.equal(again.mode, "same");
  assert.equal(again.data, undefined);
  assert.equal(view(original).mode, "full");
  const repacked = view(fixture(96, 72, a, [], 9), { base_id: first.image_id });
  assert.equal(repacked.mode, "same");
  assert.notEqual(repacked.image_id, first.image_id);

  const b = Buffer.from(a);
  b[4 * (69 * 96 + 93) + 3] = 0;
  b[4 * (71 * 96 + 95)] = 111;
  const updated = fixture(96, 72, b);
  const patch = view(updated, { base_id: first.image_id });
  assert.equal(patch.mode, "patch");
  assert.equal(patch.apply, "replace");
  assert.deepEqual(patch.region, { x: 93, y: 69, width: 3, height: 3 });
  const change = png.decode(png.parse(patch.data)).pixels;
  for (let i = 0; i < 3; i++) change.copy(a, ((i + 69) * 96 + 93) * 4, i * 12, i * 12 + 12);
  assert.deepEqual(a, b);
  fs.unlinkSync(file);
  assert.deepEqual(send({ operation: "original", image_id: first.image_id }).data, original);
  assert.deepEqual(send({ operation: "original", image_id: patch.image_id }).data, updated);
});

test("a region is pixel exact but a crop alone never qualifies as a delivered base", t => {
  const { view, send, session } = setup(t);
  const raw = Buffer.from([0, 20, 30, 0, 241, 4, 12, 67]);
  const bytes = fixture(2, 1, raw);
  const region = { x: 1, y: 0, width: 1, height: 1 };
  const crop = view(bytes, { region });
  assert.equal(crop.mode, "crop");
  assert.deepEqual(png.decode(png.parse(crop.data)).pixels, raw.subarray(4));
  assert.equal(view(bytes, { base_id: crop.image_id }).mode, "full");
  for (const invalid of [{ x: -1 }, { width: 0 }, { y: 1 }, { width: 1.3 }, { height: 2 ** 54 }]) {
    assert.throws(() => send({ image_id: crop.image_id, region: { ...region, ...invalid } }), { code: "IMAGE_REGION" });
  }
  const other = createImageSession();
  assert.throws(() => other.handle({ image_id: crop.image_id }), { code: "IMAGE_NOT_FOUND" });
  session.clear();
  assert.equal(view(bytes, { base_id: crop.image_id }).mode, "full");
  assert.throws(() => send({ image_id: crop.image_id }), { code: "IMAGE_NOT_FOUND" });
});

test("dimensions, color changes and large edits require a full image", t => {
  const { view } = setup(t);
  const first = view(fixture(32, 32));
  const opts = { base_id: first.image_id };
  assert.equal(view(fixture(31, 32), opts).mode, "full");
  assert.equal(view(fixture(32, 32, null, [chunk("gAMA", Buffer.from("0000b18f", "hex"))]), opts).mode, "full");
  assert.equal(view(fixture(32, 32, Buffer.alloc(4096, 255)), opts).mode, "full");
  const opaque = fixture(32, 32, null, [chunk("eXIf", Buffer.alloc(8))]);
  assert.deepEqual(view(opaque, opts).data, opaque);
  assert.throws(() => view(opaque, { region: { x: 0, y: 0, width: 1, height: 1 } }), { code: "IMAGE_CROP_UNSUPPORTED" });
});

test("reject invalid paths, corrupt PNG and oversized files, without guessing at pixel contents", t => {
  const { file, view, send } = setup(t);
  const invalid = fixture(3, 2);
  invalid[invalid.length - 1] ^= 1;
  assert.throws(() => view(invalid), { code: "IMAGE_INVALID_PNG" });
  assert.throws(() => view(fixture(16385, 1)), { code: "IMAGE_DIMENSIONS" });
  assert.throws(() => view(Buffer.from("not an image")), { code: "IMAGE_FORMAT" });
  assert.throws(() => send({ path: "https://example.invalid/example.png" }), { code: "IMAGE_PATH" });
  assert.throws(() => send({ path: path.dirname(file) }), { code: "IMAGE_FILE" });
  fs.truncateSync(file, 16777217);
  assert.throws(() => send({ path: file }), { code: "IMAGE_FILE" });
  assert.throws(() => send({ path: file, image_id: "other" }), { code: "IMAGE_ARGUMENTS" });
});

test("forget and eviction invalidate receipts without dropping a fresh full view", t => {
  const { view, send } = setup(t);
  const first = view(fixture(1, 1));
  const receipt = view(fixture(2, 1));
  assert.equal(send({ operation: "forget", image_id: receipt.image_id }).forgotten, true);
  assert.throws(() => send({ image_id: receipt.image_id }), { code: "IMAGE_NOT_FOUND" });
  for (let i = 3; i < 19; i++) view(fixture(i, 1));
  assert.throws(() => send({ image_id: first.image_id }), { code: "IMAGE_NOT_FOUND" });
  assert.equal(view(fixture(1, 1), { base_id: first.image_id }).mode, "full");
});

test("JPEG reuse requires no decoder and only the operator may enable pixel decoding", t => {
  const { view, send } = setup(t);
  const configured = process.env.CAPSULE_IMAGE_FFMPEG;
  t.after(() => {
    if (configured === undefined) delete process.env.CAPSULE_IMAGE_FFMPEG;
    else process.env.CAPSULE_IMAGE_FFMPEG = configured;
  });
  delete process.env.CAPSULE_IMAGE_FFMPEG;
  // A minimal SOF header is enough to test passthrough without invoking a decoder.
  const header = Buffer.from("ffd8ffc0000b080002000301011100ffd9", "hex");
  const first = view(header);
  assert.deepEqual(first.data, header);
  assert.equal(view(header, { base_id: first.image_id }).mode, "same");
  assert.throws(() => view(header, { operation: "pixels" }), { code: "IMAGE_DECODER_UNAVAILABLE" });
  assert.throws(() => view(header, { operation: "pixels", decoder: "untrusted" }), { code: "IMAGE_ARGUMENTS" });
  process.env.CAPSULE_IMAGE_FFMPEG = "relative-path";
  assert.throws(() => view(header, { operation: "pixels" }), { code: "IMAGE_DECODER_UNAVAILABLE" });
  process.env.CAPSULE_IMAGE_FFMPEG = path.resolve("missing-decoder");
  const tagged = Buffer.concat([header.subarray(0, -2), Buffer.from("Exif\0\0"), header.subarray(-2)]);
  assert.throws(() => view(tagged, { operation: "pixels" }), { code: "IMAGE_USE_ORIGINAL" });
  assert.deepEqual(send({ operation: "original", image_id: first.image_id }).data, header);
  assert.equal(view(fixture(2, 3), { operation: "pixels" }).mode, "full");
});

test("full MCP server returns an actual image block, never Base64 inside the text", t => {
  const { view, file } = setup(t);
  const data = fixture(2, 3);
  view(data);
  const input = [
    { id: 1, method: "initialize", params: { capabilities: {} } },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/call", params: { name: "capsule",
      arguments: { action: "image", payload: { path: file, operation: "original" } } } },
  ].map(m => JSON.stringify({ jsonrpc: "2.0", ...m })).join("\n") + "\n";
  const run = spawnSync(process.execPath, [require.resolve("../mcp/server.cjs")], {
    input, encoding: "utf8", env: { ...process.env, CAPSULE_STATE: path.dirname(file) }, timeout: 20000,
  });
  assert.equal(run.status, 0, run.stderr);
  const result = run.stdout.trim().split("\n").map(s => JSON.parse(s)).find(m => m.id === 2).result;
  assert.equal(result.isError, false);
  const [text, image] = result.content;
  assert.equal(JSON.parse(text.text).mode, "original");
  assert.ok(!text.text.includes("base64"));
  assert.deepEqual(image, { type: "image", mimeType: "image/png", data: data.toString("base64") });
});
