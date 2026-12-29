"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { Readable, Writable } = require("node:stream");
const { createPortableBackend, portableSession, serve } = require("../mcp/portable-server.cjs");
const entry = path.resolve(__dirname, "../mcp/portable-server.cjs");
const latest = "2026-07-28", legacy = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const tag = "io.modelcontextprotocol/";
const envelope = (id, method, params = {}) => ({ jsonrpc: "2.0", id, method, params });
const modern = (id, method, params = {}, ver = latest) => envelope(id, method, {
  ...params, _meta: { [tag + "protocolVersion"]: ver, [tag + "clientCapabilities"]: {} },
});
const init = (id, revision) => envelope(id, "initialize", {
  protocolVersion: revision, capabilities: {}, clientInfo: { name: "test", version: "1" },
});
const call = (id, action, payload = {}) => modern(id, "tools/call", { name: "capsule", arguments: { action, payload } });
const body = response => JSON.parse(response.result.content[0].text);
async function frames(chunks, backend) {
  const output = [];
  await serve(Readable.from(chunks), new Writable({
    write(chunk, encoding, next) { output.push(chunk); next(); },
  }), backend);
  const s = Buffer.concat(output).toString("utf8");
  return s.trimEnd() ? s.trimEnd().split("\n").map(x => JSON.parse(x)) : [];
}

