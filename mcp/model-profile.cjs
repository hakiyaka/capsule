"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// These are Capsule's output preferences, not provider context limits, pricing,
// tokenizer claims, or overrides of the user's model/reasoning selection.
const ASTRA_SCALE = 0.75;
let configCache = null;
let sessionCache = null;

function normalizeModel(value) {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase().replace(/^gpt-6[ -]astra$/, "gpt-6-astra");
}

function configuredModel() { return configuredSettings()?.model || ""; }

function configuredSettings() {
  const file = path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "config.toml");
  try {
    const stat = fs.statSync(file);
    if (stat.size > 1024 * 1024) return "";
    const key = `${file}\0${stat.size}\0${stat.mtimeMs}\0${stat.ctimeMs}`;
    if (configCache?.key === key) return configCache.settings;
    // Only top-level model and effort settings are relevant. Never parse, return or log
    // credentials or project/profile settings from the rest of the config.
    const topLevel = fs.readFileSync(file, "utf8").split(/^\s*\[/m, 1)[0];
    const match = /^\s*model\s*=\s*(?:"([^"\r\n]+)"|'([^'\r\n]+)')\s*(?:#.*)?$/m.exec(topLevel);
    const effort = /^\s*model_reasoning_effort\s*=\s*["']([a-z_-]+)["']\s*(?:#.*)?$/mi.exec(topLevel);
    const settings = { model: normalizeModel(match?.[1] || match?.[2]), effort: effort?.[1] };
    configCache = { key, settings };
    return settings;
  } catch {
    configCache = null;
    return "";
  }
}

function resolveModel(args = {}, options = {}) {
  const explicit = normalizeModel(args.model) || normalizeModel(args.model_slug) ||
    normalizeModel(args.turn_context?.model);
  const sessionFile = args.session_file || args.sessionFile || args.transcript_path ||
    args.transcriptPath || args.rollout_path || args.rolloutPath;
  return explicit || sessionModel(sessionFile) ||
    normalizeModel(process.env.CAPSULE_MODEL) ||
    (options.config === true && !sessionFile ? configuredModel() : "");
}

function sessionModel(file) { return normalizeModel(sessionSettings(file, 64 * 1024)?.model); }

function sessionSettings(file, limit = 1024 * 1024) {
  if (typeof file !== "string" || !file) return "";
  let fd;
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return "";
    const key = `${path.resolve(file)}\0${stat.size}\0${stat.mtimeMs}\0${stat.ctimeMs}\0${limit}`;
    if (sessionCache?.key === key) return sessionCache.settings;
    // Resolve the current task's model before falling back to the host default.
    // A bounded tail avoids loading the full conversation or persisting prompts.
    const start = Math.max(0, stat.size - limit);
    const buffer = Buffer.alloc(stat.size - start);
    fd = fs.openSync(file, "r");
    const bytes = fs.readSync(fd, buffer, 0, buffer.length, start);
    const lines = buffer.subarray(0, bytes).toString("utf8").split(/\r?\n/);
    if (start > 0) lines.shift();
    let settings = null;
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (!/"(?:turn_context|assistant|model)"/.test(lines[i])) continue;
      try {
        const record = JSON.parse(lines[i]);
        const row = record.type === "turn_context" ? record.payload :
          record.type === "assistant" ? record.message :
          Number.isInteger(record.step_index) && record.model ? record : null;
        if (!row) continue;
        settings = { model: row.model, effort: row.effort?.level ?? row.effort ??
          row.reasoning_effort ?? row.reasoningEffort ?? row.thinkingLevel ??
          row.collaboration_mode?.settings?.reasoning_effort };
        break;
      } catch { /* A partially written record does not establish model identity. */ }
    }
    sessionCache = { key, settings };
    return settings;
  } catch {
    sessionCache = null;
    return "";
  } finally {
    if (fd != null) fs.closeSync(fd);
  }
}

function outputScale(model) {
  return process.env.CAPSULE_MODEL_PROFILE !== "0" && normalizeModel(model) === "gpt-6-astra"
    ? ASTRA_SCALE : 1;
}

function outputPolicy(model, policy) {
  const scale = outputScale(model);
  if (scale === 1) return policy;
  const result = { ...policy };
  for (const [key, floor] of [
    ["tool_max_chars", 900], ["tool_passthrough_chars", 220],
    ["tool_trigger_chars", 1200], ["thread_item_chars", 120],
  ]) {
    const value = policy[key];
    if (Number.isFinite(value) && value >= 0) {
      result[key] = Math.min(value, Math.max(floor, Math.floor(value * scale)));
    }
  }
  return result;
}

module.exports = { configuredModel, configuredSettings, normalizeModel, outputPolicy, outputScale,
  resolveModel, sessionModel, sessionSettings };
