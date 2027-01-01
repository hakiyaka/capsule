"use strict";

const runtime = require("./runtime-model.cjs");

// Standard text input per million tokens, USD. Columns are short input,
// short cached read, long input and long cached read. Cache writes are separate.
const SOURCE = "https://developers.openai.com/api/docs/pricing?latest-pricing=standard&latest-pricing-expanded=true";
const CHECKED = "2027-01-01";
const openAI = new Map([
  ["gpt-6.3-astra", [8, 0.40, 16, 0.80]],
  ["gpt-6.2-astra", [8, 0.40, 16, 0.80]],
  ["gpt-6.2-sol", [2, 0.10, 4, 0.20]],
  ["gpt-6.1-sol", [2, 0.10, 4, 0.20]],
  ["gpt-6.1-terra", [1, 0.05, 2, 0.10]],
  ["gpt-6-astra", [10, 1, 20, 2]],
  ["gpt-6-sol", [2, 0.20, 4, 0.40]],
  ["gpt-6-luna", [0.10, 0.01, 0.20, 0.02]],
  ["gpt-5.6-sol", [5, 0.50, 10, 1]],
  ["gpt-5.6-terra", [2, 0.20, 4, 0.40]],
  ["gpt-5.6-luna", [0.20, 0.02, 0.40, 0.04]],
  ["gpt-5.5", [5, 0.50, 10, 1]],
  ["gpt-5.4", [2.50, 0.25, 5, 0.50]],
]);

const providers = [
  ["openai", SOURCE, 272000, openAI],
  ["anthropic", "https://platform.claude.com/docs/en/about-claude/pricing", 100000, new Map([
    ["claude-fable-5-2", [8, 0.20]], ["claude-mythos-5-2", [8, 0.20]],
    ["claude-fable-5-1", [10, 0.25]], ["claude-mythos-5-1", [10, 0.25]],
    ["claude-fable-5", [10, 1]], ["claude-mythos-5", [10, 1]],
    ["claude-opus-5-6", [4, 0.20]], ["claude-opus-5-5", [4, 0.20]],
    ["claude-opus-5", [5, 0.50]], ["claude-opus-4-8", [5, 0.50]],
    ["claude-opus-4-7", [5, 0.50]], ["claude-opus-4-6", [5, 0.50]],
    ["claude-opus-4-5", [5, 0.50]], ["claude-opus-4-1", [15, 1.50]],
    ["claude-opus-4", [15, 1.50]], ["claude-sonnet-5-6", [2, 0.10]],
    ["claude-sonnet-5-5", [2, 0.10]], ["claude-sonnet-5", [2, 0.20]],
    ["claude-sonnet-4-6", [3, 0.30]], ["claude-sonnet-4-5", [3, 0.30]],
    ["claude-sonnet-4", [3, 0.30]], ["claude-haiku-4-5", [1, 0.10]],
    ["claude-haiku-5-5", [0.10, 0.01, 0.50, 0.05]],
  ])],
  ["google", "https://ai.google.dev/gemini-api/docs/pricing", 200000, new Map([
    ["gemini-4-carbon", [4, 0.20]], ["gemini-4-neon", [3, 0.15]],
    ["gemini-helium", [1.5, 0.075]], ["gemini-4-hydrogen", [1.5, 0.075]],
    ["gemini-3.6-flash", [1.5, 0.15]], ["gemini-3.5-flash-lite", [0.30, 0.03]],
    ["gemini-3.1-pro-preview", [2, 0.20, 4, 0.40]],
    ["gemini-3.1-pro-preview-customtools", [2, 0.20, 4, 0.40]],
    ["gemini-3-flash-preview", [0.50, 0.05]],
  ])],
  ["deepseek", "https://api-docs.deepseek.com/quick_start/pricing", null, new Map([
    ["deepseek-flash", [0.30, 0.006]], ["deepseek-v4-pro", [1.32, 0.044]],
  ])],
  ["xai", "https://docs.grok.com/developers/models/grok-4.3", null, new Map([
    ["grok-4.3", [1.25, 0.20]],
  ])],
];

