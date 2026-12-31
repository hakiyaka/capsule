"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const pkg = require("../package.json");

const source = path.resolve(__dirname, "..");
const events = Object.keys(require("../hooks/hooks.json").hooks);
const metadata = {
  name: "capsule", description: "Local context compression, exact retrieval and session continuity.",
  author: { name: "Capsule contributors" }, homepage: pkg.homepage,
  repository: "https://github.com/hakiyaka/capsule", license: pkg.license,
};

function hooks(host) {
  const groups = {};
  const agy = host === "antigravity";
  const file = agy ? "./scripts/hook.cjs" : '"${CLAUDE_PLUGIN_ROOT}/scripts/hook.cjs"';
  for (const event of events) {
    if (agy && event === "PreCompact") continue;
    const key = agy && event === "UserPromptSubmit" ? "PreInvocation" : event;
    const handlers = [{
      type: "command", timeout: 10,
      command: `node --no-warnings ${file} ${event.toLowerCase()} ${host}`,
    }];
    if (event === "PreToolUse" || event === "PostToolUse") {
      const matcher = agy ? "run_command|call_mcp_tool|mcp_.*|read_file" : "Bash|Read|Grep|Glob|mcp__.*";
      groups[key] = [{ matcher, hooks: handlers }];
    } else {
      groups[key] = agy ? handlers : [{ hooks: handlers }];
    }
  }
  return agy ? { capsule: groups } : { hooks: groups };
}

function json(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
}

function digest(root, { claudeCache = false } = {}) {
  const hash = createHash("sha256");
  function walk(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      const stat = fs.lstatSync(file);
      if (stat.isDirectory()) walk(file);
      else if (stat.isFile()) {
        // Claude Code marks inactive cache entries and reuses them on rollback.
        if (claudeCache && dir === root && name === ".orphaned_at") continue;
        hash.update(path.relative(root, file).split(path.sep).join("/") + "\0" + stat.size + "\0");
        hash.update(fs.readFileSync(file));
      } else throw new Error("Unexpected link or special file in Capsule bundle");
    }
  }
  walk(root);
  return hash.digest("hex");
}

function build(root, host) {
  for (const item of ["mcp", "scripts/hook.cjs", "scripts/host-hook.cjs", "scripts/install-hooks.cjs",
    "scripts/cli.cjs", "scripts/skill-router.cjs", "scripts/cognition.cjs", "skills", "package.json", "LICENSE"]) {
    fs.cpSync(path.join(source, item), path.join(root, item), { recursive: true });
  }
  if (host !== "t3") {
    const agy = host === "antigravity";
    const base = agy ? "${PLUGIN_ROOT}" : "${CLAUDE_PLUGIN_ROOT}";
    json(path.join(root, agy ? "mcp_config.json" : ".mcp.json"), {
      mcpServers: { capsule: { command: "node", args: ["--no-warnings", base + "/mcp/server.cjs"] } },
    });
    json(path.join(root, agy ? "hooks.json" : "hooks/hooks.json"), hooks(host));
  }
  const version = pkg.version + "-local.h" + digest(root).slice(0, 16);
  if (host !== "t3") {
    json(path.join(root, host === "claude" ? ".claude-plugin/plugin.json" : "plugin.json"),
      { ...metadata, version });
  }
  return version;
}

module.exports = { build, digest, hooks };
