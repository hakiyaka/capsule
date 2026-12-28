"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const test = require("node:test");
const { CAPABILITY, FORMAT, MAX_BYTES, createFilePairSession, decodeFilePair } = require("../mcp/file-pair.cjs");

const OWNER_ROOT = "CAPSULE_FILE_PAIR_ROOT";
const OWNER_FILES = "CAPSULE_FILE_PAIR_FILES";
const platformSupported = fs.constants.O_NOFOLLOW > 0 && fs.constants.O_NONBLOCK > 0;
const hash = (text) => createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
const opts = { capabilities: { experimental: { [CAPABILITY]: true } } };
const request = (leaf) => ({ action: "file", payload: { path: leaf, read_count: 2 } });
const unavailable = /Exact file pair unavailable or not authorized/;

function workspace(context, names = ["sample.txt"]) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-pair-test-"));
  const root = fs.realpathSync(temp);
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, env: { [OWNER_ROOT]: root, [OWNER_FILES]: JSON.stringify(names) } };
}

test("file pair requires exact owner grant and explicit client negotiation", async (t) => {
  const { root, env } = workspace(t);
  fs.writeFileSync(path.join(root, "sample.txt"), "plain\n");
  const off = createFilePairSession({});
  assert.equal(off.initialize(opts), false);
  await assert.rejects(off.handle(request("sample.txt")), unavailable);
  const noClient = createFilePairSession(env);
  assert.equal(noClient.initialize({ capabilities: {} }), false);
  await assert.rejects(noClient.handle(request("sample.txt")), unavailable);
  assert.equal(await noClient.handle({ action: "file", payload: { path: "sample.txt", mode: "full" } }), null);
  assert.equal(noClient.matches({ action: "run", payload: { read_count: 2 } }), false);
  const untrustedGrammar = createFilePairSession({ ...env, [OWNER_FILES]: '["sample.txt","../outside.txt"]' });
  assert.equal(untrustedGrammar.initialize(opts), false);
  if (!platformSupported) {
    assert.equal(createFilePairSession(env).initialize(opts), false);
    return;
  }
  const session = createFilePairSession(env);
  assert.equal(session.initialize(opts), true);
  for (const args of [
    { action: "file", payload: { path: "sample.txt", read_count: 1 } },
    { action: "file", payload: { path: "sample.txt", read_count: "2" } },
    { action: "file", payload: { path: "sample.txt", read_count: 2, mode: "full" } },
    { action: "file", payload: JSON.stringify({ path: "sample.txt", read_count: 2 }) },
    { action: "file", payload: { path: "sample.txt" }, read_count: 2 },
    request("not-granted.txt"),
    request("../sample.txt"),
    request("sample.txt\n"),
  ]) await assert.rejects(session.handle(args), unavailable);
  // A reinitialization without the capability cannot retain an earlier grant.
  assert.equal(session.initialize({ capabilities: {} }), false);
  await assert.rejects(session.handle(request("sample.txt")), unavailable);
});

test("two complete identical observations share one exact literal including empty and line endings", { skip: !platformSupported }, async (t) => {
  const { root, env } = workspace(t, ["sample.txt", "empty.txt", "eol.txt"]);
  const examples = [
    ["sample.txt", "Header Ω\r\n\r\nlast ⛰️"],
    ["empty.txt", ""],
    ["eol.txt", "\uFEFFleading BOM\r\ntrailing LF\n"],
  ];
  const session = createFilePairSession(env);
  assert.equal(session.initialize(opts), true);
  for (const [leaf, text] of examples) {
    fs.writeFileSync(path.join(root, leaf), text, "utf8");
    const operation = await session.handle(request(leaf));
    const frame = operation.response;
    assert.equal(operation.route, "file-pair");
    assert.equal(operation.capturedChars, 2 * text.length);
    assert.equal(frame.format, FORMAT);
    assert.equal(frame.identical, true);
    assert.deepEqual(frame.texts, [text]);
    const receipt = { bytes: Buffer.byteLength(text, "utf8"), sha256: hash(text), text_index: 0 };
    assert.deepEqual(frame.observations, [receipt, receipt]);
    assert.deepEqual(decodeFilePair(frame), [text, text]);
    assert.deepEqual(decodeFilePair(JSON.stringify(frame)), [text, text]);
  }
});

