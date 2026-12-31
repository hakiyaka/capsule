"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const state = fs.mkdtempSync(path.join(os.tmpdir(),"capsule-log-identity-"));
process.env.CAPSULE_STATE = state;
const compat = require("../mcp/compat.cjs");
const unified = require("../mcp/unified.cjs");
const core = require("../mcp/core.cjs");
test.after(()=>fs.rmSync(state,{recursive:true,force:true}));
const repeat = Array(220).fill("INFO routine heartbeat");
const compact = (lines,query="",max_chars=1200) => unified.compressText(lines.join("\n"),{profile:"log",query,max_chars,passthrough_chars:0});

test("default log never aliases distinct numeric errors or adds query hits to occurrence counts",()=>{
 for (const query of ["", "error code", "1002"]) {
  const r=compact(["ERROR code 1001","ERROR code 1002","ERROR code 1001",...repeat],query);
  assert.equal(r.route,"compressed");assert.match(r.output,/ERROR code 1001  \[x2\]/u);
  assert.match(r.output,/^ERROR code 1002$/mu);assert.equal((r.output.match(/ERROR code 1001/g)||[]).length,1);
  assert.equal((r.output.match(/ERROR code 1002/g)||[]).length,1);assert.match(r.output,/INFO routine heartbeat  \[x220\]/u);
 }
});
test("timestamps, hex identifiers, paths, whitespace and multilingual numeric values remain distinct",()=>{
 const ids=["2026-12-31T03:02:01Z ERROR job 1001","2026-12-31T03:02:02Z ERROR job 1001",
  "ERROR trace abcdef123456","ERROR trace abcdef123457","ERROR C:\\app\\job.js:121","ERROR C:\\app\\job.js:122",
  "ERROR padded","ERROR padded ","HATA işlem 6101","HATA işlem 6102","エラー 番号 3021","エラー 番号 3022"];
 const r=compact([...ids,...repeat]);assert.equal(r.route,"compressed");
 assert.deepEqual(r.output.split("\n").slice(0,ids.length),ids);
});
test("literal count marker ambiguity fails open; separate delimiter domains cannot be coalesced",()=>{
 const rows=["# stdout","ERROR same 7","ERROR same 7","# stderr","ERROR same 7","ERROR same 7"];
 const r=compat.filterText(rows.join("\n"),{profile:"log"});assert.equal(r.exact_log_complete,true);
 assert.deepEqual(r.lines,["# stdout","ERROR same 7  [x2]","# stderr","ERROR same 7  [x2]"]);
 const a=compact(["ERROR literal  [x2]",...repeat]);assert.equal(a.route,"passthrough");assert.match(a.output,/ERROR literal  \[x2\]/u);
});
test("redacted display rows remain separate and no secret expansion is introduced by projector",()=>{
 const r=compact(["API_TOKEN=synthetic-alpha","API_TOKEN=synthetic-beta",...repeat]);
 assert.equal(r.route,"compressed");assert.equal((r.output.match(/API_TOKEN=\[REDACTED\]/g)||[]).length,2);
 assert.doesNotMatch(r.output,/synthetic-alpha|synthetic-beta/u);assert.doesNotMatch(r.output,/\[REDACTED\]  \[x2\]/u);
 const m=compact(["token:","synthetic-multiline",...repeat]);assert.equal(m.route,"passthrough");assert.doesNotMatch(m.output,/synthetic-multiline/u);
});
test("over-budget distinct log, controls, and JSONL cannot be partially truncated by the exact log projector",()=>{
 const all=Array.from({length:220},(_,i)=>`ERROR code ${7000+i}`);
 const r=compact(all,"error",600);assert.equal(r.route,"passthrough");assert.equal(r.output,all.join("\n"));
 const control=compact(["ERROR\x00 hidden",...repeat]);assert.equal(control.route,"passthrough");assert.match(control.output,/ERROR\x00 hidden/u);
 const jsonl=compat.filterText('{"log":1}\n{"log":2}',{profile:"log"});assert.equal(jsonl.exact_log_complete,false);
});
test("default diagnostics and generic windows retain IDs, and source-window overlap cannot fabricate count",()=>{
 const diag=["C:\\app\\a.js:21 ERROR code 1001","C:\\app\\a.js:22 ERROR code 1002","WARN timeout 9","WARN timeout 10"];
 const d=compat.filterText(diag.join("\n"),{profile:"diagnostic"});assert.deepEqual(d.lines,diag);
 const g=compat.filterText("first\nERROR single 7\nlast",{profile:"generic"});assert.equal(g.lines.filter(line=>line==="ERROR single 7").length,1);
 assert.ok(!g.lines.some(line=>line.includes("[x")));
 const table=compat.filterText("job 1001 ready\njob 1002 ready",{profile:"table"});assert.equal(table.lines.length,2);
});
test("normal log run conservative raw fallback keeps status and exact archive even after source changes",async()=>{
 const p=path.join(state,"producer.txt"),raw=Array.from({length:220},(_,i)=>`ERROR numeric ${7000+i}`).join("\n");
 fs.writeFileSync(p,raw);const stderr="WARN fixture";
 const op=await unified.dispatch({action:"run",payload:{command:process.execPath,args:["-e",`process.stdout.write(require('node:fs').readFileSync(${JSON.stringify(p)},'utf8'));process.stderr.write(${JSON.stringify(stderr)});process.exit(23)`],cwd:state,profile:"log",query:"error numeric",max_chars:600,passthrough_chars:0}});
 assert.equal(op.route,"passthrough");const visible=JSON.parse(core.renderOperation(op));assert.equal(visible.exit_code,23);
 assert.ok(visible.capsule_id);assert.match(visible.output,/ERROR numeric 7219/u);assert.match(visible.output,/WARN fixture/u);
 fs.writeFileSync(p,"CHANGED");const expected=Buffer.from(["# stdout",raw,"# stderr",stderr].join("\n"));
 const pieces=[];let pos=0;do{const r=core.expandAnchor({capsule_id:visible.capsule_id,mode:"exact",offset_bytes:pos,max_bytes:4096}).response;
  assert.equal(r.sha256,crypto.createHash("sha256").update(expected).digest("hex"));pieces.push(Buffer.from(r.data_base64,"base64"));pos=r.next_offset_bytes;}while(pos!==null);
 assert.deepEqual(Buffer.concat(pieces),expected);
});
test("default sensitive raw fallback does not newly expose a prior hidden archive ID",async()=>{
 const op=await unified.dispatch({action:"run",payload:{command:process.execPath,args:["-e",`process.stdout.write('API_TOKEN=synthetic-never-expose')`],profile:"log",cwd:state,max_chars:600}});
 assert.equal(op.route,"passthrough");const visible=core.renderOperation(op);
 assert.match(visible,/\[REDACTED\]/u);assert.doesNotMatch(visible,/synthetic-never-expose|cap_[a-f0-9]{16}/u);
 assert.equal(JSON.parse(visible).exit_code,0);assert.equal(JSON.parse(visible).exact_expand,false);assert.equal(op.capturedChars,0);
});

