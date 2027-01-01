"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const continuity = require("../mcp/continuity.cjs");
const images = require("../mcp/image-session.cjs").createImageSession();

function setup(t) {
  const previous = process.env.CAPSULE_STATE;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-continuity-"));
  process.env.CAPSULE_STATE = root;
  t.after(() => {
    if (previous === undefined) delete process.env.CAPSULE_STATE;
    else process.env.CAPSULE_STATE = previous;
    fs.rmSync(root, { recursive: true, force: true });
    images.clear();
  });
  const control = p => JSON.parse(continuity.control(p, images)[0].text);
  const start = () => control({ operation: "start", goal: "Fix Turkish output" }).continuity_id;
  const id = start();
  const task = (operation, p = {}) => control({ operation, continuity_id: id, ...p });
  return { root, start, id, task };
}

test("checkpoint history stays separate by task, pagination preserves Unicode, forget invalidates the ID", t => {
  const { id, start, task } = setup(t);
  const request = "ışık 🎨\r\n";
  const first = task("checkpoint", { request, decision: "preserve" });
  assert.equal(task("checkpoint", { request, decision: "preserve" }).unchanged, true);
  task("checkpoint", { decision: "compare", change: "added test", next: "verify" });
  const saved = task("resume");
  assert.equal(saved.goal, "Fix Turkish output");
  assert.equal(saved.decision, "compare");
  assert.equal(saved.request, request);
  assert.equal(task("list").count, 2);
  let text = "", offset = 0;
  do {
    const page = task("recall", { ref: first.ref, offset, limit: 2 });
    assert.equal(Buffer.from(page.text).toString(), page.text);
    text += page.text;
    offset = page.next_offset;
  } while (offset !== null);
  assert.deepEqual(JSON.parse(text), { request, decision: "preserve" });
  assert.throws(() => task("recall", { ref: 1, continuity_id: start() }), { code: "CONTINUITY_REF" });
  assert.throws(() => task("resume", { continuity_id: "../" + id }), { code: "CONTINUITY_ARGUMENTS" });
  assert.throws(() => task("forget"), { code: "CONTINUITY_ARGUMENTS" });
  task("forget", { confirm: true });
  assert.throws(() => task("resume"), { code: "CONTINUITY_NOT_FOUND" });
});

test("a missing, busy or corrupt archive cannot hide a successful operation", t => {
  const { id, task } = setup(t);
  const dir = continuity.directory(id);
  const scope = continuity.prepare({ action: "file", payload: { continuity_id: id, path: "x" } });
  const source = "original".repeat(400);
  const save = () => continuity.capture(scope, [{ type: "text", text: source }], { baselineText: source }, images);
  const result = save();
  assert.deepEqual(JSON.parse(result[1].text).refs, [1]);
  assert.equal(JSON.parse(save()[0].text).same_as, 1);
  fs.writeFileSync(path.join(dir, "writing"), "busy");
  const busy = save();
  assert.equal(busy[0].text, source);
  assert.equal(JSON.parse(busy[1].text).continuity_saved, false);
  fs.unlinkSync(path.join(dir, "writing"));
  const blob = fs.readdirSync(dir).find(n => /^[0-9a-f]{64}$/.test(n));
  fs.writeFileSync(path.join(dir, blob), "bad");
  assert.equal(JSON.parse(save()[1].text).reason, "CONTINUITY_CORRUPT");
  assert.throws(() => task("recall", { ref: 1 }), { code: "CONTINUITY_CORRUPT" });
  task("forget", { confirm: true });
  assert.equal(save()[0].text, source);
  assert.throws(() => continuity.prepare({ action: "run", payload: { continuity_id: id } }), { code: "CONTINUITY_NOT_FOUND" });
});

test("partial batch failure leaves no orphan data or inaccurate counters", t => {
  const { id, task } = setup(t);
  const scope = continuity.prepare({ action: "batch", payload: { continuity_id: id } });
  const output = [{ type: "text", text: "original result" }];
  const response = { results: [{ label: "first" }, { capsule_id: "missing" }] };
  const content = continuity.capture(scope, output, { response }, images);
  assert.equal(content[0].text, "original result");
  assert.equal(JSON.parse(content[1].text).continuity_saved, false);
  assert.deepEqual(fs.readdirSync(continuity.directory(id)), ["task.json"]);
  assert.equal(task("resume").totals.source_chars, 0);
});

