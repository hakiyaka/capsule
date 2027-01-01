"use strict";

// Explicit task handles work across independent stdio processes. Never select
// "the last task" by cwd: multiple chats can share the same working directory.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const core = require("./core.cjs");
const storage = require("./storage.cjs");

const actions = new Set(["file", "run", "command", "batch", "index", "fetch", "image", "project", "search", "diff", "expand", "flow"]);
const MAX = 128 * 1024 * 1024;
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const valid = id => typeof id === "string" && /^ctx_[a-f0-9]{32}$/.test(id);
const block = data => ({ type: "text", text: JSON.stringify(data) });
function check(ok, code = "CONTINUITY_ARGUMENTS") {
  if (!ok) throw Object.assign(new Error(code), { code });
}

function directory(id, create = false) {
  check(valid(id));
  const root = path.join(core.stateRoot(), "continuity");
  const dir = path.join(root, digest(id));
  if (create) fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  check(fs.lstatSync(root, { throwIfNoEntry: false })?.isDirectory(), "CONTINUITY_NOT_FOUND");
  if (create) fs.mkdirSync(dir, { mode: 0o700 });
  check(fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory(), "CONTINUITY_NOT_FOUND");
  return dir;
}

function load(dir) {
  const file = path.join(dir, "task.json");
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  check(stat?.isFile() && stat.size <= 4 * 1024 * 1024, "CONTINUITY_NOT_FOUND");
  const task = JSON.parse(fs.readFileSync(file, "utf8"));
  check(task.version === 1 && Array.isArray(task.entries), "CONTINUITY_INVALID");
  return task;
}

// Keep locks short. Never hold one while executing an external command.
function update(id, fn, initial) {
  const dir = directory(id, !!initial);
  const lock = path.join(dir, "writing");
  try { fs.writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 }); }
  catch (e) { check(e.code !== "EEXIST", "CONTINUITY_BUSY"); throw e; }
  try {
    const task = initial || load(dir);
    const previous = new Set(task.entries.map(e => e.sha));
    try {
      const content = fn(task, dir);
      if (task.deleted) {
        fs.renameSync(dir, dir + ".deleted");
        fs.rmSync(dir + ".deleted", { recursive: true, force: true });
      } else {
        storage.writeJsonAtomic(path.join(dir, "task.json"), task, { mode: 0o600 });
      }
      return content;
    } catch (error) {
      // A failed batch must not leave unaccounted copies of earlier items.
      for (const { sha } of task.entries) {
        if (!previous.has(sha)) fs.rmSync(path.join(dir, sha), { force: true });
      }
      throw error;
    }
  } finally {
    fs.rmSync(lock, { force: true });
  }
}

function pin(task, dir, kind, label, bytes, extra = {}) {
  const sha = digest(bytes);
  const file = path.join(dir, sha);
  const existing = task.entries.find(e => e.sha === sha);
  check(task.entries.length < 512 && bytes.length <= 16 * 1024 * 1024 &&
    task.bytes + (existing ? 0 : bytes.length) <= MAX, "CONTINUITY_LIMIT");
  if (existing) {
    check(readBlob(dir, existing).equals(bytes), "CONTINUITY_CORRUPT");
  } else {
    const data = kind === "image" ? bytes : zlib.gzipSync(bytes);
    // An interrupted earlier transaction may have left an unreferenced blob.
    if (!fs.existsSync(file)) {
      try { fs.writeFileSync(file, data, { mode: 0o600, flag: "wx" }); }
      catch (error) {
        if (error.code !== "EEXIST") fs.rmSync(file, { force: true });
        throw error;
      }
    }
    else check(readBlob(dir, { sha, kind, size: bytes.length }).equals(bytes), "CONTINUITY_CORRUPT");
    task.bytes += bytes.length;
  }
  const entry = { ref: task.entries.length + 1, kind, label: String(label).slice(0, 100),
    sha, size: bytes.length, ...extra };
  task.entries.push(entry);
  return entry;
}

