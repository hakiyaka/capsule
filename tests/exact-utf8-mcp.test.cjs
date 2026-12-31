"use strict";
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const test = require("node:test");

const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

async function session(root) {
  const p = spawn(process.execPath, [path.join(__dirname, "../mcp/server.cjs"), "stdio"], {
    cwd: root,
    env: {
      PATH: process.env.PATH, HOME: root, CODEX_HOME: path.join(root,"codex"),
      CAPSULE_STATE: path.join(root,"state"), CAPSULE_VERBOSE_ERRORS: "0",
      CAPSULE_ADAPTIVE_OUTPUT: "1",
    },
    stdio: ["pipe","pipe","pipe"],
  });
  const lines = readline.createInterface({input:p.stdout,crlfDelay:Infinity});
  const stream = lines[Symbol.asyncIterator]();
  let id=0,stderr="";
  p.stderr.on("data",x=>stderr+=x.toString());
  const closed = once(p,"close");
  async function request(method,params) {
    const request={jsonrpc:"2.0",id:++id,method,params};
    p.stdin.write(JSON.stringify(request)+"\n");
    let answer;
    const timeout=setTimeout(()=>p.kill(),10000);
    try { answer=await stream.next(); } finally { clearTimeout(timeout); }
    assert.ok(!answer.done,stderr);
    const reply=JSON.parse(answer.value);
    assert.equal(reply.id,request.id);
    return reply.result;
  }
  async function call(action,payload) {
    const r=await request("tools/call",{name:"capsule",arguments:{action,payload}});
    return {isError:r.isError,result:JSON.parse(r.content[0].text)};
  }
  await request("initialize",{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"local-exact-page-test",version:"1"}});
  p.stdin.write(JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"})+"\n");
  return {call,async close(){p.stdin.end();await closed;lines.close();},async kill(){if(p.exitCode===null && p.signalCode===null)p.kill();await closed;lines.close();}};
}
async function recover(f,id,mode,wanted,limit) {
  let at=0;const chunks=[]; const encs=[];
  do {
    const r=await f.call("expand",{capsule_id:id,mode,offset_bytes:at,max_bytes:limit});
    assert.equal(r.isError,false);
    const x=r.result;
    assert.equal(x.offset_bytes,at);
    assert.equal(x.sha256,sha(wanted));
    const data=x.encoding==="utf8"?Buffer.from(x.text,"utf8"):Buffer.from(x.data_base64,"base64");
    assert.equal(x.page_sha256,sha(data));
    assert.equal(x.end_offset_bytes,at+data.length);
    assert.equal(x.size_bytes,wanted.length);
    if(x.next_offset_bytes!==null) assert.ok(x.next_offset_bytes>at);
    chunks.push(data);encs.push(x.encoding);at=x.next_offset_bytes;
  }while(at!==null);
  assert.deepEqual(Buffer.concat(chunks),wanted);
  return encs;
}
test("full MCP exact encodings reconstruct original bytes after source mutation and restart", async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"capsule-exact-mcp-"));
  fs.mkdirSync(path.join(root,"codex"));
  const source=path.join(root,"report.txt");
  const original=Buffer.from("\uFEFF"+("ordinary reasoning text.\r\n".repeat(200))+"\rTARGET-717 😀e\u0301\r\n");
  fs.writeFileSync(source,original);
  let f=await session(root);
  t.after(async()=>{await f.kill();fs.rmSync(root,{recursive:true,force:true});});
  const first=await f.call("index",{path:source});
  assert.equal(first.isError,false);
  const id=first.result.documents[0].capsule_id;
  await f.close();
  fs.writeFileSync(source,"changed, never re-read this");
  f=await session(root);
  const utf8=await recover(f,id,"exact-utf8",original,8192);
  assert.deepEqual(utf8,["utf8"]);
  const old=await recover(f,id,"exact",original,4096);
  assert.ok(old.every(x=>x==="base64"));
  const auto=await recover(f,id,"exact-auto",original,4096);
  assert.ok(auto.includes("utf8"));
  // Explicit offset inside the emoji must be Base64, no loss or replacement.
  const offset=original.indexOf(Buffer.from("😀"))+1;
  const tiny=await f.call("expand",{capsule_id:id,mode:"exact-utf8",offset_bytes:offset,max_bytes:1});
  assert.equal(tiny.result.encoding,"base64");
  assert.deepEqual(Buffer.from(tiny.result.data_base64,"base64"),original.subarray(offset,offset+1));
  // Actual issued scope cannot select new modes (old scope protocol remains).
  const opened=await f.call("adaptive",{operation:"open",cwd:root});
  assert.equal(opened.isError,false);
  for(const mode of ["exact-utf8","exact-auto"]){
    const bad=await f.call("expand",{capsule_id:id,mode,adaptive_scope:opened.result.scope});
    assert.equal(bad.isError,true);
    assert.match(bad.result.error,/CAPSULE_ADAPTIVE_ARGUMENT/);
  }
  await f.close();
});
