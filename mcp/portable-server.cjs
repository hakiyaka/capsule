#!/usr/bin/env node
"use strict";

// Deliberately does not import the full Capsule dispatcher. A host may pass
// untrusted text, not a shell command, local path, environment key or URL.
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { version } = require("../package.json");

const MODERN = "2026-07-28";
const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const VERSIONS = [MODERN, ...LEGACY];
const PREFIX = "io.modelcontextprotocol/";
const MAX_TEXT = 256 * 1024, MAX_TOTAL = 1024 * 1024, MAX_ENTRIES = 32;
const MAX_FRAME = 2 * 1024 * 1024;
const ACTIONS = ["doctor", "discover", "pack", "expand"];
const INFO = { name: "capsule", version };
const CAPS = { tools: { listChanged: false } };
const CACHE = { ttlMs: 0, cacheScope: "private" };
const INSTRUCTIONS = "Pack inline text for a short preview and temporary local handle. Expand the handle for the exact text. Keep the original; handles expire.";
const TOOLS = [{
  name: "capsule",
  description: "Portable data-only Capsule: inspect status, pack inline text in this process, or expand an issued handle.",
  inputSchema: {
    type: "object", required: ["action"], additionalProperties: false,
    properties: {
      action: { type: "string", enum: ACTIONS },
      payload: { type: "object", additionalProperties: false, properties: {
        text: { type: "string", description: "Inline Unicode text to pack (up to 256 KiB UTF-8)." },
        capsule_id: { type: "string", description: "Temporary handle returned by pack." },
      } },
    },
  },
}];
const object = x => x !== null && typeof x === "object" && !Array.isArray(x);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const keysAre = (o, allowed) => object(o) && Object.keys(o).every(k => allowed.includes(k));
const validId = x => typeof x === "string" || Number.isSafeInteger(x);
const toolResult = (body, isError = false) => ({
  content: [{ type: "text", text: JSON.stringify(body) }], isError,
});

function createPortableBackend() {
  let total = 0;
  const entries = new Map();
  function execute(args) {
    if (!keysAre(args, ["action", "payload"]) || !ACTIONS.includes(args.action))
      return toolResult({ error: "Unsupported portable action or arguments" }, true);
    const p = args.payload === undefined ? {} : args.payload;
    if (!object(p)) return toolResult({ error: "Expected object payload" }, true);
    if (args.action === "doctor" || args.action === "discover") {
      if (!keysAre(p, [])) return toolResult({ error: "No payload fields permitted" }, true);
      return toolResult(args.action === "doctor"
        ? { profile: "portable", version, persistence: false }
        : { profile: "portable", actions: ACTIONS, max_text_bytes: MAX_TEXT,
            max_retained_bytes: MAX_TOTAL, max_entries: MAX_ENTRIES, eviction: "fifo", persistence: false });
    }
    if (args.action === "expand") {
      if (!keysAre(p, ["capsule_id"]) || typeof p.capsule_id !== "string" || !entries.has(p.capsule_id))
        return toolResult({ error: "Unknown or expired handle" }, true);
      return toolResult({ text: entries.get(p.capsule_id).text });
    }
    if (!keysAre(p, ["text"]) || typeof p.text !== "string" || p.text.length > MAX_TEXT)
      return toolResult({ error: "Expected inline UTF-8 text within 256 KiB" }, true);
    const text = p.text, bytes = Buffer.byteLength(text, "utf8");
    if (bytes > MAX_TEXT || Buffer.from(text, "utf8").toString("utf8") !== text)
      return toolResult({ error: "Expected inline UTF-8 text within 256 KiB" }, true);
    while (entries.size >= MAX_ENTRIES || total + bytes > MAX_TOTAL) {
      const oldest = entries.keys().next().value;
      total -= entries.get(oldest).bytes;
      entries.delete(oldest);
    }
    const capsule_id = "cap_" + randomUUID();
    entries.set(capsule_id, { text, bytes }); total += bytes;
    let preview = "", n = 0;
    for (const ch of text) { if (n++ === 160) break; preview += ch; }
    return toolResult({ capsule_id, bytes, preview, truncated: preview.length !== text.length });
  }
  return { tool: TOOLS[0], instructions: INSTRUCTIONS, invoke: execute };
}

