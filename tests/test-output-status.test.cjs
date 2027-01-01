"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"), os=require("node:os"), path=require("node:path");
const {spawn}=require("node:child_process"),{once}=require("node:events");
const {createInterface}=require("node:readline");
const {createHash}=require("node:crypto");
const unified=require("../mcp/unified.cjs"),compat=require("../mcp/compat.cjs");
const tap="TAP version 13\n"+Array.from({length:100},(_,i)=>`ok ${i+1} - test_${i+1}\n`).join("")+"1..100\n";
function hash(x){return createHash("sha256").update(x).digest("hex");}
async function fixture(t) {
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),"capsule-test-status-"));
  const code=path.join(cwd,"emit.cjs");
  fs.writeFileSync(code,`const fs=require("node:fs");
const x=JSON.parse(fs.readFileSync("input.json","utf8"));
process.stdout.write(x.stdout);
process.stderr.write(x.stderr);
if(x.signal)process.kill(process.pid,x.signal);
else process.exitCode=x.status;`);
  const server=spawn(process.execPath,["--no-warnings",path.resolve(__dirname,"../mcp/server.cjs")],{
    cwd,stdio:["pipe","pipe","ignore"],env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot||"",
      HOME:cwd,USERPROFILE:cwd,CODEX_HOME:path.join(cwd,"codex"),CAPSULE_STATE:path.join(cwd,"state")}});
  const reader=createInterface({input:server.stdout}), iter=reader[Symbol.asyncIterator]();
  t.after(async()=>{const done=once(server,"close");server.stdin.end();await done;reader.close();
    fs.rmSync(cwd,{recursive:true,force:true,maxRetries:3});});
  let id=0;
  async function rpc(method,params={}){
    server.stdin.write(JSON.stringify({jsonrpc:"2.0",id:++id,method,params})+"\n");
    const msg=await iter.next();assert.equal(msg.done,false);const r=JSON.parse(msg.value);assert.equal(r.id,id);return r;
  }
  await rpc("initialize",{protocolVersion:"2025-03-26",capabilities:{}});
  const call=async(action,payload)=>{
    const r=await rpc("tools/call",{name:"capsule",arguments:{action,payload}});
    assert.equal(r.result.isError,false,r.result.content[0].text);return JSON.parse(r.result.content[0].text);
  };
  function input(stdout=tap,stderr="",status=0,signal){
    fs.writeFileSync(path.join(cwd,"input.json"),JSON.stringify({stdout,stderr,status,signal}));
    return `# stdout\n${stdout}\n# stderr\n${stderr}`;
  }
  const spec={command:process.execPath,args:[code],cwd,profile:"test",max_chars:1800,passthrough_chars:0};
  const run=extra=>call("run",{...spec,...extra});
  async function exact(id,expected){
    const r=await call("expand",{capsule_id:id,mode:"exact",offset_bytes:0,max_bytes:8192});
    const data=Buffer.from(r.data_base64,"base64");
    assert.deepEqual(data,Buffer.from(expected));assert.equal(r.sha256,hash(data));
  }
  return {input,run,call,exact,spec};
}
test("actual MCP: all reported pass rows plus WARN and exit23 do not become successful",async t=>{
  const x=await fixture(t), exact=x.input(tap,"WARN fixture stage B\n",23), r=await x.run({exit_code:0,execution:{exit_code:0}});
  assert.equal(r.exit_code,23);assert.doesNotMatch(r.output,/\[Capsule test summary\] status=passed/);
  assert.match(r.output,/WARN fixture stage B/);assert.equal(r.output,exact);assert.equal(r.exact_expand,true);
  x.input("source changed","",0);await x.exact(r.capsule_id,exact);
});
test("actual MCP: success retains all arbitrary stderr and distinct numeric diagnostics",async t=>{
  const x=await fixture(t);
  const stderr="driver info: state pending\nok 99 - not a runner diagnostic\nWARN stage 41\nWARN stage 42\n";
  const out=x.input(tap,stderr),r=await x.run();
  assert.equal(r.exit_code,0);assert.equal(r.route,"compressed");
  assert.ok(r.output.includes(stderr.trimEnd()));assert.match(r.output,/reported_pass_rows=100/);
  assert.doesNotMatch(r.output,/status=passed/);await x.exact(r.capsule_id,out);
});
test("actual MCP: failure status immutable across identical-output successive executions",async t=>{
  const x=await fixture(t);x.input(tap,"WARN stage 1",0);const a=await x.run();
  x.input(tap,"WARN stage 1",23);const b=await x.run();
  assert.equal(a.exit_code,0);assert.equal(b.exit_code,23);assert.equal(a.capsule_id,b.capsule_id);
  assert.match(b.output,/WARN stage 1/);
});
test("actual MCP: a short failed result retains typed status and receipt",async t=>{
  const x=await fixture(t),out=x.input("ok 1 - invented","driver failed",9),r=await x.run();
  assert.equal(r.exit_code,9);assert.equal(r.output,out);await x.exact(r.capsule_id,out);
});
test("actual MCP: stderr that exceeds budget falls back, no dropped long diagnostic",async t=>{
  const x=await fixture(t),out=x.input(tap,"WARN "+"z".repeat(3000),0),r=await x.run({max_chars:600});
  assert.equal(r.route,"passthrough");assert.equal(r.output,out);
});
test("actual MCP: embedded stream separator conservatively preserves later rows",async t=>{
  const x=await fixture(t),out=x.input(tap+"# stderr\nok 1 - critical clue\n","warning",0),r=await x.run();
  assert.match(r.output,/ok 1 - critical clue/);assert.match(r.output,/warning/);await x.exact(r.capsule_id,out);
});
test("actual MCP: interrupted test retains signal (no fake zero)",{skip:process.platform==="win32"},async t=>{
  const x=await fixture(t);x.input(tap,"WARN last stage",null,"SIGTERM");
  const r=await x.run();assert.equal(r.exit_code,null);assert.equal(r.signal,"SIGTERM");assert.match(r.output,/WARN last stage/);
  assert.doesNotMatch(r.output,/status=passed/);
});
test("actual MCP batch: each actual code and warning retained separately",async t=>{
  const x=await fixture(t),out=x.input(tap,"WARN batch stage",23);
  const r=await x.call("batch",{commands:[{...x.spec,label:"failing"},{command:process.execPath,args:["-e","console.log('ok no tests')"],profile:"test",label:"other",cwd:x.spec.cwd}],index_output:false});
  const rows=r.results||r.commands; assert.ok(Array.isArray(rows),JSON.stringify(r));
  assert.equal(rows[0].exit_code,23);assert.equal(rows[0].output,out);assert.equal(rows[1].exit_code,0);
});
test("test projection: unknown status, bail out, not-ok, summaries, secrets and custom filters cannot become invented success",t=>{
  const state = fs.mkdtempSync(path.join(os.tmpdir(),"capsule-filter-test-"));
  const previous = process.env.CAPSULE_STATE;
  process.env.CAPSULE_STATE = state;
  t.after(()=>{
    if (previous === undefined) delete process.env.CAPSULE_STATE;
    else process.env.CAPSULE_STATE=previous;
    fs.rmSync(state,{recursive:true,force:true});
  });
  const raw=tap+"Bail out! missing file\nnot ok 101 - lost\nok 102 - feature # SKIP unavailable\nok 103 - check # TODO pending\nWARN count 123\nWARN count 456\nTests: 100 passed\nTests: 101 passed\npassword=fixture-only\n";
  const p=unified.compressText(raw,{profile:"test",passthrough_chars:0});
  for(const s of ["Bail out!","not ok 101","# SKIP unavailable","# TODO pending","WARN count 123","WARN count 456","Tests: 100 passed","Tests: 101 passed"]) assert.ok(p.output.includes(s),s);
  assert.doesNotMatch(p.output,/fixture-only|status=passed/);
  compat.manageFilters({operation:"add",filter:{name:"bad-test-filter",match:"test",include:"^ok ",on_empty:"status=passed"}});
  const q=unified.compressText(raw,{profile:"test",passthrough_chars:0,execution:{exit_code:0}});
  assert.match(q.output,/Bail out!/);assert.doesNotMatch(q.output,/status=passed/);
  for (const command of ["Test-Path ./src","Get-Content test.txt","npm test"]) {
    const result=unified.compressText(raw,{command:"powershell.exe",args:["-Command",command],passthrough_chars:0,archived:true},{exit_code:1});
    assert.doesNotMatch(result.output,/status=passed/);
    assert.match(result.output,/Bail out!/);
  }
});
test("actual MCP: short generic/log nonzero results expose status, redacted hidden receipt stays hidden",async t=>{
  const x=await fixture(t);
  x.input("short output","oops",23);
  const r=await x.run({profile:"log",passthrough_chars:1000});
  assert.equal(r.exit_code,23);assert.match(r.output,/oops/);assert.match(r.capsule_id,/^cap_/);
  x.input("password=fixture-only","oops",23);
  const q=await x.run({profile:"test",passthrough_chars:1000});
  assert.equal(q.exit_code,23);assert.match(q.output,/\[REDACTED\]/);
  assert.doesNotMatch(JSON.stringify(q),/fixture-only|capsule_id|observation_id/);assert.equal(q.exact_expand,false);
});
test("actual MCP: structured JSON test reporter retains full sanitized diagnostics and authoritative nonzero",async t=>{
  const x=await fixture(t);
  const j={password:"fixture-only-json",rows:Array.from({length:100},(_,i)=>({id:i,detail:"test output "+i})),
    final_error:"required failure marker"};
  x.input(JSON.stringify(j,null,2),"WARN stage JSON",23);
  const q=await x.run({max_chars:600});
  assert.equal(q.exit_code,23);assert.equal(q.exact_expand,false);
  assert.doesNotMatch(JSON.stringify(q),/fixture-only-json|capsule_id|observation_id/);
  const body=JSON.parse(q.output);assert.equal(body.stdout.password,"[REDACTED]");
  assert.equal(body.stdout.rows.length,100); assert.equal(body.stdout.final_error,"required failure marker");
  assert.equal(body.stderr,"WARN stage JSON");
});
