"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const core = require("../mcp/core.cjs");
const pricing = require("../mcp/input-pricing.cjs");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

test("GPT-5.6 dollar counter prices avoided input context with an explicit cache range", () => {
  const sol = core.estimateInputSavingsUsd(19_465_523, {
    pricing_model: "gpt-5.6-sol",
    context_tier: "short",
    cached_share: 0.5,
  });
  assert.equal(sol.model, "gpt-5.6-sol");
  assert.equal(sol.estimated_saved_usd, 53.530188);
  assert.deepEqual(sol.range_usd, {
    all_cached: 9.732762,
    all_uncached: 97.327615,
  });
  assert.deepEqual(sol.price_usd_per_million, {
    input: 5,
    cached_input: 0.5,
  });
  assert.match(sol.scope, /excludes .*subscription charges/i);

  const terraLong = core.estimateInputSavingsUsd(1_000_000, {
    pricing_model: "gpt-5.6-terra",
    context_tier: "long",
    cached_share: 0.25,
  });
  assert.equal(terraLong.estimated_saved_usd, 3.1);
  assert.deepEqual(terraLong.range_usd, {
    all_cached: 0.4,
    all_uncached: 4,
  });

  const generic = core.estimateInputSavingsUsd(1_000_000, {
    pricing_model: "gpt-5.6",
    cached_share: 0,
  });
  assert.equal(generic.model, "gpt-5.6-sol");
  assert.equal(generic.estimated_saved_usd, 5);
});

test("current standard rates, attribution and the 33,552,393-token regression", () => {
  const estimate = core.estimateInputSavingsUsd(33552393, { model: "GPT-6.3 Astra" });
  assert.equal(estimate.model, "gpt-6.3-astra");
  assert.equal(estimate.model_source, "request");
  assert.equal(estimate.estimated_saved_usd, 140.920051);
  assert.deepEqual(estimate.range_usd, { all_cached: 13.420957, all_uncached: 268.419144 });
  assert.equal(estimate.context_tier_source, "assumed");
  assert.equal(estimate.cached_share_source, "assumed");
  assert.equal(estimate.pricing_tier, "standard");
  assert.match(estimate.pricing_checked_at, /^\d{4}-\d{2}-\d{2}$/);
  for (const [model, input, cached] of [
    ["gpt-6.3-astra",8,0.4], ["gpt-6.2-astra",8,0.4], ["gpt-6-astra",10,1],
    ["gpt-6.2-sol",2,0.1], ["gpt-6.1-sol",2,0.1], ["gpt-6-sol",2,0.2],
    ["gpt-6.1-terra",1,0.05], ["gpt-6-luna",0.1,0.01], ["gpt-5.6-luna",0.2,0.02],
    ["gpt-5.6-sol",5,0.5], ["gpt-5.6-terra",2,0.2], ["gpt-5.5",5,0.5], ["gpt-5.4",2.5,0.25],
  ]) {
    for (const [request_input_tokens, factor] of [[272000, 1], [272001, 2]]) {
      const r = core.estimateInputSavingsUsd(1000000, { model, request_input_tokens });
      assert.equal(r.context_tier, factor === 1 ? "short" : "long");
      assert.deepEqual(r.price_usd_per_million, {input: input * factor, cached_input: cached * factor});
    }
  }
});

test("request cache counters are a proxy and explicit settings take precedence", () => {
  const model = "gpt-6.3-astra";
  for (const fields of [{cached_input_tokens: 225000}, {input_tokens_details:{cached_tokens:225000}}]) {
    const usage = {input_tokens:300000, ...fields};
    const r = core.estimateInputSavingsUsd(1000000, {model, usage});
    assert.equal(r.cached_share_source, "request_usage_proxy");
    assert.equal(r.cached_share_assumption, 0.75);
    assert.equal(r.estimated_saved_usd, 4.6);
    const forced = core.estimateInputSavingsUsd(1000000, {model, usage, cached_share:0, context_tier:"short"});
    assert.equal(forced.estimated_saved_usd, 8);
    assert.equal(forced.cached_share_source, "configured");
  }
});

test("Codex config and the matching thread are isolated from other clients and unknown rates", t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "pricing-"));
  const previous = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previous;
    fs.rmSync(home, { recursive:true, force:true });
  });
  const price = (args = {}, meta = {}, codex = true) =>
    core.estimateInputSavingsUsd(1000000, pricing.withHost(args, meta, codex, home));
  assert.equal(price().estimated_saved_usd, null);
  assert.equal(price().model_source, "unknown");
  fs.writeFileSync(path.join(home, "config.toml"), 'model = "gpt-6.3-astra"\n');
  assert.equal(price().model_source, "codex_config");
  assert.equal(price().model, "gpt-6.3-astra");
  assert.equal(price({}, {}, false).model, null);
  assert.equal(price({}, { model: "claude-unknown" }, false).estimated_saved_usd, null);
  const file = path.join(home,"test.jsonl");
  fs.writeFileSync(file, JSON.stringify({type:"turn_context",payload:{model:"gpt-6.2-sol"}})+"\n");
  fs.mkdirSync(path.join(home,"hooks"));
  fs.writeFileSync(path.join(home,"hooks","provider-telemetry-current.json"), JSON.stringify({
    thread_hash:require("../mcp/storage.cjs").sha256("correct"),session_file:file,
  }));
  assert.equal(price({}, {threadId:"correct"}).model, "gpt-6.2-sol");
  assert.equal(price({}, {threadId:"other"}).model, "gpt-6.3-astra");
  assert.equal(price({pricing_model:"gpt-6-luna"}, {threadId:"correct"}).model, "gpt-6-luna");
  assert.equal(price({session_file:file}).model_source, "session");
  assert.equal(price({model:"unknown"}).source, null);
  assert.equal(price({model:"constructor"}).price_usd_per_million, null);
});

