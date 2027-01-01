"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-automatic-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "çalışma.js");
  const text = Array.from({ length: 55 }, (_, i) => "const x" + i + " = 'görsel';\r\n").join("");
  fs.writeFileSync(file, text);
  function invoke(client, env, ...calls) {
    const settings = { ...process.env, CAPSULE_STATE: root };
    for (const key of ["T3CODE_THREAD_ID","CLAUDE_CODE_SESSION_ID","ANTIGRAVITY_CONVERSATION_ID"]) delete settings[key];
    const messages = [{ method: "initialize", params: { capabilities: {}, clientInfo: { name: client, version: "1" } } },
      ...calls.map(([action, payload, _meta]) => ({
        method: "tools/call", params: { name: "capsule", arguments: { action, payload }, _meta },
      }))];
    const input = messages.map((msg, id) => JSON.stringify({ jsonrpc: "2.0", id: id + 1, ...msg })).join("\n") + "\n";
    const child = spawnSync(process.execPath, [require.resolve("../mcp/server.cjs")], {
      env: { ...settings, ...env }, encoding: "utf8", input, timeout: 20000, windowsHide: true,
    });
    assert.equal(child.status, 0, child.stderr);
    const results = child.stdout.trim().split("\n").map(s => JSON.parse(s)).sort((a,b) => a.id-b.id);
    assert.equal(results.length, messages.length);
    return results.slice(1).map(r => r.result);
  }
  return { invoke, root, file, text };
}
const view = (file, meta) => ["file", { path: file }, meta];
const op = (operation, meta, args) => ["continuity", { operation, ...args }, meta];
function json(result) {
  assert.equal(result.isError, false, result.content[0].text);
  return JSON.parse(result.content[0].text);
}

for (const [host, identity] of [
  ["t3", id => [{ T3CODE_THREAD_ID: id, T3CODE_MCP_SERVER: "1" }, { threadId: "provider-" + Math.random() }]],
  ["codex-mcp-client", id => [{}, { threadId: id, sessionId: "shared", callId: Math.random() }]],
  ["claude-code", id => [{ CLAUDE_CODE_SESSION_ID: id }, {}]],
  ["antigravity", id => [{ ANTIGRAVITY_CONVERSATION_ID: id }, {}]],
]) {
  test(host + " binds, restores and isolates tasks without start or a continuity ID", t => {
    const { invoke, file, text } = fixture(t);
    const send = (id, ...actions) => {
      const [env, meta] = identity(id);
      return invoke(host, env, ...actions.map(([a,p]) => [a,p,meta]));
    };
    const first = send("one", view(file))[0];
    assert.equal(first.content[0].text, text);
    assert.deepEqual(JSON.parse(first.content[1].text).refs, [1]);
    send("one", op("checkpoint", null, { decision: "retain focus" }));
    const before = json(send("one", op("resume"))[0]);
    assert.equal(before.entries, 2);
    assert.equal(before.decision, "retain focus");
    assert.equal(send("other", op("resume"))[0].isError, true);
    const next = json(send("one", view(file))[0]);
    assert.equal(next.same_as, 1);
    assert.equal(next.restored.decision, before.decision);
    assert.equal(next.restored.net_chars, before.totals.net_chars);
    fs.unlinkSync(file);
    assert.equal(json(send("one", op("recall", null, { ref: 1 }))[0]).text, text);
    assert.equal(json(send("one", op("forget", null, { confirm: true }))[0]).forgotten, true);
    assert.equal(send("one", op("resume"))[0].isError, true);
    const fresh = json(send("one", op("checkpoint", null, { next: "new" }))[0]);
    assert.notEqual(fresh.continuity_id, before.continuity_id);
  });
}

test("thread changes in a multiplexed connection never reuse the last task", t => {
  const { invoke, file } = fixture(t);
  const a = {threadId:"threadA"}, b = {threadId:"threadB"};
  invoke("codex-mcp-client", {}, view(file,a));
  const [x,y,z] = invoke("codex-mcp-client", {}, op("resume",a), op("resume",b), op("resume",a));
  assert.deepEqual(json(x), json(z));
  assert.equal(y.isError, true);
  const [unknown] = invoke("unknown", {}, op("resume"));
  assert.equal(unknown.isError, true);
});

test("raw file mode stays in one block and sensitive content does not enter automatic memory", t => {
  const { invoke, root, file, text } = fixture(t);
  const send = (...calls) => invoke("t3", { T3CODE_THREAD_ID: "sensitive" }, ...calls);
  const secret = path.join(root, ".env");
  fs.writeFileSync(secret, "not for task storage");
  send(view(secret));
  assert.equal(send(op("resume"))[0].isError, true);
  const [full] = send(["file", { path:file, mode:"full" }]);
  assert.deepEqual(full.content, [{type:"text",text}]);
  fs.writeFileSync(file, "password=example-never-save");
  const [masked] = send(view(file));
  assert.equal(JSON.parse(masked.content.at(-1).text).reason, "CONTINUITY_SENSITIVE");
  assert.equal(json(send(op("list"))[0]).count, 1);
});

test("no stable host identifier means no guessed task after reconnect", t => {
  const { invoke, file } = fixture(t);
  const env = { CODEX_THREAD_ID: "inherited-from-parent" };
  invoke("other-client",env,view(file));
  assert.equal(invoke("other-client",env,op("resume"))[0].isError,true);
});

test("automatic tasks retire the oldest reference without resetting counters or reusing its number", t => {
  const { invoke, root, file } = fixture(t);
  const send = (...calls) => invoke("t3", { T3CODE_THREAD_ID: "long-running" }, ...calls);
  send(view(file));
  const before = json(send(op("resume"))[0]);
  const taskDir = path.join(root, "continuity", require("../mcp/storage.cjs").sha256(before.continuity_id));
  const manifest = path.join(taskDir, "task.json");
  const task = JSON.parse(fs.readFileSync(manifest, "utf8"));
  task.entries = Array.from({ length: 512 }, (_, i) => ({ ...task.entries[0], ref: i + 1 }));
  task.next_ref = 513;
  fs.writeFileSync(manifest, JSON.stringify(task));
  const note = json(send(op("checkpoint", undefined, { next: "one more" }))[0]);
  assert.equal(note.ref, 513);
  const after = json(send(op("resume"))[0]);
  assert.equal(after.entries, 512);
  assert.deepEqual(after.totals, before.totals);
  assert.equal(send(op("recall", undefined, { ref: 1 }))[0].isError, true);
  assert.match(json(send(op("recall", undefined, { ref: 2 }))[0]).text, /const x0/);
});
