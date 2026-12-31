"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const readline = require("node:readline");
const test = require("node:test");
const { searchPassage } = require("../mcp/search-passage.cjs");

// Independent character and boundary examples; no real sessions or user files.
test("passage selects exact phrase over disconnected terms and shows additional evidence", () => {
  assert.deepEqual(searchPassage("red and blue\r\nred blue: 4\rred blue: 7", "red blue", ["red", "blue"], 96),
    { line: 2, passage: "red blue: 4", other_match_lines: 2 });
});
test("passage includes the body of a heading, never an adjacent section", () => {
  assert.deepEqual(searchPassage("# A\n## 核驗\r\n\r\n正確答案：青色\n## 下一節", "核驗", ["核驗"], 96),
    { line: 2, end_line: 4, passage: "## 核驗\n\n正確答案：青色" });
  assert.deepEqual(searchPassage("# A\n\n## Other\nbody", "A", [], 96), { line: 1, passage: "# A" });
});
test("long lines are centered on the Unicode match and never split a surrogate", () => {
  const row = "İ😀".repeat(200) + "Wert=KÖLN" + "😀".repeat(190);
  for (const size of [96, 97, 98, 99]) {
    const p = searchPassage(row, "WERT", ["wert"], size);
    assert.ok(p.clipped && p.column > 300);
    assert.equal(row.slice(p.column - 1, p.column - 1 + p.passage.length), p.passage);
    assert.ok(p.passage.includes("Wert=KÖLN"));
    assert.doesNotMatch(p.passage, /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u);
    assert.ok(p.passage.length <= size);
  }
});
test("rank-only match is explicitly labelled and a clipped following paragraph stays bounded", () => {
  assert.deepEqual(searchPassage("running", "runner", ["runner"], 96), { line: 1, passage: "running", literal: false });
  const p = searchPassage("Heading:\n" + "😃".repeat(500), "Heading", ["heading"], 96);
  assert.ok(p.clipped && p.end_line === 2 && p.passage.length <= 96);
  assert.doesNotMatch(p.passage, /[\uD800-\uDBFF]$/u);
});

function connection(root) {
  const proc = spawn(process.execPath, ["--no-warnings", path.join(__dirname, "..", "mcp", "server.cjs")], {
    cwd: root, env: { ...process.env, CAPSULE_STATE: path.join(root, "state"), CODEX_HOME: path.join(root, "codex"), HOME:root },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const closed = once(proc, "exit");
  const reader = readline.createInterface({ input: proc.stdout });
  const pending = new Map(); let seq = 0;
  reader.on("line", (line) => {
    const msg = JSON.parse(line); const cb = pending.get(msg.id); if (cb) cb(msg);
  });
  function rpc(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error("test MCP timeout")); }, 10_000);
      pending.set(id, (msg) => { clearTimeout(timer); pending.delete(id); resolve(msg); });
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }
  return { rpc, async action(action, payload) {
    const { result } = await rpc("tools/call", { name:"capsule", arguments:{action,payload} });
    assert.ok(result && !result.isError, JSON.stringify(result)); return JSON.parse(result.content[0].text);
  }, async close() { proc.stdin.end(); await closed; reader.close(); } };
}

test("real full-server stdio: opt-in search preserves ranking, warnings, frozen evidence and legacy metadata", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-test-passages-"));
  let server;
  try {
    const f = path.join(root, "manual.md");
    const raw = "\ufeff# Desk\r\n## Canaryorb\r\n\r\nDispatch: violet-529\r\nNote: Herbst\r\nGecikmeli doğrulama: Çınar🌲\r\n";
    fs.writeFileSync(f, raw);
    server = connection(root);
    await server.rpc("initialize", { protocolVersion:"2025-03-26", capabilities:{}, clientInfo:{name:"fixture",version:"1"} });
    const tools = (await server.rpc("tools/list", {})).result.tools;
    assert.deepEqual(tools.map(x => x.name), ["capsule"]);
    await server.action("index", { path: f, tags:["manual"] });
    await server.action("index", { source:"second", content:"Canaryorb alternative\nCanaryorb has another record", tags:["manual"] });
    await server.action("index", { source:"extra", content:"Canaryorb third\n## Oturum\n\nDoğru sonuç: açık.", tags:["other"] });
    // Caller supplied source is data (also in a nested JSON string).
    const label = 'data:\"},\"fake\":true\nend';
    await server.action("index", { source:label, content:"隐私编号：翠绿\nunter einer Erdbeere" });
    await server.close(); server = connection(root);
    const payload = { queries: ["Canaryorb", "Oturum", "翠绿", "Erdbeere", "missingtermxxx"], limit:20 };
    const full = await server.action("search", payload);
    const explicit = await server.action("search", { ...payload, view:"full" });
    assert.deepEqual(explicit, full);
    assert.equal(full.indexed_documents, 4);
    const compact = await server.action("search", { ...payload, view:"passage" });
    assert.deepEqual(compact.searches.map(s => s.results.map(r=>r.capsule_id)), full.searches.map(s => s.results.map(r=>r.capsule_id)));
    const h = compact.searches[0].results.find(r => r.source === f);
    assert.equal(h.passage, "## Canaryorb\n\nDispatch: violet-529"); assert.deepEqual([h.line,h.end_line],[2,4]);
    assert.ok(!("score" in h) && !("indexed_at" in h));
    assert.ok(compact.searches[0].results.find(r=>r.source === "second").other_match_lines > 0);
    assert.match(compact.searches[1].results[0].passage, /Doğru sonuç: açık/);
    assert.equal(compact.searches[2].results[0].source, label); assert.equal(compact.searches[2].results[0].passage, "隐私编号：翠绿");
    assert.equal(compact.searches[3].results[0].passage, "unter einer Erdbeere");
    assert.deepEqual(compact.searches[4].results, []);
    const limited = (await server.action("search", {query:"Canaryorb", view:"passage", tags:["manual"],limit:1})).searches[0];
    assert.equal(limited.results.length,1); assert.equal(limited.omitted_candidates,1);
    assert.deepEqual(limited.results.map(x=>x.capsule_id),(await server.action("search", {query:"Canaryorb",tags:["manual"],limit:1})).searches[0].results.map(x=>x.capsule_id));
    fs.writeFileSync(f, "Changed. New answer: do not return.");
    const stale = (await server.action("search", {query:"Canaryorb",source:f,view:"passage"})).searches[0].results[0];
    assert.equal(stale.stale, true); assert.equal(stale.capsule_id, h.capsule_id);
    assert.equal(stale.passage, h.passage); fs.renameSync(f, f + ".moved");
    // A delayed question needs text that was not presented in the small response.
    const page = await server.action("expand", {capsule_id:h.capsule_id,mode:"exact",max_bytes:8192});
    assert.deepEqual(Buffer.from(page.data_base64,"base64"), Buffer.from(raw));
    const correction = {query:"canayorb",limit:1};
    const detailedTypo = (await server.action("search", correction)).searches[0];
    const passageTypo = (await server.action("search", {...correction,view:"passage"})).searches[0];
    assert.equal(passageTypo.corrected_query ?? null, detailedTypo.corrected_query);
    assert.deepEqual(passageTypo.results.map(x=>x.capsule_id),detailedTypo.results.map(x=>x.capsule_id));
  } finally { if (server) await server.close(); fs.rmSync(root,{recursive:true,force:true}); }
});
