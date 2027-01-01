"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const png = require("./image-png.cjs");

const MAX_FILE = 16 * 1024 * 1024;
const MAX_CACHE = 64 * 1024 * 1024;
const MAX_ITEMS = 16;
const keys = new Set(["path", "image_id", "base_id", "region", "operation"]);

function requireImage(ok, code = "IMAGE_ARGUMENTS") {
  if (!ok) throw Object.assign(new Error(code), { code });
}

// Read one bounded local snapshot. Do not implicitly fetch remote URLs, follow
// a final symlink or wait on a named pipe. No filename is sent to the model.
function readImage(file) {
  requireImage(typeof file === "string" && file && !file.includes("\0") &&
    !/^(?:[a-z][a-z0-9+.-]*:\/\/|[\\/]{2})/i.test(file), "IMAGE_PATH");
  const target = path.resolve(file);
  const entry = fs.lstatSync(target);
  requireImage(entry.isFile() && entry.size > 0 && entry.size <= MAX_FILE, "IMAGE_FILE");
  const fd = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) |
    (fs.constants.O_NONBLOCK || 0));
  try {
    const a = fs.fstatSync(fd);
    requireImage(a.isFile() && a.dev === entry.dev && a.ino === entry.ino && a.size === entry.size,
      "IMAGE_CHANGED");
    const bytes = Buffer.alloc(a.size);
    for (let i = 0; i < bytes.length;) {
      const n = fs.readSync(fd, bytes, i, bytes.length - i, i);
      requireImage(n > 0, "IMAGE_CHANGED");
      i += n;
    }
    const b = fs.fstatSync(fd);
    requireImage(a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs,
      "IMAGE_CHANGED");
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}

function jpegSize(bytes) {
  for (let i = 2; i + 9 < bytes.length;) {
    if (bytes[i++] !== 255) break;
    while (bytes[i] === 255) i++;
    const marker = bytes[i++];
    if (marker === 0xda || marker === 0xd9 || i + 2 > bytes.length) break;
    const length = bytes.readUInt16BE(i);
    if (length < 2 || i + length > bytes.length) break;
    if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
      return [bytes.readUInt16BE(i + 5), bytes.readUInt16BE(i + 3)];
    }
    i += length;
  }
  requireImage(false, "IMAGE_FORMAT");
}

function inspect(bytes) {
  if (bytes.subarray(0, 8).equals(png.signature)) {
    const info = png.parse(bytes);
    return { mime: "image/png", info, width: info.width, height: info.height };
  }
  let width, height, mime;
  if (bytes[0] === 255 && bytes[1] === 216 && bytes.at(-2) === 255 && bytes.at(-1) === 217) {
    [width, height] = jpegSize(bytes);
    mime = "image/jpeg";
  } else if (bytes.length >= 30 && bytes.toString("latin1", 0, 4) === "RIFF" &&
      bytes.readUInt32LE(4) + 8 === bytes.length && bytes.toString("latin1", 8, 12) === "WEBP") {
    mime = "image/webp";
    const type = bytes.toString("latin1", 12, 16);
    if (type === "VP8X") {
      width = 1 + bytes.readUIntLE(24, 3);
      height = 1 + bytes.readUIntLE(27, 3);
    } else if (type === "VP8L" && bytes[20] === 0x2f) {
      const dims = bytes.readUInt32LE(21);
      width = 1 + (dims & 0x3fff);
      height = 1 + ((dims >>> 14) & 0x3fff);
    } else if (type === "VP8 ") {
      width = bytes.readUInt16LE(26) & 0x3fff;
      height = bytes.readUInt16LE(28) & 0x3fff;
    }
  }
  requireImage(mime && width && height, "IMAGE_FORMAT");
  png.dimensions(width, height);
  return { mime, width, height };
}

// For JPEG/WebP pixel comparisons a client must opt in, and the server
// operator must choose a trusted decoder. The first frame and every patch
// use that same decoder's samples. Never re-encode to a lossy format.
function rasterize(bytes, image) {
  const executable = process.env.CAPSULE_IMAGE_FFMPEG;
  requireImage(executable && path.isAbsolute(executable), "IMAGE_DECODER_UNAVAILABLE");
  const jpeg = image.mime === "image/jpeg";
  // Do not silently change orientation, color interpretation or animation.
  const tagged = jpeg ? bytes.includes("Exif\0\0") || bytes.includes("ICC_PROFILE") :
    bytes.toString("latin1", 12, 16) === "VP8X" && (bytes[20] & 0x2e);
  requireImage(!tagged, "IMAGE_USE_ORIGINAL");
  const result = spawnSync(executable, [
    "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror", "-threads", "1",
    "-protocol_whitelist", "pipe", "-f", "image2pipe", "-c:v", jpeg ? "mjpeg" : "webp",
    "-noautorotate", "-max_pixels", "16777216", "-i", "pipe:0", "-frames:v", "1",
    "-threads", "1", "-pix_fmt", jpeg ? "rgb24" : "rgba", "-c:v", "png", "-f", "image2pipe", "pipe:1",
  ], { input: bytes, maxBuffer: MAX_FILE, timeout: 10000, windowsHide: true, shell: false });
  requireImage(!result.error && result.status === 0, "IMAGE_DECODE_FAILED");
  const info = png.parse(result.stdout);
  requireImage(info.width === image.width && info.height === image.height && info.bpp, "IMAGE_DECODE_FAILED");
  return info;
}