test("actual second observation reopens the leaf and preserves a different version", { skip: !platformSupported }, async (t) => {
  const { root, env } = workspace(t);
  const target = path.join(root, "sample.txt");
  const first = "first version\r\n";
  const second = "new second Ω";
  fs.writeFileSync(target, first);
  fs.writeFileSync(path.join(root, "replacement.txt"), second);
  const session = createFilePairSession(env);
  assert.equal(session.initialize(opts), true);
  // The module's first descriptor is read synchronously, then the real
  // event-loop boundary lets this independent file update occur before reopen.
  const changed = new Promise((resolve) => setImmediate(() => {
    fs.renameSync(path.join(root, "replacement.txt"), target);
    resolve();
  }));
  const result = await session.handle(request("sample.txt"));
  await changed;
  assert.equal(result.response.identical, false);
  assert.deepEqual(result.response.texts, [first, second]);
  assert.deepEqual(result.response.observations, [
    { bytes: Buffer.byteLength(first), sha256: hash(first), text_index: 0 },
    { bytes: Buffer.byteLength(second), sha256: hash(second), text_index: 1 },
  ]);
  assert.deepEqual(decodeFilePair(result.response), [first, second]);
});

test("invalid UTF-8, binary, cap, missing and non-regular files reject whole pair", { skip: !platformSupported }, async (t) => {
  const { root, env } = workspace(t, ["bad.txt", "binary.txt", "oversized.txt", "missing.txt", "dir.txt", "allowed.txt"]);
  fs.writeFileSync(path.join(root, "bad.txt"), Buffer.from([0xc3, 0x28]));
  fs.writeFileSync(path.join(root, "binary.txt"), Buffer.concat([Buffer.alloc(9000, 65), Buffer.from([0])]));
  fs.writeFileSync(path.join(root, "oversized.txt"), Buffer.alloc(MAX_BYTES + 1, 65));
  fs.mkdirSync(path.join(root, "dir.txt"));
  fs.writeFileSync(path.join(root, "allowed.txt"), "ordinary");
  fs.writeFileSync(path.join(root, "unlisted.txt"), "not an authorized leaf");
  const session = createFilePairSession(env);
  assert.equal(session.initialize(opts), true);
  for (const leaf of ["bad.txt", "binary.txt", "oversized.txt", "missing.txt", "dir.txt", "unlisted.txt"]) {
    await assert.rejects(session.handle(request(leaf)), unavailable);
  }
  assert.deepEqual(decodeFilePair((await session.handle(request("allowed.txt"))).response), ["ordinary", "ordinary"]);
});

test("symlink and hardlink leaf refused; second-read disappearance gives no partial success", { skip: !platformSupported }, async (t) => {
  const { root, env } = workspace(t, ["linked.txt", "hard.txt", "sample.txt"]);
  const target = path.join(root, "ordinary.txt");
  fs.writeFileSync(target, "owner controlled neutral data");
  fs.symlinkSync(target, path.join(root, "linked.txt"));
  fs.linkSync(target, path.join(root, "hard.txt"));
  fs.writeFileSync(path.join(root, "sample.txt"), "first valid observation");
  const session = createFilePairSession(env);
  assert.equal(session.initialize(opts), true);
  await assert.rejects(session.handle(request("linked.txt")), unavailable);
  await assert.rejects(session.handle(request("hard.txt")), unavailable);
  const disappears = new Promise((resolve) => setImmediate(() => {
    fs.unlinkSync(path.join(root, "sample.txt"));
    resolve();
  }));
  await assert.rejects(session.handle(request("sample.txt")), unavailable);
  await disappears;
  assert.equal(createFilePairSession({ ...env, [OWNER_ROOT]: path.join(root, "linked.txt") }).initialize(opts), false);
});

test("decoder independently checks both literal receipts and reference semantics", () => {
  const one = "A\r\n";
  const two = "B";
  const frame = {
    format: FORMAT, identical: false, texts: [one, two],
    observations: [{ bytes: 3, sha256: hash(one), text_index: 0 }, { bytes: 1, sha256: hash(two), text_index: 1 }],
  };
  assert.deepEqual(decodeFilePair(frame), [one, two]);
  const clone = () => structuredClone(frame);
  for (const mutate of [
    (f) => { f.observations[1].sha256 = "0".repeat(64); },
    (f) => { f.observations[1].bytes = 2; },
    (f) => { f.observations[1].text_index = 0; },
    (f) => { f.texts[1] += "\n"; },
    (f) => { f.texts[1] = "\uD800"; },
    (f) => { f.identical = true; },
    (f) => { delete f.observations[1]; },
    (f) => { delete f.texts[1]; },
  ]) {
    const bad = clone();
    mutate(bad);
    assert.throws(() => decodeFilePair(bad), unavailable);
  }
});

