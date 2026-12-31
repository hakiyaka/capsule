"use strict";

// Optional feedback on full-server run/expand, not a hook or a permission
// mechanism. One instance belongs to one local stdio process. No I/O except
// stat/realpath of the explicitly selected workspace; no raw content retained.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const object = x => x !== null && typeof x === "object" && !Array.isArray(x);
const allowed = (o, names) => object(o) && Object.keys(o).every(k => names.includes(k));
const digest = x => crypto.createHash("sha256").update(x).digest("hex");
const MAX_BYTES = 16 * 1024, MIN_BYTES = 512;
const MAX_SCOPES = 16, MAX_RECEIPTS = 32, MAX_RANGES = 32, TTL = 15 * 60 * 1000;
const ordinaryProfiles = new Set(["generic","test","diagnostic","log","listing","grep","build"]);
// A normal line-view expand is evidence only if the complete numbered excerpt
// reconstructs the exact hash originally observed. Truncated, cropped,
// normalized-CRLF and partial line views cannot accidentally earn credit.
function deliveredAllText(page, rec) {
  if (!page || page.truncated !== false || page.start_line !== 1 ||
      typeof page.excerpt !== "string" || page.excerpt.length > MAX_BYTES*4) return false;
  const rows = page.excerpt.split("\n");
  if (rows.length !== page.end_line) return false;
  for (let i=0;i<rows.length;i++) {
    const prefix=String(i+1).padStart(String(page.end_line).length," ")+" | ";
    if (!rows[i].startsWith(prefix)) return false;
    rows[i]=rows[i].slice(prefix.length);
  }
  const whole=rows.join("\n");
  return Buffer.byteLength(whole) === rec.bytes && digest(whole) === rec.sha;
}
const runKeys = ["action", "adaptive_scope", "command", "args", "cwd", "query", "question", "profile",
  "max_chars", "passthrough_chars", "max_output_bytes", "timeout_ms"];
