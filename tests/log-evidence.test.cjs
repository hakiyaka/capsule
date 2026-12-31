"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const zlib=require("node:zlib");
const crypto=require("node:crypto");
const test=require("node:test");
const state=fs.mkdtempSync(path.join(os.tmpdir(),"capsule-log-evidence-"));
process.env.CAPSULE_STATE=state;
const {candidates}=require("../mcp/log-evidence.cjs");
const unified=require("../mcp/unified.cjs");
const core=require("../mcp/core.cjs");
const logs=Array.from({length:220},(_,i)=>`INFO heartbeat worker ${i} latency ${i%23+1}ms`);
const source=(a)=>a.join("\n");

test("distinct numeric critical identifiers are preserved, and each source occurrence counted once",()=>{
 const text=source(["ERROR code 1001","ERROR code 1002","ERROR code 1001",...logs]);
 const cs=candidates(text,"error code",1200);assert.equal(cs.length,1);
 const x=cs[0];assert.match(x.output,/\[2 exact occurrences; positions may differ\]: ERROR code 1001/u);
 assert.match(x.output,/L2: ERROR code 1002/u);assert.equal(x.exact_duplicate_rows,1);
 assert.equal(x.routine_template_rows,220);assert.equal(x.source_lines,223);
 assert.equal(x.exact_groups,2);assert.match(x.output,/id_min=0 id_max=219 latency_ms_min=1 latency_ms_max=23/u);
 assert.equal((x.output.match(/ERROR code 1001/g)||[]).length,1);
});
test("query match protects every routine row; budget cannot silently cut any of them",()=>{
 assert.deepEqual(candidates(source(logs),"worker 17",1200),[]);
 const x=candidates(source(["HATA kodu 1001","HATA kodu 1002",...Array(100).fill("INFO aynı")]),"HATA kodu",1200)[0];
 assert.match(x.output,/HATA kodu 1001/u);assert.match(x.output,/HATA kodu 1002/u);
 assert.equal(x.exact_duplicate_rows,99);
});
test("unknown numeric variants are not generalized; JSONL, control, long line and excessive source fail open",()=>{
 assert.deepEqual(candidates(source(Array.from({length:220},(_,i)=>`WARN code ${i}`)),"",600),[]);
 assert.deepEqual(candidates(source(["ERROR 1",' {"severity":"error"}',...logs]),"",1200),[]);
 assert.deepEqual(candidates(source(["ERROR\x00 1",...logs]),"",1200),[]);
 assert.deepEqual(candidates(source(["ERROR "+"x".repeat(4100),...logs]),"",1200),[]);
 assert.deepEqual(candidates(Array(9000).fill("repeat").join("\n"),"",1200),[]);
 assert.deepEqual(candidates("x".repeat(270000),"",1200),[]);
});
test("noncontiguous source positions do not imply intermediate literal values",()=>{
 const x=candidates(source([logs[0],"ERROR 42",logs[5],"ERROR 43",logs[9]]),"error",1200)[0];
 assert.match(x.output,/L1\.\.5 \[3 routine rows, not necessarily contiguous\]/u);
 assert.match(x.output,/id_min=0 id_max=9/u);assert.match(x.output,/L2: ERROR 42/u);assert.match(x.output,/L4: ERROR 43/u);
});
async function run(body,err="WARN test",code=23,max_chars=1200){
 // Node pipe writes can be asynchronous. A forced exit can discard queued
 // bytes (the macOS Node 18 runner emitted only 8192 of 8412 bytes). Let the
 // producer drain naturally, with the same deliberate nonzero exit status.
 return unified.dispatch({action:"run",payload:{command:process.execPath,args:["-e",`process.exitCode=${code};process.stdout.write(${JSON.stringify(body)});process.stderr.write(${JSON.stringify(err)});`],cwd:state,profile:"log-evidence",query:"error",max_chars,passthrough_chars:0}});
}
test("opt-in run returns content ID, status and complete archived text",async()=>{
 const body=source(["ERROR code 1001","ERROR code 1002",...logs])+"\n",err="WARN stderr\n";
 const r=await run(body,err);assert.equal(r.route,"compressed");assert.equal(r.response.exit_code,23);
 assert.match(r.response.output,/ERROR code 1001/u);assert.match(r.response.output,/ERROR code 1002/u);
 assert.match(r.response.output,/WARN stderr/u);assert.equal(r.response.exact_expand,true);
 const bytes=Buffer.from(["# stdout",body,"# stderr",err].join("\n"));
 let pos=0, chunks=[];do {
  const x=core.expandAnchor({capsule_id:r.response.capsule_id,mode:"exact",offset_bytes:pos,max_bytes:2048}).response;
  assert.equal(x.sha256,crypto.createHash("sha256").update(bytes).digest("hex"));
  chunks.push(Buffer.from(x.data_base64,"base64"));pos=x.next_offset_bytes;
 }while(pos!==null);
 assert.deepEqual(Buffer.concat(chunks),bytes);
});
test("raw fallback stays visible, declared status remains explicit and secret route issues no receipt",async()=>{
 const a=await run("ERROR small", "WARN small", 7);assert.equal(a.route,"passthrough");assert.equal(a.response.exit_code,7);
 assert.ok(a.response.capsule_id);assert.equal(a.response.exact_expand,true);assert.match(core.renderOperation(a),/ERROR small/u);
 const b=await run("ERROR token=SYNTHETIC-TO-REDACT\n"+source(logs));
 assert.equal(b.route,"passthrough");assert.equal(b.response.exact_expand,false);assert.equal(b.response.capsule_id,undefined);
 assert.equal(b.capturedChars,0);assert.match(b.response.output,/\[REDACTED\]/u);assert.ok(!core.renderOperation(b).includes("SYNTHETIC-TO-REDACT"));
});
test("source hash mismatch refuses instead of claiming an exact archive",async()=>{
 const body="ERROR archive mismatch\n"+source(logs),err="WARN test";
 const raw=["# stdout",body,"# stderr",err].join("\n");
 const saved=core.saveCapsule({kind:"command",source:"synthetic archive tamper",text:raw,maxChars:1200});
 const id=saved.response.capsule_id, file=path.join(state,"capsules",`${id}.txt.gz`);
 fs.writeFileSync(file,zlib.gzipSync(Buffer.from("different archived bytes")));
 // The integrated full-digest guard rejects the corrupt archive before the
 // later log evidence projection. Require that exact stronger error code.
 await assert.rejects(run(body,err),error=>error.code==="CAPSULE_ARCHIVE_MISMATCH" && /SHA-256/u.test(error.message));
});
test("unarchived pipe never implicitly activates experimental projection",async()=>{
 const r=await unified.dispatch({action:"pipe",payload:{content:source(logs),profile:"log-evidence",passthrough_chars:0}});
 assert.equal(r.route,"passthrough");assert.equal(r.responseText,source(logs));
});

test("opt-in status belongs to the current capture rather than mutable content metadata",async()=>{
 const load=core.loadCapsule;
 core.loadCapsule=(id)=>{const result=load(id);return {...result,metadata:{...result.metadata,details:{...result.metadata.details,exit_code:0,signal:null}}};};
 try {const r=await run("ERROR current status\n"+source(logs),"WARN current",23);assert.equal(r.response.exit_code,23);}
 finally {core.loadCapsule=load;}
});
