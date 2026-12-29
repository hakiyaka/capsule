"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { createSourceSnapshots, LIMITS } = require("../mcp/source-snapshots.cjs");

function fixture(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "capsule source ")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
function file(root, name, content) { const out = path.join(root, name); fs.writeFileSync(out, content); return out; }

test("owner-selected input is an exact, bounded and immutable snapshot, not a live file handle", t => {
  const root = fixture(t);
  const original = "\uFEFF🗂️ İğüş öç\r\nsecond\r\n";
  const f = file(root, "sample text.txt", original);
  const s = createSourceSnapshots(["--source", "log", f]);
  const list = s.run({ operation: "list" }).sources;
  assert.deepEqual(list, [{ label: "log", bytes: Buffer.byteLength(original),
    code_points: Array.from(original).length, sha256: crypto.createHash("sha256").update(original).digest("hex") }]);
  fs.writeFileSync(f, "changed after startup");
  let text = "", offset = 0;
  do {
    const item = s.run({ operation: "read", label: "log", offset, limit: 1 });
    text += item.text; offset = item.next_offset;
  } while (offset !== null);
  assert.equal(text, original);
  assert.ok(!JSON.stringify(list).includes(root));
  assert.equal(s.run({ operation: "find", label: "log", query: "second" }).match_offset,
    Array.from(original.split("second")[0]).length);
  assert.equal(s.run({ operation: "find", label: "log", query: "Second" }).match_offset, null);
  assert.equal(s.run({ operation: "find", label: "log", query: "second", offset: Array.from(original).length }).match_offset, null);
});

test("startup grants reject invalid paths and independent file/overall limits", t => {
  const root = fixture(t);
  const empty = file(root, "empty", "");
  const make = (...args) => createSourceSnapshots(args);
  assert.equal(make("--source", "empty", empty).run({ operation: "read", label: "empty" }).next_offset, null);
  assert.throws(() => make());
  assert.throws(() => make("--source", "a", empty, "--source", "a", empty));
  assert.throws(() => make("--source", "invalid / label", empty));
  assert.throws(() => make("--source", "rel", "relative.txt"));
  assert.throws(() => make("--source", "dot", root + path.sep + ".." + path.sep + path.basename(root) + path.sep + "empty"));
  assert.throws(() => make("--source", "dir", root));
  assert.throws(() => make("--source", "bad", file(root, "utf", Buffer.from([255]))));
  assert.throws(() => make("--source", "nul", file(root, "zero", "a\0b")));
  assert.throws(() => make("--source", "large", file(root, "too-big", Buffer.alloc(LIMITS.fileBytes + 1, 65))));
  const max = file(root, "max", Buffer.alloc(LIMITS.fileBytes, 65));
  const grants = Array.from({length:4}, (_, i) => ["--source", "m"+i, max]).flat();
  assert.equal(make(...grants).size,4);
  assert.throws(() => make(...grants,"--source","extra",file(root,"one","a")));
  assert.throws(() => make(...Array.from({length:9}, (_, i) => ["--source","e"+i,empty]).flat()));
});

test("startup grants refuse file links and redirected directory components", t => {
  const root = fixture(t); const realDir = path.join(root,"physical"); fs.mkdirSync(realDir);
  const f=file(realDir,"value","one"); const link=path.join(root,"link"), alias=path.join(root,"alias");
  try { fs.symlinkSync(f,link,"file"); fs.symlinkSync(realDir,alias,process.platform === "win32" ? "junction":"dir"); }
  catch(e) { if (["EPERM","EACCES","ENOSYS"].includes(e.code)) { t.skip("link creation unavailable on this host"); return; } throw e; }
  assert.throws(()=>createSourceSnapshots(["--source","test",link]));
  assert.throws(()=>createSourceSnapshots(["--source","test",path.join(alias,"value")]));
});