function lookup(requested, args) {
  const custom = args.pricing_rates;
  if (custom !== undefined) {
    if (!requested || ![custom?.input, custom?.cached_input].every(n => Number.isFinite(n) && n >= 0)) {
      throw new Error("Custom pricing requires a model and nonnegative input and cached_input rates");
    }
    return { model: requested, provider: "custom", rate: [custom.input, custom.cached_input], source: null };
  }
  let model = requested?.replace(/^models\/(?=gemini-)/, "").replace(/\s+/g, "-") || null;
  const prefix = model?.match(/^(openai|anthropic|google|deepseek|xai)\//)?.[1];
  if (prefix) model = model.slice(prefix.length + 1);
  if (model === "gpt-5.6") model = "gpt-5.6-sol";
  if (model?.startsWith("claude-")) model = model.replace(/\[1m\]$/, "").replace(/-([45])\.(\d)/, "-$1-$2").replace(/-\d{8}$/, "");
  if (model === "deepseek-v4-flash") model = "deepseek-flash";
  if (model === "grok-4.3-latest") model = "grok-4.3";
  for (const [provider, source, threshold, table] of providers) {
    if (prefix && prefix !== provider) continue;
    const rate = table.get(model);
    if (rate) return { model, provider, source, rate, threshold: rate.length === 4 ? threshold : null };
  }
  return { model: requested, provider: null, source: null };
}

function withHost(args, meta, codex, root) {
  const detected = runtime.detect(args, meta, codex, root);
  return { ...args, use_codex_config: false, detected_runtime: detected };
}

function selectModel(args, detected) {
  const explicit = [
    ["pricing_model", args.pricing_model],
    ["request", runtime.fields(args).model],
    ["CAPSULE_PRICING_MODEL", process.env.CAPSULE_PRICING_MODEL],
    [detected.model_source, detected.model_source !== "codex_config" && detected.model],
    ["CAPSULE_MODEL", process.env.CAPSULE_MODEL],
    ["codex_config", detected.model],
  ];
  for (const [source, name] of explicit) {
    if (typeof name === "string" && name.trim()) return [source, name.trim().toLowerCase()];
  }
  return ["unknown", null];
}

function estimateInputSavingsUsd(avoidedTokens, args = {}) {
  const detected = args.detected_runtime || runtime.detect(args, null, args.use_codex_config !== false);
  const [modelSource, requested] = selectModel(args, detected);
  const { model, provider, source, rate, threshold } = lookup(requested, args);
  const usage = args.usage || args.usageMetadata || {};
  const cached = usage.cached_input_tokens ?? usage.input_tokens_details?.cached_tokens ??
    usage.cache_read_input_tokens ?? usage.cachedContentTokenCount ??
    usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens;
  let inputCount = usage.input_tokens ?? usage.promptTokenCount ?? usage.prompt_tokens;
  // Anthropic reports uncached input separately from reads and writes.
  if (provider === "anthropic" && Number.isSafeInteger(inputCount)) {
    inputCount += (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
  }
  // A multi-request savings total is never a context-window measurement.
  const length = args.request_input_tokens ?? inputCount;
  const configuredTier = String(args.context_tier || process.env.CAPSULE_CONTEXT_TIER || "").trim().toLowerCase();
  const tierSet = ["long", "short"].includes(configuredTier);
  const knownLength = Number.isSafeInteger(length) && length >= 0;
  const tier = !threshold ? "flat" : tierSet ? configuredTier : knownLength && length > threshold ? "long" : "short";
  const period = provider === "deepseek" ? args.pricing_period ?? "peak" : null;
  if (period !== null && !["peak", "off_peak"].includes(period)) throw new Error("Expected peak or off_peak");
  const override = args.cached_share ?? process.env.CAPSULE_CACHED_SHARE;
  let share = 0.5;
  let shareSource = "assumed";
  if ((typeof override === "number" || (typeof override === "string" && override.trim())) &&
      Number.isFinite(Number(override))) {
    share = Math.max(0, Math.min(1, Number(override)));
    shareSource = "configured";
  } else if (Number.isSafeInteger(inputCount) && inputCount > 0 &&
      Number.isSafeInteger(cached) && cached >= 0 && cached <= inputCount) {
    share = cached / inputCount;
    shareSource = "request_usage_proxy";
  }
  const tokens = Number.isFinite(Number(avoidedTokens)) ? Math.max(0, Math.round(Number(avoidedTokens))) : 0;
  const result = {
    currency: "USD", provider, model, requested_model: requested, model_source: modelSource,
    runtime: { ...detected, provider: lookup(detected.model, {}).provider },
    pricing_tier: !rate ? null : period || (provider === "custom" ? "custom" : "standard"),
    ...(period ? { pricing_period_source: args.pricing_period ? "configured" : "assumed" } : {}),
    context_tier: rate ? tier : null,
    context_tier_source: !threshold ? null : tierSet ? "configured" : knownLength ? "request_input_tokens" : "assumed",
    avoided_input_tokens: tokens, cached_share_assumption: Number(share.toFixed(6)),
    cached_share_source: shareSource,
    estimated_saved_usd: tokens === 0 ? 0 : null, range_usd: null,
    price_usd_per_million: null, source, pricing_checked_at: source ? CHECKED : null,
    scope: "Token savings only. No verified API input rate available for this model.",
  };
  if (!rate) return result;
  const i = tier === "long" ? 2 : 0;
  const factor = period === "off_peak" ? 0.5 : 1;
  const input = rate[i] * factor, cachedInput = rate[i + 1] * factor;
  const usd = price => Number((tokens * price / 1_000_000).toFixed(6));
  return {
    ...result,
    estimated_saved_usd: usd(input * (1 - share) + cachedInput * share),
    range_usd: { all_cached: usd(cachedInput), all_uncached: usd(input) },
    price_usd_per_million: { input, cached_input: cachedInput },
    scope: "Text API equivalent at one reference rate for the selected total. Excludes cache writes, storage, output and subscription charges.",
  };
}

module.exports = { estimateInputSavingsUsd, withHost };
