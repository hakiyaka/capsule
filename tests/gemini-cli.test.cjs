"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { spawn } = require("node:child_process");
const test = require("node:test");

const root = path.join(__dirname, "..");
const templatePath = path.join(root, "examples", "gemini-cli", "settings.json");
const template = () => JSON.parse(fs.readFileSync(templatePath, "utf8"));

function localServer(spec, cwd, home) {
  const env = { HOME: home, USERPROFILE: home };
  for (const k of ["PATH", "SystemRoot", "SYSTEMROOT", "TMP", "TEMP", "TMPDIR"]) {
    if (process.env[k]) env[k] = process.env[k];
  }
  const child = spawn(spec.command, spec.args, {
    cwd, env, shell: false, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
  });
  let stderr = "";
  const lines = [];
  let next = 1;
  const waiting = new Map();
  const fail = (error) => {
    for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(error); }
    waiting.clear();
  };
  child.stderr.setEncoding("utf8").on("data", (s) => { stderr += s; });
  const r = readline.createInterface({input: child.stdout, crlfDelay: Infinity});
  r.on("line", (line) => {
    lines.push(line);
    let obj;
    try { obj = JSON.parse(line); } catch { fail(new Error("Non-JSON on MCP stdout")); return; }
    const w = waiting.get(obj.id);
    if (w) { waiting.delete(obj.id); clearTimeout(w.timer); w.resolve(obj); }
  });
  child.on("error", fail);
  child.stdin.on("error", fail);
  const closed = new Promise((resolve) => child.on("close", (code) => {
    fail(new Error("MCP process closed: " + code + " " + stderr)); resolve(code);
  }));
  function rpc(method, params = {}) {
    const id = next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { waiting.delete(id); reject(new Error("Timed out: " + method)); }, 10000);
      waiting.set(id, {resolve, reject, timer});
      child.stdin.write(JSON.stringify({jsonrpc:"2.0", id, method, params}) + "\n");
    });
  }
  return {
    init: async () => {
      const hello = await rpc("initialize", {
        protocolVersion: "2025-06-18", clientInfo: {name:"capsule-test", version:"1"}, capabilities:{},
      });
      child.stdin.write(JSON.stringify({jsonrpc:"2.0", method:"notifications/initialized"}) + "\n");
      return hello;
    },
    rpc,
    call: (action, payload) => rpc("tools/call", {name:"capsule", arguments:{action, payload}}),
    lines,
    close: async () => {
      child.stdin.end();
      const timer = setTimeout(() => child.kill(), 4000);
      try { await closed; } finally { clearTimeout(timer); }
    },
  };
}

function content(reply) {
  assert.ok(reply.result && !reply.result.isError, JSON.stringify(reply));
  assert.equal(reply.result.content[0].type, "text");
  return JSON.parse(reply.result.content[0].text);
}

test("Gemini project template is data-only, opt-in, and leaves host permissions alone", () => {
  const settings = template();
  const {capsule} = settings.mcpServers;
  assert.deepEqual(Object.keys(settings), ["mcpServers"]);
  assert.deepEqual(Object.keys(settings.mcpServers), ["capsule"]);
  assert.deepEqual(Object.keys(capsule).sort(), ["args", "command", "includeTools", "trust"]);
  assert.equal(capsule.trust, false);
  assert.deepEqual(capsule.includeTools, ["capsule"]);
  assert.match(capsule.command, /^\/replace\//);
  assert.equal(capsule.args.length, 1);
  assert.match(capsule.args[0], /\/mcp\/portable-server\.cjs$/);
});

test("Gemini template launches portable stdio from a different cwd including spaces", async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-gemini-"));
  const home = path.join(temp, "isolated home");
  const repo = path.join(temp, "source with spaces");
  const cwd = path.join(temp, "separate project");
  const config = template().mcpServers.capsule;
  const sessions = [];
  try {
    for (const dir of [home, repo, cwd]) fs.mkdirSync(dir);
    fs.cpSync(path.join(root,"mcp"), path.join(repo,"mcp"), {recursive:true});
    fs.copyFileSync(path.join(root,"package.json"), path.join(repo,"package.json"));
    config.command = process.execPath;
    config.args[0] = path.join(repo,"mcp",path.posix.basename(config.args[0]));
    const server = localServer(config, cwd, home);
    sessions.push(server);
    const hello = await server.init();
    assert.ok(hello.result.capabilities.tools);
    assert.equal(hello.result.serverInfo.version, require("../package.json").version);
    const list = await server.rpc("tools/list");
    assert.deepEqual(list.result.tools.map((t)=>t.name), config.includeTools);
    assert.equal(content(await server.call("doctor", {})).profile, "portable");
    const text = "Türkçe ✨\r\nline\tB\n".repeat(8);
    const packet = content(await server.call("pack", {text}));
    assert.equal(packet.bytes, Buffer.byteLength(text));
    assert.equal(content(await server.call("expand", {capsule_id:packet.capsule_id})).text, text);
    assert.ok((await server.call("file", {path:"not-a-fixture"})).result.isError);
    assert.ok(server.lines.every((line) => JSON.parse(line).jsonrpc === "2.0"));
    await server.close(); sessions.pop();
    // Handles belong to this server's lifetime, not to the host/project name.
    const fresh = localServer(config, cwd, home); sessions.push(fresh);
    await fresh.init();
    assert.ok((await fresh.call("expand", {capsule_id:packet.capsule_id})).result.isError);
  } finally {
    for (const s of sessions) await s.close();
    fs.rmSync(temp, {recursive:true, force:true});
  }
});