const error = code => { const e = new Error(code); e.code = code; throw e; };
const invalid = () => error("CAPSULE_ADAPTIVE_ARGUMENT");
const unowned = () => error("CAPSULE_ADAPTIVE_SCOPE");
function directory(p) {
  if (typeof p !== "string" || !path.isAbsolute(p) || p.includes("\0") || p.length > 4096) invalid();
  try {
    const real = fs.realpathSync.native(p);
    const info = fs.statSync(real, {bigint:true});
    if (info.isDirectory()) return {real, id: digest(JSON.stringify([real, String(info.dev), String(info.ino)]))};
  } catch { /* an unavailable workspace never matches */ }
  return unowned();
}
// Merge the actual, server-verified, returned half-open byte intervals.
// Dropping a fragmented observation loses learning, never byte integrity.
function merge(ranges, start, end) {
  const out = [];
  for (const [a,b] of ranges.concat([[start,end]]).sort((x,y) => x[0]-y[0])) {
    const prev = out.at(-1);
    if (!prev || a > prev[1]) out.push([a,b]); else prev[1] = Math.max(prev[1],b);
  }
  return out.length <= MAX_RANGES ? out : null;
}
function runKey(args) {
  // Include the exact argument vector, query and presentation options.
  if (typeof args.command !== "string" || args.command.length > 2048) invalid();
  if (args.args != null && (!Array.isArray(args.args) || args.args.length > 64 ||
      args.args.some(s => typeof s !== "string" || s.length > 2048))) invalid();
  for (const k of ["query","question","profile"]) if (args[k] != null &&
      (typeof args[k] !== "string" || args[k].length > 2048)) invalid();
  for (const k of ["max_chars","passthrough_chars","max_output_bytes","timeout_ms"]) {
    if (args[k] != null && !Number.isSafeInteger(args[k])) invalid();
  }
  return digest(JSON.stringify(runKeys.slice(2).map(k => k === "cwd" ? null : args[k] ?? null)));
}
function createAdaptiveOutput(env = process.env, now = () => require("node:perf_hooks").performance.now()) {
  const scopes = new Map();
  function sweep() { const t = now(); for (const [id,s] of scopes) if (t - s.created >= TTL) scopes.delete(id); }
  function scope(id) { sweep(); return (typeof id === "string" && id.length === 32 && scopes.get(id)) || unowned(); }
  function invoke(args, run, expand) {
    if (env.CAPSULE_ADAPTIVE_OUTPUT !== "1") error("CAPSULE_ADAPTIVE_DISABLED");
    if (args.action === "adaptive") {
      if (args.operation === "open" && allowed(args, ["action","operation","cwd"])) {
        const dir = directory(args.cwd);
        sweep(); if (scopes.size >= MAX_SCOPES) error("CAPSULE_ADAPTIVE_LIMIT");
        const id = crypto.randomBytes(16).toString("hex");
        scopes.set(id,{dir, created:now(), receipts:new Map(), grants:new Map()});
        return {response:{scope:id},route:"adaptive-open",capturedChars:0};
      }
      if (["close","reset"].includes(args.operation) && allowed(args, ["action","operation","scope"])) {
        const s=scope(args.scope); s.receipts.clear(); s.grants.clear();
        if (args.operation === "close") scopes.delete(args.scope);
        return {response:{ok:true},route:"adaptive-control",capturedChars:0};
      }
      return invalid();
    }
    const s = scope(args.adaptive_scope);
    if (directory(s.dir.real).id !== s.dir.id) return unowned();
    if (args.action === "expand") {
      const id = args.capsule_id;
      const exact = args.mode === "exact";
      if (typeof id !== "string" || !(exact
        ? allowed(args, ["action","adaptive_scope","capsule_id","mode","offset_bytes","max_bytes"])
        : args.mode == null && allowed(args, ["action","adaptive_scope","capsule_id","start_line","end_line","max_chars","anchor_id","before","after"]))) return invalid();
      const rec = s.receipts.get(id);
      if (!rec) return unowned();
      const operation = expand(args); // complete the ordinary verified read first
      const page = operation.response;
      if (rec.compressed && !rec.ambiguous && !rec.trained && rec.ranges && page?.sha256 === rec.sha &&
          page.size_bytes === rec.bytes && page.capsule_id === id &&
          Number.isSafeInteger(page.offset_bytes) && Number.isSafeInteger(page.end_offset_bytes) &&
          page.offset_bytes >= 0 && page.end_offset_bytes > page.offset_bytes && page.end_offset_bytes <= rec.bytes) {
        rec.ranges = merge(rec.ranges, page.offset_bytes, page.end_offset_bytes);
        if (rec.ranges && rec.ranges.reduce((sum,[a,b]) => sum+b-a,0)*2 >= rec.bytes) {
          rec.trained = true; rec.ranges = null;
          s.grants.set(rec.key,id);
        }
      }
      if (!exact && rec.compressed && !rec.ambiguous && !rec.trained && page?.capsule_id === id && deliveredAllText(page,rec)) {
        rec.trained = true; rec.ranges = null; s.grants.set(rec.key,id);
      }
      return operation;
    }
    if (args.action !== "run" || !allowed(args,runKeys)) return invalid();
    const current = directory(path.resolve(args.cwd ?? process.cwd()));
    if (current.id !== s.dir.id) return unowned();
    const key = runKey(args), grant = s.grants.get(key);
    s.grants.delete(key); // at most the next matching call, even if it fails
    const {adaptive_scope:unused, ...ordinary} = args;
    return run(ordinary, ({id, raw, sha, compact, operation, redacted, actualProfile}) => {
      const resp = operation.response;
      // Guard bytes before analysis or additional allocation. Return the
      // *ordinary* result whenever its boundaries, safety or identity differ.
      if (typeof raw !== "string" || raw.length > MAX_BYTES || compact.route !== "compressed" ||
          !resp || resp.exit_code !== 0 || !ordinaryProfiles.has(actualProfile) ||
          !ordinaryProfiles.has(compact.profile) || compact.json_mode || compact.secret_redactions ||
          (args.max_chars != null && raw.length > args.max_chars)) return operation;
      const bytes = Buffer.byteLength(raw);
      if (bytes < MIN_BYTES || bytes > MAX_BYTES || !/^cap_[0-9a-f]{16}$/.test(id) ||
          /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufffd]/u.test(raw) ||
          /^\s*[[{]/m.test(raw) || redacted(raw) !== raw ||
          digest(raw) !== sha || id !== "cap_"+sha.slice(0,16)) return operation;
      // A command may move a directory. Do not widen or learn from a stale
      // location, nor throw after a completed command and invite execution again.
      try { if (directory(current.real).id !== s.dir.id) return operation; } catch { return operation; }
      const old = s.receipts.get(id);
      if (old && (old.key !== key || old.sha !== sha)) {
        if (s.grants.get(old.key) === id) s.grants.delete(old.key);
        old.ambiguous = true; old.ranges = null;
        return operation;
      }
      if (!old) {
        if (s.receipts.size >= MAX_RECEIPTS) {
          const [eldest,e] = s.receipts.entries().next().value;
          s.receipts.delete(eldest);
          if (s.grants.get(e.key) === eldest) s.grants.delete(e.key);
        }
        s.receipts.set(id,{key,sha,bytes,compressed:false,trained:false,ambiguous:false,ranges:[]});
      }
      if (!grant || !s.receipts.has(grant) || s.receipts.get(grant).ambiguous || old?.ambiguous) {
        s.receipts.get(id).compressed = true;
        return operation;
      }
      // Preserve exact access, status and original display fields. Do not
      // claim native byte streams: full MCP run archives UTF-8 display text.
      return {...operation, route:"adaptive-full",
        response:{...resp,route:"adaptive-full",output:raw}};
    });
  }
  return {invoke,clear:() => scopes.clear()};
}
module.exports = {createAdaptiveOutput};