function mcp(context, ownerEnv) {
  const { root } = workspace(context);
  const env = { ...process.env, CAPSULE_STATE: path.join(root, "state"), CODEX_HOME: path.join(root, "codex") };
  delete env[OWNER_FILES];
  delete env[OWNER_ROOT];
  Object.assign(env, ownerEnv);
  const child = spawn(process.execPath, [path.join(__dirname, "..", "mcp", "server.cjs")], {
    cwd: path.join(__dirname, ".."), env, stdio: ["pipe", "pipe", "pipe"],
  });
  const pending = new Map();
  let nextId = 1;
  let errors = "";
  const lines = readline.createInterface({ input: child.stdout });
  const exited = once(child, "exit");
  child.stderr.on("data", (data) => { errors += data.toString("utf8"); });
  lines.on("line", (line) => {
    const msg = JSON.parse(line);
    const waiter = pending.get(msg.id);
    if (waiter) {
      clearTimeout(waiter.timer);
      pending.delete(msg.id);
      waiter.resolve(msg);
    }
  });
  context.after(async () => {
    child.stdin.end();
    let timer;
    try {
      const [code] = await Promise.race([exited, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("owned MCP child did not exit")), 5000);
      })]);
      assert.equal(code, 0, errors);
    } finally {
      clearTimeout(timer);
      if (child.exitCode == null) child.kill();
      lines.close();
    }
  });
  const rpc = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`MCP ${method} timeout: ${errors}`));
    }, 5000);
    pending.set(id, { timer, resolve });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  return { rpc, call: async (args) => (await rpc("tools/call", { name: "capsule", arguments: args })).result };
}

test("actual MCP stdio, negotiated pair and legacy tool schema", { skip: !platformSupported }, async (t) => {
  const { root, env } = workspace(t, ["sample.txt", "empty.txt"]);
  const text = "actual full CRLF\r\nΩ last";
  fs.writeFileSync(path.join(root, "sample.txt"), text);
  fs.writeFileSync(path.join(root, "empty.txt"), "");
  const { rpc, call } = mcp(t, env);
  const init = await rpc("initialize", { protocolVersion: "2025-03-26", ...opts });
  assert.equal(init.result.capabilities.experimental[CAPABILITY], true);
  const tools = await rpc("tools/list");
  assert.deepEqual(tools.result.tools, JSON.parse(JSON.stringify(require("../mcp/schema.cjs"))));
  for (const [name, literal] of [["sample.txt", text], ["empty.txt", ""]]) {
    const answer = await call(request(name));
    assert.equal(answer.isError, false);
    assert.equal(answer.content.length, 1);
    assert.deepEqual(decodeFilePair(answer.content[0].text), [literal, literal]);
  }
  const denied = await call(request("denied.txt"));
  assert.equal(denied.isError, true);
  const legacy = await call({ action: "file", payload: { path: path.join(root, "sample.txt"), mode: "full" } });
  assert.equal(legacy.isError, false);
  assert.equal(legacy.content[0].text, text);
});

test("actual MCP stdio, no client opt-in keeps legacy file/run and rejects pair", async (t) => {
  const { root, env } = workspace(t);
  const sample = path.join(root, "sample.txt");
  fs.writeFileSync(sample, "legacy file\n");
  const { rpc, call } = mcp(t, env);
  const init = await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {} });
  assert.equal(init.result.capabilities.experimental, undefined);
  const explicit = await call(request("sample.txt"));
  assert.equal(explicit.isError, true);
  const file = await call({ action: "file", payload: { path: sample, mode: "full" } });
  assert.equal(file.isError, false);
  assert.equal(file.content[0].text, "legacy file\n");
  const run = await call({ action: "run", payload: { command: process.execPath, args: ["-e", "process.stdout.write('legacy-run')"] } });
  assert.equal(run.isError, false);
  assert.match(run.content[0].text, /legacy-run/);
});
