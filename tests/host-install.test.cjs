"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { installT3, installAntigravity } = require("../scripts/install-hosts.cjs");
const { hooks, digest } = require("../scripts/host-bundle.cjs");
const { normalize, forAnalysis, format } = require("../scripts/host-hook.cjs");

function profile(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "capsule hosts "));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "userdata"));
  return [root, path.join(root, "userdata", "settings.json")];
}

test("T3 preserves other servers and provider settings, including on repeated installs", t => {
  const [home, file] = profile(t);
  const other = { command: "other", enabled: false, env: { TOKEN: "${TOKEN}" } };
  const state = { providers: { codex: { enabled: true } }, mcpServers: { other } };
  fs.writeFileSync(file, JSON.stringify(state));
  assert.equal(installT3(home).changed, true);
  const before = fs.readFileSync(file, "utf8");
  const settings = JSON.parse(before);
  assert.deepEqual(settings.providers, state.providers);
  assert.deepEqual(settings.mcpServers.other, other);
  const server = settings.mcpServers.capsule;
  assert.equal(server.command, process.execPath);
  assert.ok(fs.statSync(server.args[1]).isFile());
  assert.equal(installT3(home).changed, false);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  settings.mcpServers.capsule.enabled = false;
  fs.writeFileSync(file, JSON.stringify(settings));
  assert.throws(() => installT3(home), /disabled/);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), settings);
});

test("no overwrite of conflicting, malformed or unrelated settings", t => {
  const [home, file] = profile(t);
  for (const value of ["{", "null", '{"mcpServers":[]}', '{"mcpServers":{"capsule":{"command":"other"}}}']) {
    fs.writeFileSync(file, value);
    assert.throws(() => installT3(home));
    assert.equal(fs.readFileSync(file, "utf8"), value);
  }
  const dir = path.join(home, "plugins", "capsule");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "note"), "mine");
  assert.throws(() => installAntigravity(home), /unmanaged/);
  assert.equal(fs.readFileSync(path.join(dir, "note"), "utf8"), "mine");
});

test("Claude cache rollback tolerates only its top-level orphan timestamp", t => {
  const [dir] = profile(t);
  const expected = digest(dir);
  fs.writeFileSync(path.join(dir, ".orphaned_at"), "123");
  assert.notEqual(digest(dir), expected);
  assert.equal(digest(dir, { claudeCache: true }), expected);
  fs.writeFileSync(path.join(dir, "userdata", ".orphaned_at"), "123");
  assert.notEqual(digest(dir, { claudeCache: true }), expected);
});

test("invalid host argument fails before changing another profile", t => {
  const [home, file] = profile(t);
  const res = spawnSync(process.execPath, [require.resolve("../scripts/install-hosts.cjs"), "t3", "unknown"],
    { env: { ...process.env, T3CODE_HOME: home } });
  assert.equal(res.status, 1);
  assert.equal(fs.existsSync(file), false);
});

test("adapters use the host's native event shapes and leave tool permission checks in place", () => {
  const claude = hooks("claude").hooks;
  const agy = hooks("antigravity").capsule;
  assert.equal(Object.keys(claude).length, 6);
  assert.equal(Object.keys(agy).length, 5);
  assert.match(claude.SessionStart[0].hooks[0].command, /CLAUDE_PLUGIN_ROOT/);
  assert.match(agy.PreInvocation[0].command, /userpromptsubmit antigravity$/);
  assert.match(agy.PostToolUse[0].matcher, /run_command/);
  const hook = { hookSpecificOutput: { permissionDecision: "allow", hookEventName: "PreToolUse" } };
  for (const host of ["claude", "antigravity"]) assert.deepEqual(format(host, "pretooluse", {}, hook), {});
  hook.hookSpecificOutput.permissionDecision = "deny";
  assert.equal(format("antigravity", "pretooluse", {}, hook).decision, "deny");
  assert.equal(format("claude", "pretooluse", {}, hook).hookSpecificOutput.permissionDecision, "deny");
});

test("Antigravity translates conversation, tool and prompt data without duplicating a prompt", () => {
  const input = { conversationId: "test", cwd: "/repo", toolCall: {
    id: "a", name: "run_command", args: { CommandLine: "npm test" } }, result: "done" };
  const normalized = normalize("antigravity", "posttooluse", input);
  assert.equal(normalized.session_id, "test");
  assert.equal(normalized.tool_name, "Bash");
  assert.equal(normalized.tool_input.command, "npm test");
  assert.equal(normalized.tool_response, "done");
  const prompt = { lastUserInput: "test", invocationNum: 0 };
  assert.equal(normalize("antigravity", "userpromptsubmit", prompt).prompt, "test");
  assert.equal(normalize("antigravity", "userpromptsubmit", { ...prompt, invocationNum: 1 }), null);
  assert.equal(normalize("antigravity", "stop", { fullyIdle: false }), null);
  const context = { hookSpecificOutput: { additionalContext: "hint" } };
  assert.equal(format("antigravity", "sessionstart", {}, context).injectSteps[0].systemMessage.systemMessage, "hint");
});

test("native output replacement does not stop a turn or suppress error details", () => {
  const reply = { continue: false, reason: "summary", hookSpecificOutput: { hookEventName: "PostToolUse" } };
  const input = { tool_name: "Bash", tool_response: { stdout: "large", stderr: "warning" } };
  assert.equal(forAnalysis("claude", "posttooluse", input).tool_response, "large");
  const data = format("claude", "posttooluse", input, reply);
  assert.deepEqual(data.hookSpecificOutput.updatedToolOutput, { stdout: "summary", stderr: "warning" });
  assert.equal(data.continue, undefined);
  assert.deepEqual(format("antigravity", "posttooluse", { tool_response: "raw" }, reply), { overwriteResult: "summary" });
  assert.deepEqual(format("antigravity", "posttooluse", { tool_response: "raw", error: "failed" }, reply), {});
});
