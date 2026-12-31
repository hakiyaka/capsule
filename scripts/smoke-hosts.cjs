"use strict";

// Optional live-CLI checks. No model requests or changes to the caller's profiles.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "Capsule host smoke "));
const source = path.join(root, "source");
const state = path.join(root, "state");
const env = {
  ...process.env, HOME: root, USERPROFILE: root, CAPSULE_STATE: state,
  CAPSULE_AUTO_UPDATE: "0",
  CLAUDE_CONFIG_DIR: path.join(root, ".claude"), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  T3CODE_HOME: path.join(root, ".t3"), CODEX_HOME: path.join(root, ".codex"),
  APPDATA: path.join(root, "roaming"), LOCALAPPDATA: path.join(root, "local"),
  XDG_CONFIG_HOME: path.join(root, "config"), XDG_STATE_HOME: path.join(root, "xdg-state"),
  XDG_CACHE_HOME: path.join(root, "cache"),
};
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const lines = text => text.trim().split(/\r?\n/).filter(s => s.startsWith("{")).map(s => JSON.parse(s));

function run(program, args, cwd = root, input = "") {
  return execFileSync(program, args, {
    env, input, cwd, encoding: "utf8", windowsHide: true, timeout: 150000,
    shell: process.platform === "win32" && ["claude", "t3", "codex"].includes(program),
    stdio: ["pipe", "pipe", "inherit"],
  });
}

function checkServer(spec, dir) {
  const args = spec.args.map(s => s.replace(/\$\{(?:CLAUDE_)?PLUGIN_ROOT\}/g, () => dir));
  const requests = [
    { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18",
      capabilities: {}, clientInfo: { name: "capsule-host-test", version: "1" } } },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/list", params: {} },
    { id: 3, method: "tools/call", params: { name: "capsule", arguments: { action: "doctor", payload: {} } } },
  ].map(request => JSON.stringify({ jsonrpc: "2.0", ...request })).join("\n") + "\n";
  const replies = lines(run(spec.command, args, dir, requests));
  assert.ok(replies.find(r => r.id === 1)?.result?.serverInfo);
  assert.ok(replies.find(r => r.id === 2)?.result?.tools.some(t => t.name === "capsule"));
  const doctor = replies.find(r => r.id === 3)?.result;
  assert.ok(doctor && !doctor.isError && JSON.parse(doctor.content[0].text).ok, "MCP doctor failed in " + dir);
}

function checkHooks(host, dir) {
  const agy = host === "antigravity";
  const groups = agy ? read(path.join(dir, "hooks.json")).capsule : read(path.join(dir, "hooks/hooks.json")).hooks;
  assert.equal(Object.keys(groups).length, agy ? 5 : 6);
  for (const [event, entries] of Object.entries(groups)) {
    const command = (entries[0].hooks || entries)[0].command;
    const args = command.match(/^(?:node --no-warnings )(?:"\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/hook\.cjs"|\.\/scripts\/hook\.cjs) ([a-z]+)(?: (claude|antigravity))?$/);
    assert.ok(args && (args[2] || "codex") === host, command);
    const input = agy ? { cwd: root, conversationId: host, hookEventName: event, lastUserInput: "hello",
      invocationNum: 0, toolCall: { name: "run_command", id: "1", args: { CommandLine: "echo test" } }, result: "test" }
      : { cwd: root, session_id: host, hook_event_name: event, prompt: "hello", tool_name: "Bash",
        tool_input: { command: "echo test" }, tool_response: { stdout: "test", stderr: "" } };
    const heartbeat = path.join(state, "hooks", "heartbeat-" + args[1] + ".json");
    fs.rmSync(heartbeat, { force: true });
    const response = JSON.parse(run(process.execPath,
      ["--no-warnings", "./scripts/hook.cjs", ...args.slice(1).filter(Boolean)], dir, JSON.stringify(input)));
    assert.equal(read(heartbeat).event, args[1]);
    if (host !== "codex") assert.notEqual(response.continue, false);
  }
  const errors = path.join(state, "hooks", "errors.jsonl");
  assert.ok(!fs.existsSync(errors) || !fs.readFileSync(errors, "utf8").trim(), host + " logged hook errors");
}

