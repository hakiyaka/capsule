"use strict";

const { spawn } = require("node:child_process");
const readline = require("node:readline");
const path = require("node:path");
const fs = require("node:fs");
const events = Object.keys(require("../hooks/hooks.json").hooks);

// Let the installed Codex resolve plugin paths, hashes and trust status.
function request(method, params) {
  return new Promise((resolve, reject) => {
    const child = spawn("codex", ["app-server"], {
      shell: process.platform === "win32", windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
    });
    const lines = readline.createInterface({ input: child.stdout });
    const timer = setTimeout(() => finish(new Error("Codex app-server timed out")), 20000);
    let done = false;
    function finish(error, result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      lines.close();
      child.stdin.end();
      // Closing stdin tells the stdio server to exit. Drain stdout rather
      // than detaching while Codex is still holding its profile open.
      child.stdout.resume();
      const shutdown = setTimeout(() => {
        child.stdout.destroy();
        child.unref();
      }, 5000);
      child.once("close", () => clearTimeout(shutdown));
      shutdown.unref();
      if (error) child.kill();
      if (error) reject(error);
      else resolve(result);
    }
    child.once("error", finish);
    child.stdin.on("error", finish);
    child.once("close", () => finish(new Error("Codex app-server closed before replying")));
    function send(message) {
      child.stdin.write(JSON.stringify(message) + "\n");
    }
    lines.on("line", line => {
      let reply;
      try { reply = JSON.parse(line); } catch { return; }
      if (reply.error) return finish(new Error(reply.error.message));
      if (reply.id === 1) {
        send({ method: "initialized" });
        send({ id: 2, method, params });
      } else if (reply.id === 2) finish(null, reply.result);
    });
    send({ id: 1, method: "initialize", params: {
      clientInfo: { name: "capsule-setup", version: "1.0.0" },
    } });
  });
}

function pluginHooks(data) {
  if (data.length !== 1 || data[0].errors.length) throw new Error("Cannot verify Codex hook sources");
  return data[0].hooks.filter(h => h.source === "plugin" && /^capsule@[\w.-]+$/.test(h.pluginId));
}

function review(hooks) {
  if (!hooks.length) return [];
  if (new Set(hooks.map(h => h.sourcePath)).size !== 1) throw new Error("Multiple Capsule installations");
  const installed = path.dirname(path.dirname(hooks[0].sourcePath));
  verifyBundle(installed);
  return hooks.filter(h => h.enabled && !h.isManaged).map(h => {
    const event = events.find(e => e[0].toLowerCase() + e.slice(1) === h.eventName);
    const key = event && event.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
    const root = path.dirname(path.dirname(h.sourcePath));
    const command = `node --no-warnings "${root}/scripts/hook.cjs" ${event?.toLowerCase()}`;
    if (!event || h.key !== `${h.pluginId}:hooks/hooks.json:${key}:0:0` ||
        h.handlerType !== "command" || h.command !== command ||
        !/^sha256:[a-f0-9]{64}(?:\/sha256:[a-f0-9]{64})?$/.test(h.currentHash) ||
        !["trusted", "untrusted", "modified"].includes(h.trustStatus)) {
      throw new Error("Unexpected Capsule hook. Review manually in /hooks");
    }
    return h;
  });
}

function verifyBundle(installed) {
  const source = path.resolve(__dirname, "..");
  function compare(item) {
    const local = path.join(source, item);
    const cached = path.join(installed, item);
    const stat = fs.lstatSync(cached);
    if (stat.isDirectory() && fs.lstatSync(local).isDirectory()) {
      const entries = fs.readdirSync(local).sort();
      if (JSON.stringify(entries) !== JSON.stringify(fs.readdirSync(cached).sort())) {
        throw new Error("Unexpected Capsule directory contents: " + item);
      }
      for (const name of entries) compare(path.join(item, name));
    } else if (!stat.isFile() || !fs.lstatSync(local).isFile() ||
        !fs.readFileSync(local).equals(fs.readFileSync(cached))) {
      throw new Error("Capsule bundle mismatch: " + item);
    }
  }
  for (const item of [".codex-plugin", ".mcp.json", "package.json", "hooks", "scripts", "mcp"]) compare(item);
}

async function listPlugins(rpc = request) {
  return pluginHooks((await rpc("hooks/list", { cwds: [process.cwd()] })).data);
}

async function setup(rpc = request, pluginId) {
  const list = async () => review(await listPlugins(rpc));
  const hooks = await list();
  if (pluginId && hooks.some(h => h.pluginId !== pluginId)) throw new Error("Unexpected Capsule plugin source");
  if (!hooks.length) return { status: "no-enabled-plugin-hooks", hint: "Enable the Capsule plugin and rerun npm run hooks:install" };
  const pending = hooks.filter(h => h.trustStatus !== "trusted");
  if (!pending.length) return { status: "trusted", updated: 0 };
  const latest = await list();
  if (JSON.stringify(latest) !== JSON.stringify(hooks)) throw new Error("Hooks changed during review. Run setup again");
  const edits = pending.map(h => {
    const [trusted_hash, trusted_content_hash] = h.currentHash.split("/");
    return { keyPath: "hooks.state." + JSON.stringify(h.key), mergeStrategy: "upsert",
      value: { trusted_hash, trusted_content_hash } };
  });
  await rpc("config/batchWrite", { edits });
  const verified = await list();
  if (!hooks.every(h => verified.some(v => v.key === h.key && v.currentHash === h.currentHash && v.trustStatus === "trusted"))) {
    throw new Error("Codex did not confirm hook trust. Check /hooks");
  }
  return { status: "trusted", updated: edits.length };
}

module.exports = { setup, listPlugins };
