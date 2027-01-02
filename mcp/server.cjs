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
let client = "";
const usage = require("./usage.cjs");
function account(operation, baseline, content, extra) {
  try {
    const delivery = require("./delivery.cjs").outgoing(content);
    core.recordExposure(operation, baseline || 0,
      content.reduce((n,b)=>n+(b.type==="text" ? b.text.length : 0),0),{...delivery,...extra});
  } catch {
    // Never replay an already completed command because accounting failed.
    process.stderr.write("Capsule could not persist a usage event.\n");
  }
}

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

function result(id, value, meta) {
  if(meta?.["capsule/receipts"]===true && value?.content && usage.fields().delivery_id) {
    const {delivery_id}=usage.fields();
    const {output_hash}=require("./delivery.cjs").outgoing(value.content);
    value._meta={...value._meta,"capsule/delivery":{delivery_id,output_hash}};
  }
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
    const result = await unified.dispatch({ action, payload: pricing.withHost(payload, meta, codexClient, core.stateRoot()) }, adaptive);
    if (action === "gain" && !payload.detail && !payload.history && !payload.failures &&
        !payload.measurement && !payload.daily && !payload.by_command && !payload.by_profile) {
      const {calls,raw,emitted,avoided,net,dollar_estimate,quality,accounting} = result.response;
      return {...result,response:{calls,raw,emitted,avoided,net,dollar_estimate,quality,
        unknown_baselines:accounting.unknown_baselines,
        unverified_hooks:result.response.verification.excluded_unverified_calls,details:"detail=true"}};
    }
    return result;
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
    client = String(message.params?.clientInfo?.name || "");
    codexClient = /codex/i.test(client);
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
    const meta = params._meta;
    const host = process.env.T3CODE_THREAD_ID || meta?.["t3code/threadId"] ? "t3" :
      codexClient ? "codex" : /claude/i.test(client) ? "claude" :
      /antigravity|agy/i.test(client) || meta?.conversationId ? "antigravity" : "mcp";
    let detected;
    try {
      const payload = params.arguments?.payload || {};
      detected = require("./runtime-model.cjs").detect({capsule_runtime:payload.capsule_runtime},meta,codexClient,core.stateRoot());
      detected = usage.snapshot(detected,meta);
    } catch { /* Missing runtime metadata is not a tool failure. */ }
    return usage.begin(automatic.key(meta), host, detected, async () => {
    try {
        if(meta?.["capsule/received"]){
          try { require("./delivery.cjs").acknowledge(require("node:path").join(core.stateRoot(),"ledger.json"),meta["capsule/received"]); }
          catch { /* A receipt cannot make a command fail. */ }
        }
      if (params.name !== "capsule") throw new Error(`Unknown tool: ${params.name}`);
      let request = params.arguments || {};
      // The runtime signal is for accounting only. Strict image and continuity
      // payloads must never see bookkeeping fields.
      if (request.payload?.capsule_runtime && !["stats","ledger","gain"].includes(request.action)) {
        const {capsule_runtime, ...payload} = request.payload;
        request = {...request,payload};
      }
      if (request.action === "expand" && request.payload && typeof request.payload === "object" &&
          request.payload.end_line != null && !request.payload.mode && !request.payload.require_full &&
          request.payload.max_chars == null && !request.payload.anchor_id) {
        request = {...request,payload:{...request.payload,max_chars:4000}};
      }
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
        account("capsule:continuity:result",0,content,{
          ...(payload?.operation==="recall" ? {recovery:true} : {}),
          ...(content[1]?.type==="image" ? {image:{mode:"recall",source_bytes:0,
            sent_bytes:Buffer.byteLength(content[1].data,"base64"),avoided_pixels:0}} : {})});
        result(message.id, { content, isError: false });
        return;
      }
      const scope = auto || continuity.prepare(request);
      usage.bindTask(scope?.id,scope?.automatic && host!=="mcp" && request.action==="run" &&
        meta?.["capsule/plain"]!==false && process.env.CAPSULE_DAILY!=="0");
      const args = scope?.args || request;
      if (args.action === "image") {
        // Binary image blocks stay out of text rendering, indexes and token estimates.
        const content = continuity.capture(scope, images.handle(args.payload), null, images);
        let image;
        try {
          const info = JSON.parse(content[0].text);
          if (info.image_id) {
            const pixels = info.width * info.height;
            const sent = info.mode === "same" ? 0 : info.region ? info.region.width*info.region.height : pixels;
            image = {mode:info.mode,source_bytes:images.snapshot(info.image_id).length,
              sent_bytes:content[1] ? Buffer.byteLength(content[1].data,"base64") : 0,
              avoided_pixels:Math.max(0,pixels-sent)};
          }
        } catch { /* Help and forget do not carry an image. */ }
        account("capsule:image:result",0,content,image ? {image} : {});
        result(message.id, { content, isError: false });
        return;
      }
      const operation = pair
        ? await filePair.handle(args)
        : await dispatch(args, params._meta);
      if (operation.route === "file-range" && !args.payload?.detail && operation.response &&
          !operation.response.truncated && operation.capturedChars < 1400) {
        // The path is in the request. Keep one handle and all numbered lines.
        delete operation.response.path;
        delete operation.response.exact_capsule_id;
      }
      const text = core.renderOperation(operation);
      const content = continuity.capture(scope, [{ type: "text", text }], operation, images);
      account(`capsule:${args.action || "unknown"}:${operation.route || "result"}`,
        operation.scanOnly ? 0 : operation.replayChars ?? operation.capturedChars,
        content,operation.unknownBaseline ? {unknown_baseline:true} : {});
      result(message.id, { content, isError: false },meta);
    } catch (error) {
      const text = JSON.stringify({ error: errorSummary(error) });
      account("capsule:error",0,[{type:"text",text}],{
        error_code:String(error?.code || error?.name || "Error").replace(/[^A-Za-z0-9_-]/g,"").slice(0,64),
        action:String(params.arguments?.action||"unknown").replace(/[^a-z_-]/g,"").slice(0,30)});
      result(message.id, { content: [{ type: "text", text }], isError: true });
    }
    });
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