// Exercise the existing wrapper API with a real local subprocess, never a
// hook install, approval toggle or provider. A redacted raw fallback must not
// recover unredacted source via the small/novelty/learned-output paths.
test("hook wrapper redacted log/test fallbacks emit no new archive ID or raw token", async()=>{
 const cli=require("../scripts/cli.cjs");
 const script=path.join(state,"synthetic redacted's fixture.cjs");
 fs.writeFileSync(script,`process.stdout.write("API_TOKEN=synthetic-hook-never-expose\\n"+Array.from({length:220},(_,i)=>"ERROR event "+(7000+i)).join("\\n"));process.stderr.write("WARN synthetic hook");process.exit(23);`);
 // execute() uses PowerShell on Windows and /bin/sh elsewhere. A quoted
 // PowerShell path is a string until invoked with &, and -Command otherwise
 // maps an external program's nonzero status to 1. Explicitly propagate the
 // intended native status in the fixture, without changing wrapper semantics.
 const psLiteral=value=>`'${String(value).replace(/'/g,"''")}'`;
 const shLiteral=value=>`'${String(value).replace(/'/g,"'\\''")}'`;
 const command=process.platform==="win32"
  ? `& ${psLiteral(process.execPath)} ${psLiteral(script)}; exit $LASTEXITCODE`
  : `exec ${shLiteral(process.execPath)} ${shLiteral(script)}`;
 for(const profile of ["log","test"]){
  const r=await cli.runPayload({command,profile,cwd:state,session_id:`synthetic-${profile}`,max_chars:600,passthrough_chars:profile==="test"?1000000:0,input_tokens:64000});
  assert.equal(r.exit_code,23);assert.match(r.output,/\[REDACTED\]/u);assert.match(r.output,/ERROR event 7219/u);assert.match(r.output,/WARN synthetic hook/u);
  assert.doesNotMatch(r.output,/synthetic-hook-never-expose|cap_[a-f0-9]{16}/u);assert.equal(r.macro.length,0);
 }
});
