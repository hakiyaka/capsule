"use strict";

// Exercise the existing public MCP contract with a real local server and fresh test state.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const packageMetadata = require(path.join(root, "package.json"));
const serverPath = path.join(root, "mcp", "server.cjs");
// Exact public main 06fb5e308b1d09e5056426072a0579d17dbcd173 default surface.
// Feature opt-ins may expose different schemas; default/nonmatching must not.
const catalogPin = "a0575197db62dd3487c34d2fb28f57ef1e2562b8ec1c3b8c76ff6fad60814d29";
const instructionsPin = "e2b926bdd0301b718d047ada2c7fea55191239d6634f71fe9b63873fedab058f";
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

function localEnv(home, state) {
  // Preserve OS executable resolution only; fresh local state, no user Codex
  // history, provider keys, or experimental environment flags inherited.
  const env = {};
  for (const k of ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "COMSPEC", "PATHEXT", "TMP", "TEMP", "TMPDIR", "LANG", "LC_ALL"]) {
    if (process.env[k] !== undefined) env[k] = process.env[k];
  }
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    CODEX_HOME: path.join(home, "isolated-codex"),
    XDG_CACHE_HOME: path.join(home, "cache"),
    XDG_CONFIG_HOME: path.join(home, "config"),
    CAPSULE_STATE: state
  });
  return env;
}

async function withServer(capabilities, operate) {
  const outer = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-release-compat-"));
  const workspace = path.join(outer, "workspace");
  const home = path.join(outer, "home");
  const state = path.join(outer, "state");
  for (const q of [workspace, home, state]) fs.mkdirSync(q);
  const child = spawn(process.execPath, ["--no-warnings", serverPath], {
    cwd: workspace,
    env: localEnv(home, state),
    stdio: ["pipe", "pipe", "pipe"]
  });
  const closed = once(child, "close");
  const pending = new Map();
  let stderr = "", invalid = null, id = 0;
  child.stderr.setEncoding("utf8").on("data", (s) => { stderr += s; });
  const reader = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  reader.on("line", (line) => {
    try {
      const m = JSON.parse(line);
      assert.equal(m.jsonrpc, "2.0");
      const rec = pending.get(m.id);
      if (!rec) throw new Error("Unexpected JSON-RPC stdout message");
      pending.delete(m.id);
      clearTimeout(rec.timer);
      rec.resolve(m);
    } catch (e) {
      invalid = e;
      for (const rec of pending.values()) {
        clearTimeout(rec.timer);
        rec.reject(e);
      }
      pending.clear();
    }
  });
  function request(method, params = {}) {
    const n = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(n);
        reject(new Error(`MCP timeout: ${method}`));
      }, 7000);
      pending.set(n, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n");
    });
  }
  try {
    const init = (await request("initialize", {
      protocolVersion: "2025-03-26", capabilities, clientInfo: {name:"release-compat",version:"1"}
    })).result;
    assert.equal(init.protocolVersion, "2025-03-26");
    assert.equal(init.serverInfo.name, "capsule");
    assert.equal(init.serverInfo.version, packageMetadata.version);
    assert.deepEqual(init.capabilities, { tools: { listChanged: false } });
    assert.equal(sha(init.instructions), instructionsPin, "default initialization instructions changed");
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    const listed = (await request("tools/list")).result;
    assert.equal(sha(JSON.stringify(listed.tools)), catalogPin, "default tools/list changed");
    assert.equal(listed.tools.length, 1);
    assert.equal(listed.tools[0].name, "capsule");
    const schema = listed.tools[0].inputSchema;
    assert.deepEqual(schema.required, ["action"]);
    assert.equal(schema.properties.action.type, "string");
    assert.equal(schema.properties.payload.type, "object");
    assert.deepEqual((await request("ping")).result, {});
    await operate(request, workspace);
    if (invalid) throw invalid;
  } finally {
    child.stdin.end();
    const reaper = setTimeout(() => child.kill(), 3000);
    const [code, signal] = await closed;
    clearTimeout(reaper);
    reader.close();
    fs.rmSync(outer, {recursive:true,force:true});
    assert.equal(code, 0, `MCP exited ${code}/${signal}: ${stderr}`);
    assert.equal(stderr, "", "unexpected stderr");
  }
}

test("legacy empty capabilities: full file bytes remain literal, exact and in one block", async () => {
  await withServer({}, async (request, workspace) => {
    const fixtures = [
      ["empty.txt", ""],
      ["physical.txt", "Çiçek\r\n茶\t  \r\nlast"],
      ["marker.txt", "literal marker\nrestore_tools\n"],
      ["repeat.txt", Array.from({length:200}, (_,i) => `${i} same benign row\r\n`).join("")],
    ];
    for (const [name, expected] of fixtures) {
      fs.writeFileSync(path.join(workspace,name), expected, "utf8");
      const m = await request("tools/call", {name:"capsule",arguments:{action:"file",payload:{path:name,mode:"full"}}});
      assert.equal(m.result.isError, false, name);
      assert.deepEqual(m.result.content.map(x=>x.type), ["text"], "legacy exact request must not introduce a codec block");
      assert.deepEqual(Buffer.from(m.result.content[0].text,"utf8"), Buffer.from(expected,"utf8"), name);
    }
    const again = (await request("tools/list")).result.tools;
    assert.equal(sha(JSON.stringify(again)), catalogPin);
  });
});

test("unknown or explicit-false experimental capability does not activate a new interface", async () => {
  await withServer({ experimental: {
    "capsule.unknownExample": true,
    "capsule.filePairV1": false
  }}, async (request, workspace) => {
    fs.writeFileSync(path.join(workspace,"ordinary.txt"), "unchanged\n", "utf8");
    const m=await request("tools/call", {name:"capsule",arguments:{action:"file",payload:{path:"ordinary.txt",mode:"full"}}});
    assert.equal(m.result.isError,false);
    assert.equal(m.result.content[0].text,"unchanged\n");
    const bad=await request("tools/call",{name:"not-a-tool",arguments:{}});
    assert.equal(bad.result.isError,true);
    const no=await request("capsule/unsupported");
    assert.equal(no.error.code,-32601);
    const secretLookingPath = path.join(workspace,"local-only-placeholder","not-present.txt");
    const err=await request("tools/call",{name:"capsule",arguments:{action:"file",payload:{path:secretLookingPath}}});
    assert.equal(err.result.isError,true);
    assert.ok(!err.result.content[0].text.includes(workspace));
    assert.ok(!err.result.content[0].text.includes("local-only-placeholder"));
    assert.deepEqual((await request("ping")).result,{});
  });
});