test("real MCP processes retain file revisions, command archives and totals across cold restarts", t => {
  const { root, id, task } = setup(t);
  const file = path.join(root, "deneme.js");
  const source = "const test = 'görsel';\r\n".repeat(1600);
  const call = (action, payload) => ({ name: "capsule", arguments: { action, payload: { continuity_id: id, ...payload } } });
  function run(...calls) {
    const input = [{ method: "initialize", params: { capabilities: {} } },
      ...calls.map(params => ({ method: "tools/call", params }))].map((v, n) =>
      JSON.stringify({ jsonrpc: "2.0", id: n + 1, ...v })).join("\n") + "\n";
    const result = spawnSync(process.execPath, [require.resolve("../mcp/server.cjs")], {
      encoding: "utf8", input, timeout: 30000, windowsHide: true,
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim().split("\n").slice(1).map(line => {
      const { result } = JSON.parse(line);
      assert.equal(result.isError, false, result.content[0].text);
      return result.content;
    });
  }
  fs.writeFileSync(file, source);
  const view = call("file", { path: file, max_chars: 700 });
  const first = run(view, call("run", { command: "node --version" }));
  assert.equal(first.length, 2);
  assert.deepEqual(JSON.parse(first[0][1].text).refs, [1]);
  const before = task("resume");
  assert.ok(before.totals.net_chars > 0);
  fs.writeFileSync(file, "now changed");
  const after = run(call("continuity", { operation: "resume" }), view);
  assert.deepEqual(JSON.parse(after[0][0].text), before);
  assert.equal(after[1][0].text, "now changed");
  fs.unlinkSync(file);
  for (const name of ["capsules", "metadata"]) fs.rmSync(path.join(root, name), { recursive: true, force: true });
  assert.equal(task("recall", { ref: 1 }).text, source.slice(0, 2048));
  assert.match(task("recall", { ref: 2 }).text, /# stdout/);
  assert.equal(task("recall", { ref: 3 }).text, "now changed");
});

test("image crop pins the original, then restores it after deletion without silently reusing a stale base", t => {
  const { id, root } = setup(t);
  const file = path.join(root, "sample.png");
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  fs.writeFileSync(file, bytes);
  const scope = continuity.prepare({ action: "image", payload: { continuity_id: id, path: file,
    region: { x: 0, y: 0, width: 1, height: 1 } } });
  const output = continuity.capture(scope, images.handle(scope.args.payload), null, images);
  const meta = JSON.parse(output[0].text);
  assert.equal(meta.mode, "crop");
  assert.equal(meta.ref, 1);
  const full = images.handle({ path: file });
  const base_id = JSON.parse(full[0].text).image_id;
  assert.equal(JSON.parse(images.handle({ path: file, base_id })[0].text).mode, "same");
  continuity.control({ operation: "resume", continuity_id: id }, images);
  assert.equal(JSON.parse(images.handle({ path: file, base_id })[0].text).mode, "full");
  images.clear();
  fs.unlinkSync(file);
  const restored = continuity.control({ operation: "recall", ref: 1, continuity_id: id }, images);
  assert.deepEqual(Buffer.from(restored[1].data, "base64"), bytes);
  assert.notEqual(JSON.parse(restored[0].text).image_id, meta.image_id);
});

test("hook carries only a task handle across compaction, scoped to explicit session and project", t => {
  const { id, root } = setup(t);
  const session = randomBytes(8).toString("hex");
  const hook = (event, extra) => {
    const result = spawnSync(process.execPath, [require.resolve("../scripts/hook.cjs"), event], {
      encoding: "utf8", input: JSON.stringify({ session_id: session, cwd: root, ...extra }),
      env: { ...process.env, CAPSULE_COGNITION: "0", CAPSULE_REASONING_GOVERNOR: "0" },
      timeout: 15000, windowsHide: true,
    });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).hookSpecificOutput?.additionalContext || "";
  };
  hook("posttooluse", { tool_name: "mcp__capsule__capsule", tool_input: { action: "continuity",
    payload: { operation: "start" } }, tool_response: { content: [{ text: JSON.stringify({ continuity_id: id }) }] } });
  assert.ok(hook("precompact", {}).includes(id));
  const summary = hook("sessionstart", { source: "compact" });
  assert.ok(summary.includes(id) && !summary.includes("Fix Turkish output"));
  assert.ok(!hook("sessionstart", { source: "compact", cwd: os.tmpdir() }).includes(id));
  assert.ok(!hook("sessionstart", { source: "compact", session_id: "different" }).includes(id));
});