test("current discovery and tools are stateless and advertise only implemented capabilities", () => {
  const h = portableSession();
  const { result: info } = h(modern("a", "server/discover"));
  assert.deepEqual(info.supportedVersions, [latest, ...legacy]);
  assert.deepEqual(info.capabilities, { tools: { listChanged: false } });
  assert.equal(info.resultType, "complete");
  assert.equal(info._meta[tag + "serverInfo"].name, "capsule");
  const { result: list } = h(modern(0, "tools/list"));
  for (const row of [info, list]) { assert.equal(row.ttlMs, 0); assert.equal(row.cacheScope, "private"); }
  assert.equal(list.tools.length, 1); assert.equal(list.tools[0].name, "capsule");
  assert.deepEqual(list.tools[0].inputSchema.properties.action.enum, ["doctor", "discover", "pack", "expand"]);
  assert.equal(h(modern(1, "ping")).error.code, -32601);
  assert.deepEqual(list, h(modern(2, "tools/list")).result);
});
test("legacy handshakes negotiate only supported legacy revisions", () => {
  for (const revision of [...legacy, latest, "2099-01-01"]) {
    const h = portableSession(), first = h(init(0,revision));
    assert.equal(first.result.protocolVersion, legacy.includes(revision) ? revision : legacy[0]);
    assert.equal(first.id, 0); assert.equal(first.result.resultType, undefined);
    assert.deepEqual(h(envelope("p","ping")), { jsonrpc:"2.0", id:"p", result:{} });
    assert.equal(h({jsonrpc:"2.0",method:"notifications/initialized"}), undefined);
    const listed = h(envelope("s", "tools/list")).result;
    assert.equal(listed.tools[0].name, "capsule"); assert.equal(listed.ttlMs, undefined);
    assert.equal(h(init("dup",revision)).error.code, -32600);
  }
});
test("no-version modern request or incompatible version never inherits prior metadata", () => {
  const h = portableSession();
  assert.equal(h(modern(1, "tools/list")).result.resultType, "complete");
  assert.equal(h(envelope(2, "tools/list")).error.code, -32600);
  const unknown = h(modern("other", "tools/call", {name:"capsule",arguments:{action:"doctor"}}, "2099-01-01"));
  assert.equal(unknown.error.code, -32022); assert.equal(unknown.error.data.requested, "2099-01-01");
  assert(unknown.error.data.supported.includes(latest));
  for (const metadata of [{[tag+"protocolVersion"]: latest}, {[tag+"clientCapabilities"]:{}},
      {[tag+"protocolVersion"]:latest,[tag+"clientCapabilities"]: []}, null]) {
    assert.equal(h(envelope(3, "tools/list", {_meta:metadata})).error.code,-32602);
  }
});
test("MCP March 2025 batches preserve IDs/output; later revisions reject batching", () => {
  const h = portableSession(); h(init(1, "2025-03-26"));
  const note = {jsonrpc:"2.0",method:"notifications/initialized"};
  const out = h([envelope("ping","ping"),note,envelope(3,"tools/list")]);
  assert.deepEqual(out.map(x=>x.id),["ping",3]); assert.equal(h([note]),undefined);
  assert.equal(h([modern(5,"tools/list")]).error.code,-32600);
  const h2=portableSession(); h2(init(1,"2025-06-18"));
  assert.equal(h2([envelope(2,"ping")]).error.code,-32600);
});
test("unknown method/tool vs execution errors remain distinguishable; no ambient actions", () => {
  const h = portableSession();
  assert.equal(h(modern(1,"resources/list")).error.code,-32601);
  assert.equal(h(modern(2,"tools/call",{name:"no-such-tool",arguments:{}})).error.code,-32602);
  for (const action of ["run","file","search","fetch","execute","memory","skills","telemetry","stats","advisor","purge"])
    assert.equal(h(call(action, action)).result.isError,true);
  assert.equal(h(call(3,"doctor",{path:"ignored?"})).result.isError,true);
  assert.equal(h(call(4,"doctor")).result.isError,false);
  assert.deepEqual(body(h(call(5,"discover"))).actions,["doctor","discover","pack","expand"]);
});
test("independent exact roundtrip across Unicode, line endings, escapes and empty input", () => {
  const h = portableSession();
  for (const text of ["", "normal", "\r\nA\rB\nC\u0000", "a\u0301z👨‍👩‍👧‍👦三", "🙂".repeat(161)]) {
    const receipt = body(h(call(1, "pack", {text})));
    assert.equal(receipt.bytes, Buffer.byteLength(text)); assert(text.startsWith(receipt.preview));
    assert.equal(receipt.truncated,Array.from(text).length>160);
    assert.equal(Array.from(receipt.preview).length,Math.min(160,Array.from(text).length));
    assert.equal(body(h(call(2,"expand",{capsule_id:receipt.capsule_id}))).text,text);
  }
});
test("input budget is UTF-8 bytes, not JS units; reject unpaired surrogates", () => {
  const h=portableSession();
  const within="é".repeat(131072);
  assert.equal(body(h(call(1,"pack",{text:within}))).bytes,262144);
  for (const text of [within+"X","a".repeat(262145),"\udc00","\ud800","\udfebA","B\udbff"]) {
    assert.equal(h(call(2,"pack",{text})).result.isError,true);
  }
  for (const payload of [{}, {text:2}, {text:"x",path:"x"}, null, []])
    assert.equal(h(call(4,"pack",payload)).result.isError,true);
});
test("FIFO caps total bytes and number of entries; reading does not extend lifetime", () => {
  const h=portableSession(); let ids=[];
  const put=(text)=>body(h(call(1,"pack",{text}))).capsule_id;
  const get=(capsule_id)=>h(call(1,"expand",{capsule_id})).result;
  for (let i=0;i<32;i++) ids.push(put("item"+i));
  assert.equal(get(ids[0]).isError,false); const next=put("item33");
  assert.equal(get(ids[0]).isError,true); assert.equal(get(ids[1]).isError,false); assert.equal(get(next).isError,false);
  ids=[]; for (let i=0;i<5;i++) ids.push(put(String(i).repeat(256*1024)));
  assert.equal(get(ids[0]).isError,true); for (const id of ids.slice(1)) assert.equal(get(id).isError,false);
});
test("no implicit account or process-wide store, including when authority fields are sent", () => {
  const a=portableSession(), b=portableSession(), cap=body(a(call(1,"pack",{text:"private fixture"}))).capsule_id;
  assert.equal(body(a(call(2,"expand",{capsule_id:cap}))).text,"private fixture");
  assert.equal(b(call(3,"expand",{capsule_id:cap})).result.isError,true);
  assert.equal(a(call(4,"expand",{capsule_id:cap,root:"."})).result.isError,true);
  assert.equal(b(call(5,"expand",{capsule_id:cap})).result.content[0].text.includes("private fixture"),false);
});
test("only id-carrying requests execute, and arbitrary notifications produce no output", () => {
  let invoked=0; const h=portableSession({tool:{name:"capsule"},instructions:"",invoke(){
    invoked++; return {content:[],isError:false};
  }});
  for (const name of ["notifications/roots/list_changed", "notifications/cancelled", "ping", "tools/call"]) {
    const m = modern(10,name,{name:"capsule",arguments:{action:"doctor"}}); delete m.id;assert.equal(h(m),undefined);
  }
  assert.equal(invoked,0);
  assert.equal(h(modern(0,"tools/call",{name:"capsule",arguments:{action:"doctor"}})).id,0);
  assert.equal(invoked,1);
});
test("NDJSON framing handles coalesced/split Unicode and malformed input without poisoning following frames", async () => {
  const text = "ç🙂終\r\n";
  const bytes = Buffer.from(JSON.stringify(call("π","pack",{text}))+"\r\n");
  const i = bytes.indexOf(Buffer.from("🙂")); assert(i>0);
  const replies=await frames([bytes.subarray(0,i+1),bytes.subarray(i+1),Buffer.from("!\n"),Buffer.from([255,10]),
    Buffer.from(JSON.stringify(call(2,"doctor"))+"\n"+JSON.stringify(modern(3,"tools/list"))+"\n")]);
  assert.deepEqual(replies.map(x=>x.id),["π",undefined,undefined,2,3]);
  assert.deepEqual(replies.slice(1,3).map(x=>x.error.code),[-32700,-32700]);
  assert.equal(body(replies[0]).bytes,Buffer.byteLength(text));
  assert.equal(body(replies[3]).profile,"portable");
});
test("discard oversized input until the newline and recover on next valid request", async () => {
  const size=2*1024*1024, replies=await frames([Buffer.alloc(size,32),Buffer.from("EXTRA"),
    Buffer.from("end\n"),Buffer.from(JSON.stringify(call("ok","doctor"))+"\n")]);
  assert.equal(replies.length,2); assert.equal(replies[0].error.code,-32600); assert.equal(replies[1].id,"ok");
});
test("the printed server executable launches from foreign cwd and leaves isolated home untouched", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"capsule 포터블 "));
  try {
    const control=path.join(dir,"codex"), state=path.join(dir,"capsule");
    const wire=[init("i","2025-11-25"),envelope("c","tools/call",{name:"capsule",arguments:{action:"doctor"}}),
      modern("m","tools/list")].map(v=>JSON.stringify(v)).join("\n")+"\n";
    const run=spawnSync(process.execPath,[entry],{env:{HOME:dir,USERPROFILE:dir,CODEX_HOME:control,CAPSULE_STATE:state,PATH:""},
      cwd:dir,input:wire,encoding:"utf8",timeout:10000});
    assert.equal(run.status,0,run.stderr);assert.equal(run.stderr,"");assert.deepEqual(fs.readdirSync(dir),[]);
    const output=run.stdout.trimEnd().split("\n").map(x=>JSON.parse(x));
    assert.deepEqual(output.map(x=>x.id),["i","c","m"]);assert.equal(body(output[1]).profile,"portable");
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
test("local launcher backend is explicit; no caller can select it with arguments or metadata", () => {
  const regular=createPortableBackend();
  const custom=portableSession({tool:{...regular.tool,description:"owner sample"},instructions:"owner metadata",
    invoke(args){return args.action==="test" ? {isError:false,content:[{type:"text",text:"sample"}]} : regular.invoke(args);}});
  assert.equal(custom(modern(1,"tools/list")).result.tools[0].description,"owner sample");
  assert.equal(custom(call(2,"test")).result.content[0].text,"sample");
  const h=portableSession(), ordinary=call(3,"test");ordinary.params._meta.backend={actions:["test"]};
  assert.equal(h(ordinary).result.isError,true);
});
test("no-ID errors preserve the negotiated JSON-RPC/MCP revision's shape", async () => {
  for (const negotiated of [null,...legacy,latest]) {
    const opening = !negotiated ? "" : JSON.stringify(negotiated===latest ? modern(0,"server/discover") : init(0,negotiated))+"\n";
    const [error] = (await frames([Buffer.from(opening+"not-json\n")])).slice(-1);
    assert.equal(error.error.code,-32700);
    if (!negotiated || negotiated < "2025-11-25") assert.equal(error.id,null);
    else assert.equal(Object.hasOwn(error,"id"),false);
  }
});
test("backend failure returns a bounded internal error and does not break later requests", () => {
  const ordinary = createPortableBackend();
  const h = portableSession({...ordinary,invoke(args) {
    if (args?.action==="test") throw new Error("sensitive fixture");
    return ordinary.invoke(args);
  }});
  const bad=h(call(1,"test")); assert.equal(bad.error.code,-32603);
  assert(!JSON.stringify(bad).includes("sensitive fixture"));
  assert.equal(body(h(call(2,"doctor"))).profile,"portable");
});