const million = (model, options = {}) => core.estimateInputSavingsUsd(1_000_000, { model, ...options });

test("Claude adds reads and writes to the input count and tiers only Haiku 5.5", () => {
  const sonnet = million("Anthropic/Claude Sonnet 4.6", {request_input_tokens: 300000});
  assert.equal(sonnet.provider, "anthropic");
  assert.equal(sonnet.context_tier, "flat");
  assert.equal(sonnet.estimated_saved_usd, 1.65);
  assert.equal(million("claude-opus-5-6").estimated_saved_usd, 2.1);
  const usage = {input_tokens: 20000, cache_read_input_tokens: 80000};
  const short = million("claude-haiku-5-5", {usage});
  assert.equal(short.cached_share_assumption, 0.8);
  assert.equal(short.estimated_saved_usd, 0.028);
  const long = million("claude-haiku-5-5", {usage: {...usage, cache_creation_input_tokens: 1}});
  assert.equal(long.price_usd_per_million.input, 0.5);
});

test("Gemini uses prompt metadata and its own long prompt boundary", () => {
  const usageMetadata = {promptTokenCount: 200000, cachedContentTokenCount: 100000};
  const short = million("models/gemini-3.1-pro-preview", {usageMetadata});
  assert.equal(short.provider, "google");
  assert.equal(short.cached_share_source, "request_usage_proxy");
  assert.equal(short.estimated_saved_usd, 1.1);
  assert.equal(million("google/gemini-3.1-pro-preview",
    {request_input_tokens: 200001, cached_share: 0}).estimated_saved_usd, 4);
  assert.equal(million("gemini-4-carbon", {context_tier: "long"}).context_tier, "flat");
});

test("DeepSeek labels peak assumptions and Grok reads prompt cache details", () => {
  const flash = million("deepseek-v4-flash", {usage: {prompt_tokens: 80, prompt_cache_hit_tokens: 80}});
  assert.equal(flash.pricing_period_source, "assumed");
  assert.equal(flash.estimated_saved_usd, 0.006);
  const pro = million("deepseek-v4-pro", {pricing_period: "off_peak"});
  assert.deepEqual(pro.price_usd_per_million, {input: 0.66, cached_input: 0.022});
  assert.throws(() => million("deepseek-v4-pro", {pricing_period: ""}), /off_peak/);
  const grok = million("xai/grok-4.3-latest", {usage: {prompt_tokens: 20, prompt_tokens_details: {cached_tokens: 20}}});
  assert.equal(grok.estimated_saved_usd, 0.2);
});

test("unknown or mismatched providers require explicit rates, including local zero pricing", () => {
  assert.equal(million("openai/claude-opus-5-6").estimated_saved_usd, null);
  assert.equal(million("local/example").estimated_saved_usd, null);
  const custom = million("other/example", {pricing_rates: {input: 2, cached_input: 1}});
  assert.equal(custom.estimated_saved_usd, 1.5);
  assert.equal(custom.provider, "custom");
  assert.equal(custom.source, null);
  assert.equal(million("local/example", {pricing_rates: {input: 0, cached_input: 0}}).estimated_saved_usd, 0);
  assert.throws(() => million("other/example", {pricing_rates: {input: -1, cached_input: 1}}), /nonnegative/);
});

test("T3 Code MCP model switches are per call and never inherit Codex prices", t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "pricing-t3-"));
  t.after(() => fs.rmSync(home, {recursive: true, force: true}));
  fs.writeFileSync(path.join(home, "config.toml"), 'model = "gpt-6.3-astra"\n');
  const cases = [
    ["stats", "claude-opus-5-6", "anthropic"], ["gain", "gemini-4-neon", "google"],
    ["ledger", "deepseek-flash", "deepseek"], ["stats", "grok-4.3", "xai"],
    ["gain", "gpt-6.3-astra", "openai"], ["stats", undefined, null],
  ];
  // Close stdin with more than a pipe buffer of responses still queued.
  cases.push(...cases, ...cases, ...cases);
  const calls = [{method: "initialize", params: {clientInfo: {name: "codex-mcp-client", version: "1"}}},
    ...cases.map(([action, modelId]) => ({method: "tools/call", params: {
      name: "capsule", arguments: {action}, _meta: {threadId: "one", modelId},
    }}))];
  const result = require("node:child_process").spawnSync(process.execPath, [path.join(__dirname, "../mcp/server.cjs")], {
    env: {...process.env, CODEX_HOME: home, CAPSULE_STATE: path.join(home, "state"), T3CODE_HOME: home, T3CODE_THREAD_ID: "one"},
    input: calls.map((msg, i) => JSON.stringify({jsonrpc: "2.0", id: i+1, ...msg})).join("\n")+"\n",
    encoding: "utf8", timeout: 15000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.endsWith("\n"));
  const responses = result.stdout.trim().split("\n").map(line => JSON.parse(line));
  assert.equal(responses.length, calls.length);
  cases.forEach(([, model, provider], i) => {
    const response = responses.find(row => row.id === i+2);
    const estimate = JSON.parse(response.result.content[0].text).dollar_estimate;
    assert.equal(estimate.provider, provider);
    assert.equal(estimate.model, model ?? null);
  });
});
