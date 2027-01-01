"use strict";

// Resolve a snapshot on each report. Never use another thread's last selection.
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const profile = require("./model-profile.cjs");
const storage = require("./storage.cjs");

function level(value) {
  const v = typeof value === "string" ? value.toLowerCase().trim().replace(/^thinking_level_/, "") : "";
  return /^(none|off|disabled|minimal|low|medium|high|xhigh|max|auto|adaptive|default|ultra)$/.test(v) ? v : null;
}

function fields(value) {
  const raw = value?.modelSelection ?? value?.model_selection ?? value;
  const name = raw?.model?.id ?? raw?.model?.name ?? raw?.model ?? raw?.modelName ??
    raw?.model_slug ?? raw?.modelId ?? raw?.model_id ?? raw?.turn_context?.model;
  let model = profile.normalizeModel(name);
  if (!/^[a-z0-9][a-z0-9._:/ +\[\]()-]{0,159}$/.test(model)) model = null;
  const options = raw?.options || raw;
  let effort = level(options?.effort?.level ?? options?.effort ?? options?.reasoning_effort ??
    options?.reasoningEffort ?? options?.reasoning?.effort ?? options?.model_reasoning_effort ??
    options?.thinkingLevel ?? options?.thinking_level ?? options?.thinkingConfig?.thinkingLevel ??
    options?.turn_context?.effort);
  // Antigravity includes the thinking level in the model slug.
  const match = model?.match(/^((?:google\/)?gemini-.+)-(minimal|low|medium|high|xhigh|max)$/);
  if (match) {
    model = match[1];
    effort ??= match[2];
  }
  return { model, effort };
}

function t3Selection(thread) {
  if (typeof thread !== "string" || !thread || thread.length > 512) return null;
  const home = process.env.T3CODE_HOME || path.join(os.homedir(), ".t3");
  const file = path.join(home, "userdata", "statev2.sqlite");
  let db;
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    const { DatabaseSync } = require("node:sqlite");
    db = new DatabaseSync(file, { readOnly: true });
    const row = db.prepare("SELECT model_selection_json FROM projection_threads WHERE thread_id = ? AND deleted_at IS NULL LIMIT 1").get(thread);
    return row ? JSON.parse(row.model_selection_json) : null;
  } catch { return null; }
  finally { db?.close(); }
}

function pointerFile(root, id) {
  return path.join(root, "hooks", "runtime-" + storage.sha256(id) + ".json");
}

function codexSettings(root, id) {
  if (!root || typeof id !== "string" || !id) return null;
  const pointer = storage.readJson(pointerFile(root, id), null, {onError:"all"}) ??
    storage.readJson(path.join(root, "hooks", "provider-telemetry-current.json"), null, {onError:"all"});
  if (pointer?.thread_hash !== storage.sha256(id)) return null;
  return pointer;
}

function detect(args, meta, codex, root) {
  const thread = process.env.T3CODE_THREAD_ID || meta?.["t3code/threadId"];
  const file = args.session_file || args.sessionFile || args.transcript_path || args.transcriptPath ||
    args.rollout_path || args.rolloutPath;
  const useConfig = codex && !thread && !file;
  const pointer = useConfig ? codexSettings(root, meta?.threadId) : null;
  const candidates = [
    ["hook", args.capsule_runtime],
    ["host", meta],
    ["request", args],
    ["t3_thread", () => t3Selection(thread)],
    ["session", () => profile.sessionSettings(file || pointer?.session_file)],
    ["codex_config", () => useConfig && profile.configuredSettings()],
  ];
  let model = null, effort = null, modelSource = "unknown", effortSource = "unknown";
  for (const [source, read] of candidates) {
    const next = fields(typeof read === "function" ? read() : read);
    if (model && (source === "codex_config" || source === "request")) continue;
    if (model && next.model !== model) continue;
    if (next.effort && !effort) {
      effort = next.effort;
      effortSource = source;
    }
    if (!model && next.model) {
      model = next.model;
      modelSource = source;
    }
    // An explicit selection without effort clears any prior level.
    if (model && (effort || source !== "host")) break;
  }
  return { model, model_source: modelSource, reasoning_effort: effort, reasoning_source: effortSource,
    auto_detected: !!model && !!effort && [modelSource, effortSource].every(s => !["request", "codex_config"].includes(s)) };
}

module.exports = { fields, detect, pointerFile };
