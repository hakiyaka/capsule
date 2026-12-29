"use strict";

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const test = require("node:test");
const { desktopConfig } = require("../scripts/print-claude-desktop-config.cjs");
const project = path.resolve(__dirname, "..");
const printer = path.join(project, "scripts", "print-claude-desktop-config.cjs");

function tmp(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "capsule desktop "));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  return directory;
}

function isolatedEnv(home) {
  const env = { HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  return env;
}

test("Desktop examples use only an executable and one absolute portable entry", () => {
  for (const [sample, platform, paths] of [
    ["macos", "darwin", path.posix],
    ["windows", "win32", path.win32],
  ]) {
    const filename = path.join(project, "examples", "claude-desktop", sample + ".json");
    const config = JSON.parse(fs.readFileSync(filename, "utf8"));
    assert.deepEqual(Object.keys(config), ["mcpServers"]);
    assert.deepEqual(Object.keys(config.mcpServers), ["capsule"]);
    const entry = config.mcpServers.capsule;
    assert.deepEqual(Object.keys(entry).sort(), ["args", "command"]);
    assert.equal(entry.args.length, 1);
    assert.ok(paths.isAbsolute(entry.command));
    assert.ok(paths.isAbsolute(entry.args[0]));
    assert.ok(entry.args[0].includes(" "));
    assert.equal(paths.basename(entry.args[0]), "portable-server.cjs");
    assert.deepEqual(desktopConfig(entry.command, entry.args[0], platform), config);
  }
});

test("Desktop path arguments do not depend on a shell, drive cwd or current directory", () => {
  for (const [node, entry, platform] of [
    ["node", "/apps/portable-server.cjs", "darwin"],
    ["/apps/node", "./mcp/portable-server.cjs", "darwin"],
    ["C:node.exe", "C:\\Tool\\portable-server.cjs", "win32"],
    ["C:\\Tool\\node.exe", "\\Tools\\portable-server.cjs", "win32"],
    ["/apps/node", "/apps/bad\0name/portable-server.cjs", "darwin"],
  ]) assert.throws(() => desktopConfig(node, entry, platform), TypeError);
  const node = "/path with spaces/node", entry = "/Tools (local)/mcp/portable-server.cjs";
  assert.deepEqual(desktopConfig(node, entry, "darwin").mcpServers.capsule, { command: node, args: [entry] });
});

test("an incomplete installation does not print a broken Desktop configuration", (t) => {
  const directory = tmp(t);
  const onlyPrinter = path.join(directory, "scripts", "print-claude-desktop-config.cjs");
  fs.mkdirSync(path.dirname(onlyPrinter));
  fs.copyFileSync(printer, onlyPrinter);
  const result = spawnSync(process.execPath, [onlyPrinter], {
    cwd: directory, env: isolatedEnv(directory), encoding: "utf8", timeout: 10000,
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /portable server was not found/);
});

test("Desktop helper emits JSON without touching unrelated client settings", (t) => {
  const home = tmp(t);
  const pref = path.join(home, "claude_desktop_config.json");
  const original = JSON.stringify({ preferences: { theme: "system" }, mcpServers: { keep: { command: "other" } } });
  fs.writeFileSync(pref, original);
  const options = { cwd: home, env: isolatedEnv(home), encoding: "utf8", timeout: 10000 };
  const good = spawnSync(process.execPath, [printer], options);
  assert.equal(good.status, 0, good.stderr);
  assert.equal(good.stderr, "");
  const config = JSON.parse(good.stdout);
  assert.deepEqual(config, desktopConfig());
  const merged = JSON.parse(original);
  merged.mcpServers.capsule = config.mcpServers.capsule;
  assert.equal(merged.mcpServers.keep.command, "other");
  assert.equal(merged.preferences.theme, "system");
  const bad = spawnSync(process.execPath, [printer, "--install"], options);
  assert.notEqual(bad.status, 0);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /Prints JSON only/);
  assert.deepEqual(fs.readdirSync(home), ["claude_desktop_config.json"]);
  assert.equal(fs.readFileSync(pref, "utf8"), original);
});

async function withServer(config, cwd, exercise) {
  const entry = config.mcpServers.capsule;
  const child = spawn(entry.command, entry.args, {
    cwd, env: isolatedEnv(cwd), shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
  });
  const closed = once(child, "close");
  const reader = readline.createInterface({ input: child.stdout });
  const lines = reader[Symbol.asyncIterator]();
  let count = 0, stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (data) => stderr += data);
  const send = (frame) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
  async function request(method, params = {}) {
    const id = ++count;
    send({ id, method, params });
    const next = await lines.next();
    assert.equal(next.done, false, "closed before response");
    const message = JSON.parse(next.value);
    assert.equal(message.id, id, "unsolicited frame or wrong request id");
    assert.equal(message.jsonrpc, "2.0");
    return message;
  }
  // EOF and the timeout both have a defined cleanup path; no background server survives a failure.
  const timer = setTimeout(() => child.kill(), 20000);
  try {
    const { result: init } = await request("initialize", {
      protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "desktop-config-test", version: "1" },
    });
    assert.equal(init.protocolVersion, "2025-11-25");
    assert.equal(init.serverInfo.name, "capsule");
    assert.equal(init.serverInfo.version, require("../package.json").version);
    assert.ok(init.capabilities.tools);
    assert.equal(init.capabilities.experimental?.["capsule.filePairV1"], undefined);
    send({ method: "notifications/initialized" });
    const call = async (action, payload) => (await request("tools/call", { name: "capsule", arguments: { action, payload } })).result;
    await exercise({ request, call });
    child.stdin.end();
    assert.equal((await lines.next()).done, true, "unexpected stdout on disconnect");
    assert.deepEqual(await closed, [0, null]);
    assert.equal(stderr, "");
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) child.kill();
    reader.close();
    await closed;
  }
}

