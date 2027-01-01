"use strict";

// One identity per delivery, propagated through async MCP and synchronous hooks.
const { AsyncLocalStorage } = require("node:async_hooks");
const { randomUUID } = require("node:crypto");
const { sha256 } = require("./storage.cjs");
const version = require("../package.json").version;
const context = new AsyncLocalStorage();
const begin = (session, host, runtime, fn) => context.run({
  delivery_id:randomUUID(), session_id:session ? sha256(session).slice(0,24) : null,
  host, version, model:runtime?.model || null, effort:runtime?.reasoning_effort || null,
  model_source:runtime?.model_source || "unknown", started:Date.now(),
  ...(runtime?.rate ? {rate:runtime.rate} : {}),
}, fn);
function sessionKey() { return context.getStore()?.session_id; }
function fields() {
  const c = context.getStore();
  if (!c) return {};
  const {started, ...rest} = c;
  return {...rest,elapsed_ms:Date.now()-started};
}
function classify(command,code) {
  if (code === undefined || code === null) return "unknown";
  if (code === 0) return "ok";
  if (code === 1 && /(?:^|[\\/])(?:rg|grep|findstr)(?:\.exe)?$/i.test(command || "")) return "no_match";
  return "failed";
}
function normalize(r) {
  if (!r || typeof r !== "object") return r;
  if (/^capsule:(?:(discover|insight|index|remember|project):|file:session-log-audit)/.test(r.operation)) {
    return {...r,captured_chars:0};
  }
  return r;
}
function current(rows, args) {
  if (!args.current_session) return rows;
  const key=sessionKey();
  return key ? rows.filter(r=>r?.session_id===key) : [];
}
function snapshot(runtime,meta) {
  if (!runtime?.model || runtime.model_source==="codex_config") return runtime;
  const e = require("./input-pricing.cjs").estimateInputSavingsUsd(1_000_000,{
    pricing_model:runtime.model,detected_runtime:runtime,usage:meta?.usage,
    usageMetadata:meta?.usageMetadata, request_input_tokens:meta?.request_input_tokens,
  });
  if(!e.price_usd_per_million) return runtime;
  return {...runtime,rate:{usd:e.estimated_saved_usd, checked:e.pricing_checked_at,
    tier:e.context_tier,cache:e.cached_share_assumption,cache_source:e.cached_share_source}};
}
function report(rows, input, args) {
  const price = require("./input-pricing.cjs").estimateInputSavingsUsd;
  const models = new Map();
  let unknown = 0, legacy = 0, images = 0, sent = 0, pixels = 0, unmatched = 0;
  const modes = Object.create(null), errors = Object.create(null);
  for (const r of rows) {
    if (!r.delivery_id) legacy++;
    if (r.error_code) errors[r.error_code] = (errors[r.error_code] || 0)+1;
    if (r.image) {
      images += r.image.source_bytes; sent += r.image.sent_bytes;
      pixels += r.image.avoided_pixels;
      modes[r.image.mode]=(modes[r.image.mode]||0)+1;
    }
    const key = r.model_source === "codex_config" ? "unknown" : r.model || "unknown";
    if (r.unknown_baseline) { unknown++; continue; }
    if (key==="unknown") unmatched++;
    const v = models.get(key) || {calls:0,net_chars:0,usd:0,priced:0};
    v.calls++;
    v.net_chars += r[input] - r.emitted_chars;
    if (Number.isFinite(r.rate?.usd)) {
      v.usd += (r[input]-r.emitted_chars)*r.rate.usd/4_000_000;
      v.priced++;
    }
    models.set(key,v);
  }
  const by_model = Object.create(null);
  for (const [model,entry] of models) {
    const avoided = Math.max(0,Math.round(entry.net_chars/4));
    const estimate = model === "unknown" ? null :
      price(avoided,{pricing_model:model,use_codex_config:false, cached_share:args.cached_share,
        context_tier:args.context_tier,pricing_period:args.pricing_period});
    const {calls,net_chars,priced,usd} = entry;
    by_model[model]={calls,net_chars,priced,
      estimated_usd:priced===calls?Number(usd.toFixed(6)):null,
      reference_usd:estimate?.estimated_saved_usd ?? null};
  }
  return {legacy_events:legacy,unattributed:unmatched,unknown_baselines:unknown,by_model,errors,
    images:{source_bytes:images,sent_bytes:sent,net_bytes:images-sent,avoided_pixels:pixels,modes}};
}
module.exports={begin,fields,normalize,classify,report,sessionKey,snapshot,current};
