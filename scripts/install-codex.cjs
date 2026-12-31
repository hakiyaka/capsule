"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { paths } = require("./install-hooks.cjs");
const { setup, listPlugins } = require("./codex-trust.cjs");

async function install() {
  const current = await listPlugins();
  if (current.some(h => h.pluginId !== "capsule@hakiyaka")) {
    throw new Error("Another Capsule plugin is installed. Disable it first to avoid duplicate hooks.");
  }
  const root = path.join(path.dirname(paths().target), "capsule-marketplace");
  const manifest = path.join(root, ".agents", "plugins", "marketplace.json");
  const source = path.resolve(__dirname, "..");
  const version = require("../.codex-plugin/plugin.json").version;
  if (!/^[\w.+-]+$/.test(version) || version.startsWith(".")) throw new Error("Invalid plugin version");
  const relative = "./plugins/capsule/" + version;
  const dest = path.join(root, relative);
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  for (const item of [".codex-plugin", ".mcp.json", "hooks", "scripts", "mcp", "skills", "package.json", "LICENSE"]) {
    fs.cpSync(path.join(source, item), path.join(dest, item), { recursive: true });
  }
  fs.writeFileSync(manifest, JSON.stringify({
    name: "hakiyaka", interface: { displayName: "Hakiyaka" },
    plugins: [{ name: "capsule", source: { source: "local", path: relative },
      policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" }, category: "Productivity" }],
  }, null, 2));
  const options = { cwd: root, windowsHide: true, stdio: "inherit", shell: process.platform === "win32" };
  execFileSync("codex", ["plugin", "marketplace", "add", "."], options);
  execFileSync("codex", ["plugin", "add", "capsule@hakiyaka"], options);
  const result = await setup(undefined, "capsule@hakiyaka");
  if (result.status !== "trusted") throw new Error(result.hint);
  const active = (await listPlugins()).find(h => h.pluginId === "capsule@hakiyaka");
  if (!active) throw new Error("Codex did not load the installed plugin");
  return { ...result, directory: path.dirname(path.dirname(active.sourcePath)) };
}

module.exports = { install };

if (require.main === module) install().then(result => console.log(JSON.stringify(result))).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