function checkInstalled(pluginVersion = read(path.join(source, ".codex-plugin/plugin.json")).version) {
  const t3 = read(path.join(env.T3CODE_HOME, "userdata", "settings.json")).mcpServers.capsule;
  checkServer(t3, root);
  const claude = JSON.parse(run("claude", ["plugin", "list", "--json"])).find(p => p.id === "capsule@hakiyaka-capsule");
  assert.ok(claude?.enabled && claude.mcpServers?.capsule);
  run("claude", ["plugin", "validate", "./"], claude.installPath);
  const agy = JSON.parse(run("agy", ["plugin", "list", "--json"])).find(p => p.name === "capsule");
  assert.ok(agy?.enabled && agy.hooks.includes("capsule") && agy.mcpServers.includes("capsule"));
  const codex = path.join(env.CODEX_HOME, "plugins/cache/hakiyaka/capsule", pluginVersion);
  for (const [host, dir] of [["claude", claude.installPath], ["antigravity", agy.path], ["codex", codex]]) {
    checkServer(read(path.join(dir, host === "antigravity" ? "mcp_config.json" : ".mcp.json")).mcpServers.capsule, dir);
    checkHooks(host, dir);
  }
  console.log("Four MCP doctor calls and 17 hook invocations passed.");
}

function install(changed) {
  const rows = lines(run(process.execPath, ["scripts/install-hosts.cjs"], source)).filter(r => r.host);
  assert.deepEqual(rows.map(r => r.host), ["t3", "claude", "antigravity", "codex"]);
  for (const row of rows.slice(0, 3)) assert.equal(row.changed, changed, row.host);
  assert.equal(rows[3].status, "trusted");
  assert.equal(rows[3].updated, changed ? 6 : 0);
  console.log(JSON.stringify(rows));
}

async function verify() {
  Object.assign(process.env, env);
  for (const dir of [env.CLAUDE_CONFIG_DIR, env.CODEX_HOME, env.T3CODE_HOME, env.APPDATA, env.LOCALAPPDATA]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  for (const name of ["t3", "claude", "agy", "codex"]) console.log(name, run(name, ["--version"]).trim());
  for (const item of [".codex-plugin", ".mcp.json", "hooks", "scripts", "mcp", "skills", "package.json", "LICENSE"]) {
    fs.cpSync(path.join(__dirname, "..", item), path.join(source, item), { recursive: true });
  }
  install(true);
  checkInstalled();
  install(false);
  const plugin = path.join(source, ".codex-plugin/plugin.json");
  const initial = read(plugin).version;
  const { controller, activate } = require("./auto-update.cjs");
  const all = ["t3", "claude", "antigravity", "codex"];
  const initialState = {};
  let fail = true;
  // Use a local release fixture. Never register a live task or publish a tag.
  const manager = controller(path.join(root, "updater"), {
    schedule: () => "test",
    latest: () => ({ draft: false, prerelease: false, tag_name: "v99.0.0" }),
    stage: () => source,
    activate(host, dir, profile) {
      const next = read(path.join(dir, "package.json")).version === "99.0.0";
      activate(host, dir, profile);
      if (fail && next && host === "codex") throw new Error("simulated final host failure");
      if (!next) initialState[host] = "restored";
    },
  });
  manager.register(all, source);
  const pkg = path.join(source, "package.json");
  fs.writeFileSync(pkg, JSON.stringify({ ...read(pkg), version: "99.0.0" }));
  fs.writeFileSync(plugin, JSON.stringify({ ...read(plugin), version: "99.0.0+codex.20990101000000" }));
  const hooks = path.join(source, "hooks/hooks.json");
  const updated = read(hooks);
  updated.hooks.PreToolUse[0].hooks[0].timeout++;
  fs.writeFileSync(hooks, JSON.stringify(updated));
  fs.appendFileSync(path.join(source, "scripts/host-hook.cjs"), "\n// New test build\n");
  await assert.rejects(manager.check(), /rolled back: simulated final host failure/);
  assert.deepEqual(Object.keys(initialState), [...all].reverse());
  console.log("Recovered all four host versions after a forced failure.");
  checkInstalled(initial);
  fail = false;
  assert.deepEqual((await manager.check(true)).hosts, all);
  assert.equal((await manager.check()).status, "already-checked");
  console.log("Automatic upgrade and repeat-check suppression passed.");
  checkInstalled();
  install(false);
}

async function cleanup() {
  // On Windows host processes can briefly retain an open directory after
  // their CLI exits. Retry the entire tree, including nested EBUSY failures.
  for (let i = 0; ; i++) {
    try {
      await fs.promises.rm(root, { recursive: true, force: true });
      return;
    } catch (error) {
      if (i >= 40 || !["EPERM", "EBUSY", "ENOTEMPTY"].includes(error.code)) throw error;
      await new Promise(resolve => setTimeout(resolve, 750));
    }
  }
}

Promise.resolve().then(verify).finally(cleanup).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