function readBlob(dir, entry) {
  check(/^[0-9a-f]{64}$/.test(entry.sha), "CONTINUITY_INVALID");
  const file = path.join(dir, entry.sha);
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  check(st?.isFile() && st.size <= 17 * 1024 * 1024, "CONTINUITY_CORRUPT");
  let bytes = fs.readFileSync(file);
  if (entry.kind !== "image") {
    try { bytes = zlib.gunzipSync(bytes, { maxOutputLength: 16 * 1024 * 1024 }); }
    catch { check(false, "CONTINUITY_CORRUPT"); }
  }
  check(bytes.length === entry.size && digest(bytes) === entry.sha, "CONTINUITY_CORRUPT");
  return bytes;
}

function brief({ ref, kind, label, exit_code }) {
  return { ref, kind, label, exit_code };
}
function summary(id, task) {
  const s = task.totals;
  return { continuity_id: id, goal: task.goal, ...task.latest, entries: task.entries.length,
    recent: task.entries.slice(-5).map(brief),
    totals: { ...s, net_chars: s.source_chars - s.sent_chars,
      net_image_bytes: s.source_image_bytes - s.sent_image_bytes } };
}
function note(value) {
  check(typeof value === "string" && value.trim() && value.length <= 480);
  return value;
}

function control(p, images) {
  const { operation, continuity_id: id } = p;
  if (operation === "help") return [block({ operations: ["start", "checkpoint", "resume", "list", "recall", "forget"],
    usage: "Start with goal. Include continuity_id on selected calls. Checkpoint decision/change/next. Resume with ID, recall with numeric ref." })];
  if (operation === "start") {
    check(id === undefined);
    const key = "ctx_" + crypto.randomBytes(16).toString("hex");
    const task = { version: 1, goal: note(p.goal), entries: [], bytes: 0, latest: {},
      totals: { source_chars: 0, sent_chars: 0, source_image_bytes: 0, sent_image_bytes: 0 } };
    return update(key, t => [block({ continuity_id: key, goal: t.goal })], task);
  }
  if (operation === "resume") {
    const result = summary(id, load(directory(id)));
    images.invalidateBases();
    return [block(result)];
  }
  if (operation === "list") {
    const { entries } = load(directory(id));
    const offset = p.offset ?? 0;
    check(Number.isSafeInteger(offset) && offset >= 0 && offset <= entries.length);
    return [block({ count: entries.length, items: entries.slice(offset, offset + 20).map(brief) })];
  }
  return update(id, (task, dir) => {
    if (operation === "forget") {
      check(p.confirm === true);
      task.deleted = true;
      return [block({ forgotten: true })];
    }
    if (operation === "checkpoint") {
      const notes = {};
      for (const field of ["request", "decision", "change", "next"]) {
        if (p[field] !== undefined) notes[field] = note(p[field]);
      }
      check(Object.keys(notes).length);
      if (Object.keys(notes).every(k => task.latest[k] === notes[k])) {
        return [block({ continuity_id: id, unchanged: true })];
      }
      Object.assign(task.latest, notes);
      const item = pin(task, dir, "note", Object.keys(notes).join(", "), Buffer.from(JSON.stringify(notes)));
      return [block({ continuity_id: id, ref: item.ref, saved: Object.keys(notes) })];
    }
    check(operation === "recall" && Number.isSafeInteger(p.ref));
    const item = task.entries[p.ref - 1];
    check(item, "CONTINUITY_REF");
    const bytes = readBlob(dir, item);
    if (item.kind === "image") {
      check(p.offset === undefined && p.limit === undefined);
      const content = images.restore(bytes, p.region);
      task.totals.sent_image_bytes += Buffer.byteLength(content[1].data, "base64");
      task.totals.sent_chars += content[0].text.length;
      return content;
    }
    check(p.region === undefined);
    const text = bytes.toString("utf8");
    const offset = p.offset ?? 0, limit = p.limit ?? 2048;
    check(Number.isSafeInteger(offset) && offset >= 0 && offset <= text.length &&
      Number.isSafeInteger(limit) && limit >= 2 && limit <= 8192 && !isLow(text, offset));
    let end = Math.min(text.length, offset + limit);
    if (isLow(text, end)) end--;
    const page = block({ ref: p.ref, text: text.slice(offset, end), next_offset: end < text.length ? end : null });
    task.totals.sent_chars += page.text.length;
    return [page];
  });
}
function isLow(text, at) {
  const code = text.charCodeAt(at);
  return code >= 0xdc00 && code <= 0xdfff;
}

