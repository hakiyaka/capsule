"use strict";

// This is an offline stdio/configuration contract, not a Claude model session.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const example = path.join(root, "examples", "claude-code", "mcp.example.json");
const serverFile = path.join(root, "mcp", "portable-server.cjs");
const examplePath = "/absolute/path/to/capsule/mcp/portable-server.cjs";
const { mcpServers } = JSON.parse(fs.readFileSync(example, "utf8"));

test("Claude Code example is a minimal stdio entry, not a permission or hooks install", () => {
  assert.deepEqual(Object.keys(mcpServers), ["capsule"]);
  assert.deepEqual(mcpServers.capsule, {
    type: "stdio", command: "node", args: ["--no-warnings", examplePath],
  });
  assert.equal(fs.existsSync(serverFile), true);
});

test("Claude Code recipe starts the portable server from another working directory", async (context) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-claude-code-fixture-"));
  const project = path.join(tmp, "project with spaces");
  const home = path.join(tmp, "home");
  fs.mkdirSync(project);
  fs.mkdirSync(home);
  // The placeholder is replaced, not evaluated. process.execPath deliberately
  // resolves node even on machines where a GUI shell has a different PATH.
  const entry = mcpServers.capsule;
  const args = entry.args.map(arg => arg === examplePath ? serverFile : arg);
  const child = spawn(process.execPath, args, {
    cwd: project, shell: false,
    env: { ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }),
      HOME: home, USERPROFILE: home,
      CLAUDE_CONFIG_DIR: home, CODEX_HOME: home, CAPSULE_STATE: path.join(tmp, "state") },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const closed = new Promise(resolve => child.once("close", resolve));
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", part => { stderr += part; });
  const lines = readline.createInterface({ input: child.stdout });
  const frames = lines[Symbol.asyncIterator]();
  context.after(async () => {
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
    lines.close();
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  let id = 0;
  async function request(method, params) {
    const req = { jsonrpc: "2.0", id: ++id, method, params };
    child.stdin.write(JSON.stringify(req) + "\n");
    let timer;
    let frame;
    try {
      frame = await Promise.race([frames.next(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Timed out: " + method)), 10000);
      })]);
    } finally { clearTimeout(timer); }
    assert.equal(frame.done, false, "early exit: " + stderr);
    const msg = JSON.parse(frame.value);
    assert.equal(msg.jsonrpc, "2.0");
    assert.equal(msg.id, req.id);
    assert.equal(msg.error, undefined);
    return msg.result;
  }
  // The real Claude Code 2.1.358 CLI probes server/discover, then lists
  // tools with the negotiated revision on each request. No Claude binary
  // or provider call is needed to exercise the same wire shape in CI.
  const meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const discovered = await request("server/discover", { _meta: meta });
  assert.equal(discovered.resultType, "complete");
  assert.ok(discovered.supportedVersions.includes(meta["io.modelcontextprotocol/protocolVersion"]));
  assert.equal(discovered._meta["io.modelcontextprotocol/serverInfo"].name, "capsule");
  const list = await request("tools/list", { _meta: meta });
  assert.deepEqual(list.tools.map(t => t.name), ["capsule"]);
  async function call(action, payload) {
    return request("tools/call", { _meta: meta, name: "capsule", arguments: { action, payload } });
  }
  const doctor = await call("doctor", {});
  assert.notEqual(doctor.isError, true);
  assert.equal(JSON.parse(doctor.content[0].text).profile, "portable");
  const text = "Capsule 👋\r\n" + "e\u0301; quotation: \"quoted\" ".repeat(22);
  const packed = await call("pack", { text });
  assert.notEqual(packed.isError, true);
  const { capsule_id, bytes } = JSON.parse(packed.content[0].text);
  assert.equal(bytes, Buffer.byteLength(text));
  const expanded = await call("expand", { capsule_id });
  assert.notEqual(expanded.isError, true);
  assert.equal(JSON.parse(expanded.content[0].text).text, text);
  // Paths are not inline text. This request should not read the fixture.
  const denied = await call("pack", { path: example });
  assert.equal(denied.isError, true);
  assert.equal(denied.content[0].text.includes(example), false);
});
