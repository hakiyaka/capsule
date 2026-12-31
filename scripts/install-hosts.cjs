"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { build, digest } = require("./host-bundle.cjs");

// Only literal CLI arguments are passed to the Windows command shims. User paths
// are passed as cwd or JSON values so that spaces and shell characters are safe.
function cli(name, args, cwd) {
  return execFileSync(name, args, {
    cwd, encoding: "utf8", timeout: 60000, windowsHide: true,
    shell: process.platform === "win32" && name !== "agy",
    stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 * 1024 * 1024,
  }).trim();
}

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

function read(file) {
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error("Expected a regular file: " + file);
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function replaceJson(file, previous, value) {
  const temp = file + "." + process.pid + ".tmp";
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  try {
    if (read(file) !== previous) throw new Error("Configuration changed during installation. Retry.");
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
}

function stage(parent, host, apply) {
  fs.mkdirSync(parent, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(parent, ".capsule-stage-"));
  let completed = false;
  try {
    const dir = path.join(tmp, "capsule");
    const version = build(dir, host);
    const result = apply(dir, version, tmp);
    completed = true;
    return result;
  } finally {
    // A failed rollback must leave the original plugin available for recovery.
    if (completed || !fs.existsSync(path.join(tmp, "previous"))) {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
}

function publish(dir, target) {
  if (fs.existsSync(target)) {
    if (!fs.lstatSync(target).isDirectory() || digest(target) !== digest(dir)) {
      throw new Error("Local Capsule package was modified: " + target);
    }
  } else fs.renameSync(dir, target);
}

function installT3(home) {
  const file = path.join(home, "userdata", "settings.json");
  const previous = read(file);
  const settings = previous === null ? {} : JSON.parse(previous.replace(/^\uFEFF/, ""));
  if (!object(settings) || ("mcpServers" in settings && !object(settings.mcpServers))) {
    throw new Error("Invalid T3 Code settings. No changes made.");
  }
  const servers = settings.mcpServers ??= {};
  const parent = path.join(home, "capsule-local");
  const old = servers.capsule;
  if ("capsule" in servers) {
    const script = old?.args?.[1];
    const release = typeof script === "string" ? path.dirname(path.dirname(script)) : "";
    if (!object(old) || old.enabled === false || !Array.isArray(old.args) || old.args.length !== 2 ||
        old.args[0] !== "--no-warnings" || path.dirname(release) !== parent ||
        script !== path.join(release, "mcp", "server.cjs") || !/^[\d.]+-local\.h[0-9a-f]{16}$/.test(path.basename(release)) ||
        !["node", "node.exe"].includes(path.basename(String(old.command)).toLowerCase()) || "url" in old) {
      throw new Error("T3 Code already has a different or disabled capsule server. Kept it unchanged.");
    }
  }
  return stage(parent, "t3", (dir, version) => {
    const target = path.join(parent, version);
    publish(dir, target);
    const script = path.join(target, "mcp", "server.cjs");
    const changed = old?.command !== process.execPath || old?.args?.[1] !== script;
    if (changed) {
      servers.capsule = { ...old, command: process.execPath, args: ["--no-warnings", script] };
      replaceJson(file, previous, settings);
    }
    return { status: "configured", version, changed, hooks: "provider", directory: target };
  });
}

function installClaude(home) {
  const root = path.join(home, "capsule-marketplace");
  const name = "hakiyaka-capsule";
  const id = "capsule@" + name;
  const run = (...args) => cli("claude", ["plugin", ...args], root);
  const installed = () => JSON.parse(run("list", "--json")).find(p => p.id === id && p.scope === "user");
  return stage(root, "claude", (dir, version) => {
    const market = JSON.parse(run("marketplace", "list", "--json")).find(m => m.name === name);
    if (market && (market.source !== "directory" || path.resolve(market.path) !== root)) {
      throw new Error("Claude Code marketplace name is already in use.");
    }
    const old = installed();
    if (old && !old.enabled) throw new Error("The Claude Code plugin is disabled. Kept it disabled.");
    const target = path.join(root, version);
    publish(dir, target);
    const manifest = path.join(root, ".claude-plugin", "marketplace.json");
    const previous = read(manifest);
    const data = { name, owner: { name: "Capsule contributors" },
      plugins: [{ name: "capsule", source: "./" + version, description: "Local context compression." }] };
    if (previous) {
      const existing = JSON.parse(previous);
      if (existing.name !== name || existing.plugins?.length !== 1 || existing.plugins[0].name !== "capsule") {
        throw new Error("Unexpected Claude Code marketplace. Kept it unchanged.");
      }
    }
    if (!previous || JSON.stringify(JSON.parse(previous)) !== JSON.stringify(data)) replaceJson(manifest, previous, data);
    if (!market) run("marketplace", "add", "./");
    const changed = old?.version !== version;
    if (changed) run(old ? "update" : "install", id, "--scope", "user");
    const active = changed ? installed() : old;
    if (!active?.enabled || active.version !== version ||
        digest(active.installPath, { claudeCache: true }) !== digest(target)) {
      throw new Error("Claude Code did not confirm the expected Capsule plugin. Check /plugin.");
    }
    return { status: "enabled", version, changed, directory: active.installPath };
  });
}

function installAntigravity(config) {
  const target = path.join(config, "plugins", "capsule");
  const receipt = path.join(config, "capsule-install.json");
  return stage(config, "antigravity", (dir, version, tmp) => {
    const current = read(receipt);
    const exists = fs.existsSync(target);
    const before = exists && fs.lstatSync(target).isDirectory() && digest(target);
    if (exists && (!before || !current || JSON.parse(current).digest !== before)) {
      throw new Error("An unmanaged or edited Antigravity plugin exists. Kept it unchanged.");
    }
    cli("agy", ["plugin", "validate", "./", "--strict", "--json"], dir);
    const expected = digest(dir);
    const changed = before !== expected;
    const backup = path.join(tmp, "previous");
    if (changed) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (exists) fs.renameSync(target, backup);
    }
    try {
      if (changed) fs.renameSync(dir, target);
      const plugins = JSON.parse(cli("agy", ["plugin", "list", "--json"], config));
      const active = plugins.find(p => p.name === "capsule" && path.resolve(p.path) === target);
      if (!active?.enabled || active.version !== version || !active.hooks?.includes("capsule") ||
          !active.mcpServers?.includes("capsule")) {
        throw new Error("Antigravity did not confirm the plugin, hooks and MCP server. Check /plugin.");
      }
      if (changed) replaceJson(receipt, current, { version, digest: expected });
      return { status: "enabled", version, changed, directory: target };
    } catch (error) {
      if (changed && !fs.existsSync(dir)) fs.renameSync(target, dir);
      if (changed && exists) fs.renameSync(backup, target);
      throw error;
    }
  });
}

const hosts = {
  t3: () => installT3(path.resolve(process.env.T3CODE_HOME || path.join(os.homedir(), ".t3"))),
  claude: () => installClaude(path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"))),
  antigravity: () => installAntigravity(path.join(os.homedir(), ".gemini", "config")),
  codex: () => require("./install-codex.cjs").install(),
};

async function main(args) {
  const selected = args.length ? [...new Set(args.map(a => a === "t3code" ? "t3" : a))] : Object.keys(hosts);
  if (selected.some(h => !Object.hasOwn(hosts, h))) {
    console.error("Choose one or more of t3, claude, antigravity, codex. Omit names for all four.");
    process.exitCode = 1;
    return;
  }
  const installed = [];
  for (const host of selected) {
    try {
      const result = await hosts[host]();
      installed.push(host);
      console.log(JSON.stringify({ host, ...result }));
    } catch (error) {
      console.error(JSON.stringify({ host, status: "error", message: error.message.split("\n")[0] }));
      process.exitCode = 1;
    }
  }
  if (installed.length && process.env.CAPSULE_AUTO_UPDATE !== "0") {
    const updates = require("./auto-update.cjs");
    const status = updates.register(installed);
    console.log(JSON.stringify({ updates: status }));
  }
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error("Capsule setup:", error.message);
  process.exitCode = 1;
});
module.exports = { installT3, installClaude, installAntigravity };
