"use strict";

// A local replay. Counts image bytes, never guesses a model's token usage.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createImageSession } = require("../mcp/image-session.cjs");
const png = require("../mcp/image-png.cjs");

function samples(bytes) {
  if (!bytes.subarray(0, 8).equals(png.signature)) return null;
  const image = png.parse(bytes);
  if (!image.bpp) return null;
  return { image, pixels: png.decode(image).pixels };
}

function replay(paths) {
  assert.ok(paths.length, "Pass a sequence of PNG, JPEG or WebP paths in viewing order.");
  const session = createImageSession();
  let previous, base, input = 0, sent = 0, receipts = 0;
  const frames = [];
  try {
    for (const path of paths) {
      const data = fs.readFileSync(path);
      const [note, image] = session.handle({ path, base_id: previous });
      const frame = JSON.parse(note.text);
      const encoded = image ? Buffer.from(image.data, "base64") : null;
      const actual = samples(data);
      let reconstructed;
      if (frame.mode === "same") {
        assert.equal(frame.base_id, previous);
        assert.equal(encoded, null);
        reconstructed = base;
      } else if (frame.mode === "patch") {
        assert.equal(frame.base_id, previous);
        const part = samples(encoded);
        const { x, y, width, height } = frame.region;
        const stride = width * part.image.bpp;
        assert.equal(part.image.width, width);
        assert.equal(part.image.height, height);
        reconstructed = Buffer.from(base);
        for (let row = 0; row < height; row++) {
          part.pixels.copy(reconstructed, ((y + row) * frame.width + x) * part.image.bpp,
            row * stride, (row + 1) * stride);
        }
      } else {
        reconstructed = samples(encoded)?.pixels || encoded;
      }
      assert.ok(reconstructed.equals(actual?.pixels || data), "Frame reconstruction mismatch");
      const [, original] = session.handle({ operation: "original", image_id: frame.image_id });
      assert.ok(Buffer.from(original.data, "base64").equals(data), "Original file mismatch");
      previous = frame.image_id;
      base = reconstructed;
      const bytes = encoded?.length || 0;
      input += data.length;
      sent += bytes;
      receipts += Buffer.byteLength(note.text);
      frames.push({ mode: frame.mode, region: frame.region, input_bytes: data.length, sent_bytes: bytes });
    }
    return { frames, exact_frames: frames.length, exact_originals: frames.length, input_image_bytes: input,
      sent_image_bytes: sent, receipt_text_bytes: receipts, model_tokens: null };
  } finally {
    session.clear();
  }
}

if (require.main === module) console.log(JSON.stringify(replay(process.argv.slice(2)), null, 2));
module.exports = { replay };