test("model calls can use labels and fixed ranges only; queries return bounded UTF-8 context", t=>{
  const root=fixture(t);
  const source="A".repeat(16000)+" 🧪 雪. [] "+"B".repeat(16000);
  const map=createSourceSnapshots(["--source","fixture",file(root,"fixture",source)]);
  const find = map.run({operation:"find",label:"fixture",query:"[]"});
  assert.ok(find.match_offset>16000); assert.ok(find.text.includes("[]")); assert.ok(Array.from(find.text).length<=130);
  assert.throws(()=>map.run({operation:"list",path:root}));
  assert.throws(()=>map.run({operation:"read",label:"fixture",path:root}));
  assert.throws(()=>map.run({operation:"read",label:"unknown"}));
  for (const bad of [-1,0,0.5,LIMITS.page+1]) assert.throws(()=>map.run({operation:"read",label:"fixture",limit:bad}));
  assert.throws(()=>map.run({operation:"read",label:"fixture",offset:source.length+2}));
  assert.throws(()=>map.run({operation:"find",label:"fixture",query:"x".repeat(LIMITS.query+1)}));
});

test("separate launcher exposes snapshots over real stdio only when the owner binds them", t => {
  const { spawnSync } = require("node:child_process");
  const root = fixture(t);
  const input = file(root, "device status.txt", "ok\n".repeat(6000) + "PORT: ready ✓\r\n");
  const session = [{ jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"test",version:"1"}} },
    {jsonrpc:"2.0",method:"notifications/initialized"}, {jsonrpc:"2.0",id:2,method:"tools/list",params:{}}];
  function call(id, action, payload) {
    return {jsonrpc:"2.0",id,method:"tools/call",params:{name:"capsule",arguments:{action,payload}}};
  }
  const messages = [...session, call(3,"doctor",{}), call(4,"source",{operation:"list"}),
    call(5,"source",{operation:"find",label:"device",query:"PORT:"}), call(6,"source",{operation:"read",label:"device",offset:18000}),
    call(7,"source",{operation:"read",label:"device",path:input})];
  function run(script, args=[]) {
    return spawnSync(process.execPath,[path.join(__dirname,"..","mcp",script),...args],{
      cwd:root,env:{HOME:root,USERPROFILE:root,PATH:process.env.PATH,SystemRoot:process.env.SystemRoot||""},
      encoding:"utf8",timeout:10000,input:messages.map(v=>JSON.stringify(v)+"\n").join("")
    });
  }
  const result=run("portable-source-server.cjs",["--source","device",input]);
  assert.equal(result.status,0,result.stderr); assert.equal(result.stderr,"");
  const replies=new Map(result.stdout.trim().split("\n").map(s=>{const m=JSON.parse(s);return[m.id,m];}));
  const data=id=>JSON.parse(replies.get(id).result.content[0].text);
  assert.equal(replies.size,7);
  assert.ok(replies.get(2).result.tools[0].inputSchema.properties.action.enum.includes("source"));
  assert.equal(data(3).profile,"portable-sources");
  assert.deepEqual(data(4).sources.map(x=>x.label),["device"]);
  assert.equal(data(5).match_offset,18000);
  assert.ok(data(5).text.length<150); assert.equal(data(6).text,"PORT: ready ✓\r\n");
  assert.equal(replies.get(7).result.isError,true);
  assert.ok(!result.stdout.includes(input)); // even error results omit physical paths
  const rejected=run("portable-source-server.cjs",[]);
  assert.equal(rejected.status,1); assert.equal(rejected.stdout,""); assert.ok(rejected.stderr.includes("Capsule source startup:"));
  const standard=run("portable-server.cjs");
  assert.equal(standard.status,0);
  const normal=standard.stdout.trim().split("\n").map(s=>JSON.parse(s));
  assert.ok(!normal.find(m=>m.id===2).result.tools[0].inputSchema.properties.action.enum.includes("source"));
  assert.equal(normal.find(m=>m.id===4).result.isError,true);
});