// Only the local launcher supplies a backend. Nothing in a JSON-RPC request
// selects a backend or escalates the data-only profile.
function portableSession(backend = createPortableBackend()) {
  let legacy = null, nullForUnknown = true;
  // Pure JSON-RPC and older handshake revisions have no usable ID for a
  // parse error (use null). The Nov 2025 and July 2026 MCP schemas instead
  // permit omitting id; do not emit a schema-invalid null on those streams.
  // This hint affects unowned errors only, never request authorization.
  const rpcError = (id, code, message, data) => ({
    jsonrpc: "2.0", ...(validId(id) ? { id } : nullForUnknown ? { id: null } : {}),
    error: { code, message, ...(data ? { data } : {}) },
  });
  function one(msg) {
    if (!object(msg) || msg.jsonrpc !== "2.0") return rpcError(null, -32600, "Invalid Request");
    // This implementation never initiates requests. Ignore response messages,
    // and never answer notifications or dispatch a tool without a request ID.
    if (!own(msg, "method") && (own(msg, "result") || own(msg, "error"))) return;
    if (typeof msg.method !== "string") return rpcError(msg.id, -32600, "Invalid Request");
    if (!own(msg, "id")) return;
    if (!validId(msg.id)) return rpcError(null, -32600, "Invalid Request ID");
    const { id, method } = msg, params = msg.params === undefined ? {} : msg.params;
    if (!object(params)) return rpcError(id, -32602, "Invalid params");
    const meta = params._meta;
    if (meta !== undefined && !object(meta)) return rpcError(id, -32602, "Invalid metadata");
    const hasVersion = object(meta) && own(meta, PREFIX + "protocolVersion");
    const modern = hasVersion;
    if (modern) {
      nullForUnknown = false;
      const requested = meta[PREFIX + "protocolVersion"];
      if (typeof requested !== "string") return rpcError(id, -32602, "Invalid protocol version");
      if (requested !== MODERN) return rpcError(id, -32022, "Unsupported protocol version",
        { supported: VERSIONS, requested });
      if (!object(meta[PREFIX + "clientCapabilities"])) return rpcError(id, -32602, "Missing client capabilities");
    } else if ((object(meta) && own(meta, PREFIX + "clientCapabilities")) || method === "server/discover") {
      return rpcError(id, -32602, "Missing protocol version");
    }
    const ok = body => ({ jsonrpc: "2.0", id, result: modern
      ? { ...body, resultType: "complete", _meta: { [PREFIX + "serverInfo"]: INFO } } : body });
    if (method === "initialize" && !modern) {
      if (legacy !== null) return rpcError(id, -32600, "Already initialized");
      if (typeof params.protocolVersion !== "string" || !object(params.capabilities))
        return rpcError(id, -32602, "Missing initialization fields");
      legacy = LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0];
      nullForUnknown = legacy !== "2025-11-25";
      return ok({ protocolVersion: legacy, capabilities: CAPS, serverInfo: INFO, instructions: backend.instructions });
    }
    if (method === "server/discover" && modern)
      return ok({ ...CACHE, supportedVersions: VERSIONS, capabilities: CAPS, instructions: backend.instructions });
    if (!modern && legacy) nullForUnknown = legacy !== "2025-11-25";
    if (method === "ping" && !modern) return ok({});
    if (!modern && !legacy) return rpcError(id, -32600, "Initialize first");
    if (method === "tools/list") {
      if (params.cursor !== undefined) return rpcError(id, -32602, "Unknown cursor");
      return ok({ tools: [backend.tool], ...(modern ? CACHE : {}) });
    }
    if (method === "tools/call") {
      if (params.name !== "capsule") return rpcError(id, -32602, "Unknown tool");
      try { return ok(backend.invoke(params.arguments)); }
      catch { return rpcError(id, -32603, "Internal error"); }
    }
    return rpcError(id, -32601, "Method not found");
  }
  const handle = msg => {
    if (!Array.isArray(msg)) return one(msg);
    // Only this historical revision accepts JSON-RPC batch frames. Execute
    // subrequests once in array order and omit notifications from the reply.
    if (legacy !== "2025-03-26" || msg.length === 0 || msg.length > 32)
      return rpcError(null, -32600, "Unsupported batch");
    if (msg.some(x => object(x?.params?._meta) && own(x.params._meta, PREFIX + "protocolVersion")))
      return rpcError(null, -32600, "Modern requests cannot be batched");
    const replies = msg.map(one).filter(Boolean);
    return replies.length ? replies : undefined;
  };
  handle.invalid = (code, message) => rpcError(null, code, message);
  return handle;
}

async function serve(input, output, backend) {
  const handle = portableSession(backend), decoder = new TextDecoder("utf-8", { fatal: true });
  let parts = [], length = 0, skip = false;
  async function send(reply) {
    if (reply && !output.write(JSON.stringify(reply) + "\n")) await once(output, "drain");
  }
  // Bound one newline-delimited frame (including an unterminated stream).
  for await (const chunk of input) {
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start), end = newline < 0 ? chunk.length : newline;
      if (!skip && length + end - start > MAX_FRAME) {
        parts = []; length = 0; skip = true;
        await send(handle.invalid(-32600, "Input frame too large"));
      }
      if (!skip && end > start) { parts.push(chunk.subarray(start, end)); length += end - start; }
      if (newline < 0) break;
      if (!skip && length) {
        let parsed, valid = false;
        try { parsed = JSON.parse(decoder.decode(Buffer.concat(parts, length))); valid = true; }
        catch { await send(handle.invalid(-32700, "Parse error")); }
        if (valid) await send(handle(parsed));
      }
      parts = []; length = 0; skip = false; start = newline + 1;
    }
  }
}
if (require.main === module) {
  serve(process.stdin, process.stdout).catch(() => { process.exitCode = 1; });
}
module.exports = { createPortableBackend, portableSession, serve };
