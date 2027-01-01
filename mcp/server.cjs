#!/usr/bin/env node
"use strict";

const core = require("./core.cjs");
const unified = require("./unified.cjs");
const tools = require("./schema.cjs");
const packageMetadata = require("../package.json");
const { CAPABILITY: FILE_PAIR_CAPABILITY, createFilePairSession } = require("./file-pair.cjs");
const filePair = createFilePairSession();
const images = require("./image-session.cjs").createImageSession();
const continuity = require("./continuity.cjs");
const automatic = require("./auto-continuity.cjs").createSession(images);
const adaptive = require("./adaptive-output.cjs").createAdaptiveOutput();
let codexClient = false;

function errorSummary(error) {
  const name = String(error?.name || "Error").replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 80) || "Error";
  const code = error?.code == null
    ? ""
    : ` (${String(error.code).replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 40)})`;
  if (process.env.CAPSULE_VERBOSE_ERRORS === "1") {
    const detail = String(error?.message || error || "").replace(/[\r\n\t]+/g, " ").slice(0, 240);
    return `${name}${code}: ${detail}`;
  }
  return `${name}${code}`;
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function result(id, value) {
  send({ jsonrpc: "2.0", id, result: value });
}

function protocolError(id, code, message) {
  send({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

async function dispatch(args = {}, meta) {
  const action = args.action === "command"
    ? "run"
    : args.action === "ledger"
      ? "stats"
      : args.action;
  if (action === "stats" || action === "gain") {
    const payload = unified.unpack({ ...args, action });
    delete payload.action;
    const pricing = require("./input-pricing.cjs");
    return unified.dispatch({ action, payload: pricing.withHost(payload, meta, codexClient, core.stateRoot()) }, adaptive);
  }
  return unified.dispatch({ ...args, action }, adaptive);
}

async function handle(message) {
  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    protocolError(message && message.id, -32600, "Invalid Request");
    return;
  }

  if (message.method === "notifications/initialized" || message.method === "notifications/cancelled") {
    return;
  }

  if (message.method === "initialize") {
    codexClient = /codex/i.test(message.params?.clientInfo?.name || "");
    automatic.reset(message.params?.clientInfo);
    images.clear();
    adaptive.clear();
    core.clearObservationReceipts();
    const pairEnabled = filePair.initialize(message.params);
    result(message.id, {
      protocolVersion: (message.params && message.params.protocolVersion) || "2025-03-26",
      capabilities: {
        tools: { listChanged: false },
        ...(pairEnabled ? { experimental: { [FILE_PAIR_CAPABILITY]: true } } : {}),
      },
      serverInfo: { name: "capsule", version: packageMetadata.version },
      instructions: tools.instructions,
    });
    return;
  }

  if (message.method === "ping") {
    result(message.id, {});
    return;
  }

  if (message.method === "tools/list") {
    result(message.id, { tools });
    return;
  }

  if (message.method === "tools/call") {
    const params = message.params || {};
    try {
      if (params.name !== "capsule") throw new Error(`Unknown tool: ${params.name}`);
      const request = params.arguments || {};
      const pair = filePair.matches(request);
      let auto;
      if (!pair) {
        try { auto = automatic.route(request, params._meta); }
        catch (error) {
          if (request.action === "continuity") throw error;
          auto = { unavailable: true };
        }
      }
      if (request.action === "continuity") {
        const payload = auto?.control ? { ...request.payload, continuity_id: auto.id } : request.payload;
        const content = continuity.control(payload || {}, images);
        result(message.id, { content, isError: false });
        return;
      }
      const scope = auto || continuity.prepare(request);
      const args = scope?.args || request;
      if (args.action === "image") {
        // Binary image blocks stay out of text rendering, indexes and token estimates.
        const content = continuity.capture(scope, images.handle(args.payload), null, images);
        result(message.id, { content, isError: false });
        return;
      }
      const operation = pair
        ? await filePair.handle(args)
        : await dispatch(args, params._meta);
      const text = core.renderOperation(operation);
      const content = continuity.capture(scope, [{ type: "text", text }], operation, images);
      if (!["ledger", "stats"].includes(args.action)) {
        core.recordExposure(`capsule:${args.action || "unknown"}:${operation.route || "result"}`, operation.capturedChars,
          content.reduce((n, block) => n + block.text.length, 0));
      }
      result(message.id, { content, isError: false });
    } catch (error) {
      const text = JSON.stringify({ error: errorSummary(error) });
      core.recordExposure("capsule:error", 0, text.length);
      result(message.id, { content: [{ type: "text", text }], isError: true });
    }
    return;
  }

  protocolError(message.id, -32601, `Method not found: ${message.method}`);
}

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  input += chunk;
  while (true) {
    const newline = input.indexOf("\n");
    if (newline < 0) break;
    const line = input.slice(0, newline).trim();
    input = input.slice(newline + 1);
    if (!line) continue;
    try {
      Promise.resolve(handle(JSON.parse(line))).catch((error) => {
        protocolError(null, -32603, `Internal error: ${errorSummary(error)}`);
      });
    } catch (error) {
      protocolError(null, -32700, `Parse error: ${errorSummary(error)}`);
    }
  }
});

// At EOF let Node drain pending calls and stdout. Forcing process.exit()
// here can cut the last JSON-RPC response in the middle of a pipe write.
process.on("uncaughtException", (error) => {
  process.stderr.write(`capsule fatal: ${errorSummary(error)}\n`);
  process.exit(1);
});