function prepare(args) {
  const id = args.payload?.continuity_id;
  if (id === undefined) return null;
  check(actions.has(args.action) && !args.payload.adaptive_scope && !args.payload.capability &&
    args.payload.profile !== "log-evidence" && args.payload.observation_id === undefined);
  load(directory(id)); // reject invalid scope before a command can have side effects
  const payload = { ...args.payload };
  delete payload.continuity_id;
  return { id, args: { ...args, payload } };
}

// Keep successful tool results usable even when optional archival fails.
// A storage error must never cause an already completed command to be retried.
function capture(scope, content, operation, images) {
  if (!scope) return content;
  const { id, args: { action, payload } } = scope;
  try {
    return update(id, (task, dir) => {
      const s = task.totals;
      const name = typeof payload.path === "string" ? path.basename(payload.path) : action;
      if (action === "image") {
        if (!content[0].text.startsWith("{")) return content;
        const meta = JSON.parse(content[0].text);
        if (!meta.image_id) return content;
        const bytes = images.snapshot(meta.image_id);
        const item = pin(task, dir, "image", name, bytes);
        s.source_image_bytes += bytes.length;
        if (content[1]) s.sent_image_bytes += Buffer.byteLength(content[1].data, "base64");
        content[0] = block({ ...meta, ref: item.ref });
        s.sent_chars += content[0].text.length;
        return content;
      }
      const response = operation.response;
      const output = content[0].text;
      const results = action === "batch" ? response.results : action === "index" ? response.documents : [response];
      const refs = [];
      let chars = 0;
      for (const result of results || []) {
        const cap = result?.capsule_id;
        const data = cap ? core.loadCapsule(cap).text :
          (typeof operation.baselineText === "string" ? operation.baselineText : output);
        const kind = cap || typeof operation.baselineText === "string" ? action : "view";
        const extra = { exit_code: result?.exit_code };
        const bytes = Buffer.from(data);
        // Never suppress execution, exit codes or a changed query. Only
        // replace an exact repeat of the same file view when it saves space.
        if (action === "file" && (!payload.operation || payload.operation === "read") &&
            output.length > 200 && !payload.require_full && payload.mode !== "full") {
          extra.view = digest(JSON.stringify([payload, digest(output), digest(bytes)]));
          const previous = task.entries.find(e => e.view === extra.view);
          if (previous) {
            check(readBlob(dir, previous).equals(bytes), "CONTINUITY_CORRUPT");
            const same = block({ same_as: previous.ref, recall: "continuity", chars: data.length });
            s.source_chars += data.length;
            s.sent_chars += same.text.length;
            return [same];
          }
        }
        chars += data.length;
        refs.push(pin(task, dir, kind, result?.label || name, bytes, extra).ref);
      }
      if (!refs.length) return content;
      const receipt = block({ refs });
      s.source_chars += chars;
      s.sent_chars += output.length + receipt.text.length;
      return [...content, receipt];
    });
  } catch (e) {
    return [...content, block({ continuity_saved: false,
      reason: /^CONTINUITY_[A-Z_]+$/.test(e.code) ? e.code : "CONTINUITY_STORAGE" })];
  }
}

module.exports = { control, prepare, capture, valid, directory };
