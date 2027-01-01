"use strict";

// Keep PNG samples in their original representation. Never round-trip through
// a canvas, premultiply alpha or convert color spaces.
const { deflateSync, inflateSync } = require("node:zlib");

const signature = Buffer.from("89504e470d0a1a0a", "hex");
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function crc(data) {
  let n = 0xffffffff;
  for (let i = 0; i < data.length; i++) n = (n >>> 8) ^ crcTable[(n ^ data[i]) & 255];
  return (n ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length);
  out.write(type, 4, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc(out.subarray(4, -4)), 8 + data.length);
  return out;
}

function check(ok, code = "IMAGE_INVALID_PNG") {
  if (!ok) throw Object.assign(new Error(code), { code });
}

function dimensions(width, height) {
  check(width && height && width <= 16384 && height <= 16384 &&
    width * height <= 16777216, "IMAGE_DIMENSIONS");
}

function parse(bytes) {
  check(bytes.subarray(0, 8).equals(signature));
  const ids = [], color = [];
  let header, width, height, bpp, start, end, done = false;
  for (let offset = 8, n = 0; offset < bytes.length; n++) {
    check(!done && n < 8192 && offset + 12 <= bytes.length);
    const length = bytes.readUInt32BE(offset);
    const next = offset + 12 + length;
    check(next <= bytes.length);
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    check(/^[a-zA-Z]{4}$/.test(type) && (n > 0 || type === "IHDR"));
    check(crc(bytes.subarray(offset + 4, next - 4)) === bytes.readUInt32BE(next - 4));
    const data = bytes.subarray(offset + 8, next - 4);
    if (type === "IHDR") {
      check(n === 0 && length === 13);
      header = data;
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      dimensions(width, height);
      const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[data[9]];
      check(channels && !data[10] && !data[11] && data[12] <= 1);
      bpp = !data[12] && [8, 16].includes(data[8]) ? channels * (data[8] / 8) : 0;
      check(!bpp || bpp * width * height <= 64 * 1024 * 1024, "IMAGE_DIMENSIONS");
    } else if (type === "IDAT") {
      check(!ids.length || end === offset);
      if (!ids.length) start = offset;
      end = next;
      ids.push(data);
    } else if (type === "IEND") {
      check(length === 0 && ids.length);
      done = true;
    } else if (["PLTE", "tRNS", "cHRM", "gAMA", "iCCP", "sBIT", "sRGB", "pHYs", "bKGD"].includes(type)) {
      check(!ids.length);
      color.push(bytes.subarray(offset, next));
    } else if (!["tIME", "tEXt", "iTXt", "zTXt"].includes(type)) {
      // Animated frames, orientation tags and unknown extensions stay opaque.
      bpp = 0;
    }
    offset = next;
  }
  check(done);
  return { bytes, header, width, height, bpp, start, end, ids, color: Buffer.concat(color) };
}

function paeth(left, up, corner) {
  const a = Math.abs(up - corner), b = Math.abs(left - corner);
  const c = Math.abs(left + up - 2 * corner);
  return a <= b && a <= c ? left : b <= c ? up : corner;
}

function decode(png, optimize = false) {
  const { bytes, width, height, bpp, ids, start, end } = png;
  check(bpp, "IMAGE_CROP_UNSUPPORTED");
  const stride = width * bpp, size = (stride + 1) * height;
  let raw;
  try {
    raw = inflateSync(Buffer.concat(ids), { maxOutputLength: size });
  } catch {
    check(false);
  }
  check(raw.length === size);
  // Repack the exact filtered stream only if that makes the file smaller.
  let full = bytes;
  if (optimize) {
    const packed = deflateSync(raw, { level: 9 });
    if (packed.length + 12 < end - start) {
      full = Buffer.concat([bytes.subarray(0, start), chunk("IDAT", packed), bytes.subarray(end)]);
    }
  }
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0, pos = 0, i = 0; y < height; y++) {
    const filter = raw[pos++];
    check(filter <= 4);
    for (let col = 0; col < stride; col++, i++) {
      const left = col < bpp ? 0 : pixels[i - bpp];
      const up = y ? pixels[i - stride] : 0;
      const corner = y && col >= bpp ? pixels[i - stride - bpp] : 0;
      const p = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up :
        filter === 3 ? (left + up) >>> 1 : paeth(left, up, corner);
      pixels[i] = raw[pos++] + p;
    }
  }
  return { pixels, full };
}

function compatible(a, b) {
  return a.bpp && b?.bpp && a.header.equals(b.header) && a.color.equals(b.color);
}

function changes(png, pixels, previous) {
  const { width, height, bpp } = png;
  let x = width, y = height, right = -1, bottom = -1;
  for (let row = 0; row < height; row++) {
    const start = row * width * bpp, end = start + width * bpp;
    if (pixels.subarray(start, end).equals(previous.subarray(start, end))) continue;
    let first = start, last = end - 1;
    while (pixels[first] === previous[first]) first++;
    while (pixels[last] === previous[last]) last--;
    x = Math.min(x, Math.floor((first - start) / bpp));
    right = Math.max(right, Math.floor((last - start) / bpp));
    y = Math.min(y, row);
    bottom = row;
  }
  return right < 0 ? null : { x, y, width: right - x + 1, height: bottom - y + 1 };
}

function crop(png, pixels, rect) {
  const { x, y, width, height } = rect;
  check([x, y, width, height].every(Number.isSafeInteger) &&
    x >= 0 && y >= 0 && width > 0 && height > 0 &&
    x + width <= png.width && y + height <= png.height, "IMAGE_REGION");
  const header = Buffer.from(png.header);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  const stride = width * png.bpp;
  const rows = Buffer.alloc((stride + 1) * height);
  for (let row = 0; row < height; row++) {
    const src = ((y + row) * png.width + x) * png.bpp;
    const dst = row * (stride + 1);
    // Sub filtering is byte-reversible even for 16-bit samples.
    rows[dst] = 1;
    for (let i = 0; i < stride; i++) {
      rows[dst + i + 1] = pixels[src + i] - (i < png.bpp ? 0 : pixels[src + i - png.bpp]);
    }
  }
  return Buffer.concat([signature, chunk("IHDR", header), png.color,
    chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

module.exports = { signature, dimensions, parse, decode, compatible, changes, crop };