function createImageSession() {
  const cache = new Map();
  let size = 0;
  function remove(id) {
    size -= cache.get(id).cost;
    cache.delete(id);
  }
  function retain(item) {
    if (cache.has(item.id)) remove(item.id);
    cache.set(item.id, item);
    size += item.cost;
    while (cache.size > MAX_ITEMS || size > MAX_CACHE) remove(cache.keys().next().value);
  }
  function clear() {
    cache.clear();
    size = 0;
  }
  function handle(payload, restoredBytes) {
    requireImage(payload && typeof payload === "object" && !Array.isArray(payload) &&
      Object.keys(payload).every(k => keys.has(k)));
    const { operation = "view", path: file, image_id: id, base_id: baseId, region } = payload;
    if (operation === "help" && Object.keys(payload).length === 1) {
      return [{ type: "text", text: "Use path or image_id. Pass base_id only for a full frame you still have. " +
        "A patch replaces its region on the base. An identical frame returns same. " +
        "For a PNG crop use region: {x,y,width,height}. For JPEG/WebP crops and patches use operation pixels " +
        "with path and a server-configured decoder. Use operation original or forget with image_id." }];
    }
    if (operation === "forget") {
      requireImage(cache.has(id) && Object.keys(payload).length === 2, "IMAGE_NOT_FOUND");
      remove(id);
      return [{ type: "text", text: '{"forgotten":true}' }];
    }
    requireImage(["view", "original", "pixels"].includes(operation) && (file !== undefined) !== (id !== undefined));
    requireImage(operation !== "pixels" || file !== undefined);
    requireImage(region === undefined || (region && typeof region === "object" && !Array.isArray(region) &&
      Object.keys(region).every(k => ["x", "y", "width", "height"].includes(k)) &&
      baseId === undefined && operation !== "original"), "IMAGE_REGION");
    requireImage(baseId === undefined || (typeof baseId === "string" && operation !== "original"));
    let item = cache.get(id);
    if (file !== undefined) {
      const bytes = restoredBytes || readImage(file);
      const raster = operation === "pixels" && !bytes.subarray(0, 8).equals(png.signature);
      item = [...cache.values()].find(entry => entry.raster === raster && entry.bytes.equals(bytes));
      if (!item) {
        const image = inspect(bytes);
        if (raster) image.info = rasterize(bytes, image);
        const cost = bytes.length + (raster ? image.info.bytes.length : 0);
        item = { id: "img_" + randomBytes(12).toString("hex"), bytes, raster, cost, ...image };
      }
    }
    requireImage(item, "IMAGE_NOT_FOUND");
    const { bytes, width, height, info, mime } = item;
    // A hit in the cache does not prove that a client has seen the whole
    // image. Only an explicit reference to a delivered frame permits reuse.
    const base = cache.get(baseId);
    const reuse = base?.delivered && base;
    let output = bytes;
    let mode = operation === "original" ? "original" : "full";
    let rect;
    if (region !== undefined) {
      requireImage(info?.bpp, "IMAGE_CROP_UNSUPPORTED");
      output = png.crop(info, png.decode(info).pixels, region);
      rect = region;
      mode = "crop";
    } else if (reuse === item) {
      output = null;
      mode = "same";
    } else if (mode === "full" && info?.bpp) {
      const decoded = png.decode(info, true);
      output = decoded.full;
      if (reuse && png.compatible(info, reuse.info)) {
        const bounds = png.changes(info, decoded.pixels, png.decode(reuse.info).pixels);
        if (!bounds) {
          mode = "same";
          output = null;
        } else if (bounds.width * bounds.height < width * height * 0.75) {
          const patch = png.crop(info, decoded.pixels, bounds);
          if (patch.length < output.length) {
            output = patch;
            mode = "patch";
            rect = bounds;
          }
        }
      }
    }
    requireImage(!output || output.length <= MAX_FILE, "IMAGE_FILE");
    if (mode !== "crop" && !(mode === "original" && item.raster)) item.delivered = true;
    retain(item);
    const meta = { mode, image_id: item.id, width, height };
    if (mode === "patch" || mode === "same") meta.base_id = baseId;
    if (rect) meta.region = rect;
    if (mode === "patch") meta.apply = "replace";
    const content = [{ type: "text", text: JSON.stringify(meta) }];
    const mimeType = item.raster && mode !== "original" ? "image/png" : mime;
    if (output) content.push({ type: "image", mimeType, data: output.toString("base64") });
    return content;
  }
  return {
    handle, clear,
    invalidateBases() {
      // The data can still be recalled but the model may have lost the frame.
      for (const item of cache.values()) item.delivered = false;
    },
    // Pin the exact observation, even if the source has since changed.
    snapshot(id) {
      const item = cache.get(id);
      requireImage(item, "IMAGE_NOT_FOUND");
      return item.bytes;
    },
    restore(bytes, region) {
      requireImage(Buffer.isBuffer(bytes) && bytes.length && bytes.length <= MAX_FILE, "IMAGE_FILE");
      return handle({ path: "snapshot", operation: region ? "view" : "original", region }, bytes);
    },
  };
}

module.exports = { createImageSession };
