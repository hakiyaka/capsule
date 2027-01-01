"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { createInterface } = require("node:readline");
const { once } = require("node:events");
const repo = path.resolve(__dirname, "..");

async function start(t, client, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-runtime-"));
  const env = { ...process.env, CAPSULE_STATE: path.join(dir, "state"), CODEX_HOME: dir,
    T3CODE_HOME: dir, CAPSULE_REASONING_GOVERNOR: "0", ...extra };
  const server = spawn(process.execPath, ["--no-warnings", "mcp/server.cjs"], {cwd: repo, env});
  t.after(async () => {
    if (server.exitCode == null) {
      const done = once(server, "exit");
      server.kill();
      await done;
    }
    fs.rmSync(dir, {recursive: true, force: true});
  });
  const lines = createInterface({input:server.stdout})[Symbol.asyncIterator]();
  let id = 0;
  async function call(method, params) {
    server.stdin.write(JSON.stringify({jsonrpc:"2.0", id:++id, method, params}) + "\n");
    const row = JSON.parse((await lines.next()).value);
    assert.equal(row.id, id);
    assert.ok(!row.error && !row.result.isError, JSON.stringify(row.error || row.result.content?.[0]));
    return row.result;
  }
  await call("initialize", {clientInfo:{name:client, version:"1"}, capabilities:{}});
  function hook(host, input) {
    const r = spawnSync(process.execPath, ["--no-warnings", "scripts/hook.cjs", "pretooluse", ...host ? [host] : []],
      {cwd:repo, env, input:JSON.stringify({cwd:dir, ...input}), encoding:"utf8", timeout:15000});
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  }
  async function report(args, meta = {}) {
    const result = await call("tools/call", {name:"capsule", arguments:args, _meta:meta});
    return JSON.parse(result.content[0].text).dollar_estimate;
  }
  return {dir, hook, report};
}

function check(estimate, model, effort, source) {
  const r = estimate.runtime;
  assert.equal(r.model, model);
  assert.equal(r.reasoning_effort, effort);
  assert.equal(r.model_source, source);
  assert.equal(r.reasoning_source, effort ? source : "unknown");
  assert.equal(r.auto_detected, Boolean(model && effort && source !== "codex_config"));
}

test("Codex refreshes the matching turn across concurrent hooks, config changes and missing levels", async t => {
  const {dir, hook, report} = await start(t, "codex-mcp-client");
  const config = path.join(dir, "config.toml");
  const read = threadId => report({action:"stats"}, {threadId});
  fs.writeFileSync(config, 'model="gpt-6-sol"\nmodel_reasoning_effort="medium"\n');
  check(await read("a"), "gpt-6-sol", "medium", "codex_config");
  fs.writeFileSync(config, 'model="gpt-6.2-sol"\nmodel_reasoning_effort="max"\n');
  check(await read("a"), "gpt-6.2-sol", "max", "codex_config");
  function turn(id, model, effort) {
    const transcript_path = path.join(dir, id + ".jsonl");
    fs.appendFileSync(transcript_path, JSON.stringify({type:"turn_context", payload:{model, effort}})+"\n");
    hook("", {session_id:id, transcript_path, tool_name:"Bash", tool_input:{command:"echo ok"}});
  }
  turn("a", "gpt-6.3-astra", "high");
  turn("b", "gpt-6-sol", "low");
  check(await read("a"), "gpt-6.3-astra", "high", "session");
  check(await read("b"), "gpt-6-sol", "low", "session");
  turn("a", "gpt-6.3-astra", "xhigh");
  check(await read("a"), "gpt-6.3-astra", "xhigh", "session");
  turn("a", "gpt-6-luna");
  check(await read("a"), "gpt-6-luna", null, "session");
  check(await report({action:"ledger"}, {threadId:"a", model:"gpt-6-sol", reasoning:{effort:"high"}}),
    "gpt-6-sol", "high", "host");
});

test("Claude Code PreToolUse passes current model and effort without changing price overrides", async t => {
  const {hook, report} = await start(t, "claude-code");
  for (const [model, effort] of [["claude-opus-4-6[1m]", "high"], ["claude-opus-4-6[1m]", "max"],
    ["claude-sonnet-5-6", "medium"], ["claude-sonnet-5-6", null]]) {
    const input = {session_id:"one", tool_name:"mcp__plugin_capsule_capsule__capsule",
      model, effort:{level:effort}, tool_input:{action:"gain",payload:{pricing_model:"gpt-6-sol"}}};
    const reply = hook("claude", input);
    const estimate = await report(reply.hookSpecificOutput.updatedInput);
    check(estimate, model, effort, "hook");
    assert.equal(estimate.runtime.provider, "anthropic");
    assert.equal(estimate.model, "gpt-6-sol");
  }
});

test("Antigravity eager and lazy tools refresh Gemini suffixes without changing other arguments", async t => {
  const {hook, report} = await start(t, "antigravity");
  for (const [lazy, model, level] of [[true,"gemini-helium","medium"], [false,"gemini-helium","high"],
    [true,"gemini-3.6-flash","low"], [false,"gemini-4-carbon",null]]) {
    const args = {action:"ledger", payload:{cached_share:0.3}};
    const toolCall = lazy ? {name:"call_mcp_tool", args:{ServerName:"capsule", ToolName:"capsule", Arguments:args}}
      : {name:"mcp_capsule_capsule", args};
    const reply = hook("antigravity", {conversationId:"one", modelName:model+(level ? "-"+level : ""), toolCall});
    const sent = {...toolCall.args, ...reply.overwrite};
    const estimate = await report(lazy ? sent.Arguments : sent);
    check(estimate, model, level, "hook");
    assert.equal(estimate.model, model);
    assert.equal(estimate.cached_share_assumption, 0.3);
    assert.equal(reply.decision, undefined);
  }
});

test("T3 Code re-reads the selected thread and never borrows another or a deleted selection", async t => {
  if (!require("node:module").isBuiltin("node:sqlite")) return t.skip("node:sqlite unavailable");
  const {dir, report} = await start(t, "codex-mcp-client", {T3CODE_THREAD_ID:"mine"});
  const read = () => report({action:"gain"});
  fs.mkdirSync(path.join(dir, "userdata"));
  const db = new (require("node:sqlite").DatabaseSync)(path.join(dir,"userdata","statev2.sqlite"));
  try {
    db.exec("CREATE TABLE projection_threads(thread_id TEXT PRIMARY KEY, model_selection_json TEXT, deleted_at TEXT)");
    const put = db.prepare("INSERT OR REPLACE INTO projection_threads VALUES(?,?,NULL)");
    put.run("other", JSON.stringify({model:"gpt-6-sol", options:{reasoningEffort:"max"}}));
    check(await read(), null, null, "unknown");
    for (const [model, effort] of [["gpt-6-sol","low"], ["gpt-6-sol","high"], ["claude-opus-5-6","max"]]) {
      put.run("mine", JSON.stringify({model, options:{reasoningEffort:effort}}));
      check(await read(), model, effort, "t3_thread");
    }
    db.exec("UPDATE projection_threads SET deleted_at='today' WHERE thread_id='mine'");
    check(await read(), null, null, "unknown");
    put.run("mine", "malformed");
    check(await read(), null, null, "unknown");
    check(await report({action:"stats"}, {modelSelection:{model:"gemini-4-neon",options:{thinkingLevel:"HIGH"}}}),
      "gemini-4-neon", "high", "host");
  } finally { db.close(); }
});