function body(result) {
  assert.notEqual(result.isError, true);
  assert.equal(result.content[0].type, "text");
  return JSON.parse(result.content[0].text);
}

test("Desktop-style manual registration: local stdio, exact text, denied filesystem, isolated restart", async (t) => {
  const cwd = tmp(t);
  const entry = desktopConfig();
  // A folder containing spaces plus a child process launched from a different CWD.
  const folder = path.join(cwd, "Install With Spaces");
  fs.mkdirSync(folder);
  // Copy the runtime and package metadata as files, avoiding symlink/elevation requirements on Windows.
  fs.cpSync(path.join(project, "mcp"), path.join(folder, "mcp"), { recursive: true });
  fs.copyFileSync(path.join(project, "package.json"), path.join(folder, "package.json"));
  const config = desktopConfig(entry.mcpServers.capsule.command, path.join(folder, "mcp", "portable-server.cjs"));
  const fixture = path.join(cwd, "public example.txt");
  const text = "\uFEFFDesktop\r\n\u{1F30D} / Türkçe\nno final newline";
  fs.writeFileSync(fixture, text);
  const initial = fs.readdirSync(cwd).sort();
  let handle;
  await withServer(config, cwd, async ({ request, call }) => {
    const listed = await request("tools/list");
    const tool = listed.result.tools.find((item) => item.name === "capsule");
    assert.ok(tool);
    assert.equal(tool.inputSchema.type, "object");
    assert.equal(body(await call("doctor", {})).profile, "portable");
    // Only the test client opens this generated fixture. The portable server receives text, not a grant.
    const fromClient = fs.readFileSync(fixture, "utf8");
    const packed = body(await call("pack", { text: fromClient }));
    handle = packed.capsule_id;
    assert.equal(typeof handle, "string");
    assert.equal(packed.bytes, Buffer.byteLength(text));
    assert.equal(body(await call("expand", { capsule_id: handle })).text, text);
    const denied = await call("file", { path: fixture });
    assert.equal(denied.isError, true);
    assert.ok(!denied.content[0].text.includes("no final newline"));
    assert.equal((await request("not-an-mcp-method")).error.code, -32601);
  });
  await withServer(config, cwd, async ({ call }) => {
    const missing = await call("expand", { capsule_id: handle });
    assert.equal(missing.isError, true);
    assert.ok(!missing.content[0].text.includes("no final newline"));
    assert.equal(body(await call("doctor", {})).profile, "portable");
  });
  assert.deepEqual(fs.readdirSync(cwd).sort(), initial);
});
