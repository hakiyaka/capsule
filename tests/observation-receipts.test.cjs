"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const fs=require("node:fs"), os=require("node:os"), path=require("node:path"), zlib=require("node:zlib");
const {spawnSync,spawn}=require("node:child_process"), {createInterface}=require("node:readline");
const crypto=require("node:crypto");
const core=require("../mcp/core.cjs"), {createBook}=require("../mcp/observation-receipts.cjs");
const cli=path.join(__dirname,"../bin/capsule-observe.cjs"), server=path.join(__dirname,"../mcp/server.cjs");
const portable=path.join(__dirname,"../mcp/portable-server.cjs");
const linux=process.platform==="linux"&&fs.existsSync("/proc/self/fd");
const onLinux=(n,f)=>test(n,{skip:!linux&&"Linux/procfs owner state"},f);
const H=b=>crypto.createHash("sha256").update(b).digest("hex");
function dirs(t){
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"capsule-obs-test-")));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const make=name=>{const d=path.join(base,name);fs.mkdirSync(d,{mode:0o700});return d;};
  return {base,make};
}
function run(args,input,extra=[]){return spawnSync(process.execPath,[...extra,cli,...args],{input,timeout:10000,maxBuffer:256*1024});}
function good(r){assert.equal(r.status,0,r.stderr.toString());return r.stdout;}
function json(r){return JSON.parse(good(r));}
function bad(r){assert.notEqual(r.status,0);assert.equal(r.stdout.length,0);}
function init(d){json(run(["init","--state",d,"--scope","one"]));return d;}
function save(d,data,options={},extra=[]){
  const fields={kind:"command",source:"report",cwd:"project",run:"run-a",query:"alpha",status:"23",...options};
  const args=["save","--state",d,"--scope","one"];
  for(const [k,v]of Object.entries(fields))if(v!==null)args.push("--"+k,String(v));
  return run(args,data,extra);
}
const get=(d,id,cmd="inspect",scope="one")=>run([cmd,"--state",d,"--scope",scope,"--id",id]);
onLinux("owner immutable same-byte observations retain distinct source, query, cwd, run, exit and kind",t=>{
  const d=init(dirs(t).make("state")), b=Buffer.from("\uFEFFalpha\r\n💎beta\n");
  const a=json(save(d,b)), r=json(save(d,b,{source:"other",cwd:"other-cwd",run:"run-b",query:"beta",status:"0"}));
  const f=json(save(d,b,{kind:"file",status:null}));
  assert.notEqual(a.id,r.id);assert.notEqual(r.id,f.id);assert.equal(a.sha256,r.sha256);
  const old=json(get(d,a.id)),next=json(get(d,r.id));
  assert.equal(old.source,"report");assert.equal(old.query_sha256,H("alpha"));assert.equal(old.exit_code,23);
  assert.equal(next.source,"other");assert.equal(next.query_sha256,H("beta"));assert.equal(next.exit_code,0);
  assert.equal(next.cwd,"other-cwd");assert.equal(next.run,"run-b");assert.equal(old.status_origin,"caller-declared");
  assert.equal(json(get(d,f.id)).kind,"file");assert.equal(json(get(d,f.id)).exit_code,null);
  assert.deepEqual(good(get(d,a.id,"expand")),b);assert.equal(fs.readdirSync(d).filter(n=>n.startsWith("blob_")).length,1);
});
onLinux("owner restart and changed original still recover exact raw BOM/CRLF/NUL/invalid UTF8",t=>{
  const {base,make}=dirs(t),d=init(make("state")),file=path.join(base,"source.bin");
  const b=Buffer.concat([Buffer.from("\uFEFFalpha\r\n💎\r\n"),Buffer.from([0,255,1])]);fs.writeFileSync(file,b);
  const id=json(save(d,fs.readFileSync(file),{kind:"file",status:null})).id;fs.writeFileSync(file,"replaced");
  assert.deepEqual(good(get(d,id,"expand")),b);
});
onLinux("owner receipt denies wrong scope, root, bad id and unrecognized path/command arguments",t=>{
  const {make}=dirs(t),d=init(make("a")),other=init(make("b")),id=json(save(d,"old")).id;
  bad(get(d,id,"expand","other"));bad(get(other,id,"expand"));bad(get(d,"../../source","expand"));
  bad(run(["save","--state",d,"--scope","one","--path","/etc/hosts"],"bad"));
  bad(save(d,"bad",{source:"../path"}));bad(save(d,"bad",{kind:"file"}));
});
onLinux("owner manifest and existing blob corruption refuse new/old receipts",t=>{
  const {make}=dirs(t),a=init(make("a")),b=init(make("b")),raw=Buffer.from("old");
  const id=json(save(a,raw)).id,id2=json(save(b,raw)).id;
  fs.writeFileSync(path.join(a,"blob_"+H(raw)),"new");bad(get(a,id,"expand"));bad(save(a,raw));
  fs.writeFileSync(path.join(b,id2),"torn metadata");bad(get(b,id2));bad(get(b,id2,"expand"));
});
onLinux("owner denies hardlink, symlink, nonprivate file and nonprivate root",t=>{
  const {base,make}=dirs(t),a=init(make("a")),b=init(make("b")),raw=Buffer.from("old"),id=json(save(a,raw)).id;
  const blob=path.join(a,"blob_"+H(raw)), foreign=path.join(b,"foreign");
  fs.writeFileSync(foreign,raw,{mode:0o600});fs.unlinkSync(blob);fs.symlinkSync(foreign,blob);bad(get(a,id,"expand"));
  fs.unlinkSync(blob);fs.linkSync(foreign,blob);bad(get(a,id,"expand"));fs.unlinkSync(blob);fs.writeFileSync(blob,raw,{mode:0o600});
  fs.chmodSync(path.join(a,id),0o644);bad(get(a,id));fs.chmodSync(path.join(a,id),0o600);
  fs.chmodSync(a,0o755);bad(get(a,id));fs.chmodSync(a,0o700);
  const link=path.join(base,"link");fs.symlinkSync(a,link);bad(get(link,id));
});
onLinux("owner caps input, refuses full state instead of deleting oldest",t=>{
  const d=init(dirs(t).make("state"));
  bad(save(d,Buffer.alloc(65537)));const ids=[];
  for(let i=0;i<16;i++)ids.push(json(save(d,"same",{run:"run-"+i})).id);
  bad(save(d,"same"));assert.deepEqual(good(get(d,ids[0],"expand")),Buffer.from("same"));
  assert.equal(fs.readdirSync(d).filter(n=>n.startsWith("obs1_")).length,16);
});
onLinux("owner does not silently clear interrupted writer or pending file",t=>{
  const d=init(dirs(t).make("state")),id=json(save(d,"old")).id,lock=path.join(d,"writer.lock");
  fs.writeFileSync(lock,"",{mode:0o600});bad(save(d,"new"));assert.ok(fs.existsSync(lock));assert.deepEqual(good(get(d,id,"expand")),Buffer.from("old"));
  fs.unlinkSync(lock);fs.writeFileSync(path.join(d,".pending_"+"a".repeat(32)),"",{mode:0o600});bad(save(d,"new"));
});
onLinux("owner injected metadata fsync failure issues no observation after blob commit",t=>{
  const {base,make}=dirs(t),d=init(make("state")),preload=path.join(base,"fault.cjs");
  fs.writeFileSync(preload,`const fs=require("node:fs"),old=fs.fsyncSync;let hits=0;
fs.fsyncSync=function(fd){if(fs.readlinkSync("/proc/self/fd/"+fd).includes("/.pending_")&&++hits===2){throw new Error("synthetic fault")}return old(fd);};`);
  bad(save(d,"old",{},["--require",preload]));
  assert.equal(fs.readdirSync(d).filter(n=>n.startsWith("obs1_")).length,0);
  assert.ok(fs.readdirSync(d).some(n=>n.startsWith(".pending_")));bad(save(d,"new"));
});
onLinux("owner concurrent distinct writes are verified or BUSY, one blob",async t=>{
  const d=init(dirs(t).make("state"));
  const calls=Array.from({length:8},(_,i)=>new Promise((resolve,reject)=>{
    const p=spawn(process.execPath,[cli,"save","--state",d,"--scope","one","--kind","text","--source","writer"+i,"--cwd","p","--run","r","--query","q"],{stdio:["pipe","pipe","pipe"]});
    const o=[],e=[];p.stdout.on("data",x=>o.push(x));p.stderr.on("data",x=>e.push(x));p.once("error",reject);
    p.once("close",status=>resolve({status,stdout:Buffer.concat(o),stderr:Buffer.concat(e)}));p.stdin.end("same");
  }));
  let count=0;const ids=new Set();
  for(const r of await Promise.all(calls))if(r.status===0){const a=json(r);ids.add(a.id);count++;assert.deepEqual(good(get(d,a.id,"expand")),Buffer.from("same"));}
  else {bad(r);assert.match(r.stderr.toString(),/BUSY_OR_INTERRUPTED/);}
  assert.ok(count>=1);assert.equal(ids.size,count);assert.equal(fs.readdirSync(d).filter(n=>n.startsWith("blob_")).length,1);
});
test("owner rejects expired receipt without promising physical deletion",{skip:!linux,timeout:15000},async t=>{
  const d=init(dirs(t).make("state")),id=json(save(d,"old",{ttl:"5"})).id;
  await new Promise(resolve=>setTimeout(resolve,5100));bad(get(d,id,"expand"));assert.ok(fs.existsSync(path.join(d,"blob_"+H("old"))));
});
function fullScope(t,on){
  const d=dirs(t).make("full"), prev={state:process.env.CAPSULE_STATE,obs:process.env.CAPSULE_OBSERVATION_RECEIPTS,gc:process.env.CAPSULE_CACHE_GC};
  process.env.CAPSULE_STATE=d;process.env.CAPSULE_OBSERVATION_RECEIPTS=on?"1":"0";process.env.CAPSULE_CACHE_GC="0";core.clearObservationReceipts();
  t.after(()=>{core.clearObservationReceipts();for(const [k,v]of Object.entries({CAPSULE_STATE:prev.state,CAPSULE_OBSERVATION_RECEIPTS:prev.obs,CAPSULE_CACHE_GC:prev.gc}))if(v===undefined)delete process.env[k];else process.env[k]=v;});
  return d;
}
function saveText(text,source,question,status=23){
  return core.saveCapsule({kind:"command",source,text,question,maxChars:1500,details:{exit_code:status,signal:null,elapsed_ms:1}});
}
function observation(op,mode="observation",other={}){
  return core.expandAnchor({capsule_id:op.response.capsule_id,observation_id:op.response.observation_id,mode,...other}).response;
}
test("default cap IDs stay content-based; fresh operation status not stale content-cache metadata",t=>{
  fullScope(t,false);
  const one=core.surveyCommand({command:process.execPath,args:["-e","console.log('same');process.exit(23)"]});
  const two=core.surveyCommand({command:process.execPath,args:["-e","console.log('same');process.exit(0)"]});
  assert.equal(one.response.capsule_id,two.response.capsule_id);assert.equal(one.response.observation_id,undefined);
  assert.equal(one.observationMetadata.details.exit_code,23);assert.equal(two.observationMetadata.details.exit_code,0);
  assert.equal(one.response.execution.exit_code,23);assert.equal(two.response.execution.exit_code,0);
  const legacy=core.loadCapsule(one.response.capsule_id);
  assert.equal(legacy.metadata.metadata_provenance,"mutable-content-cache");assert.equal(legacy.metadata.details.exit_code,0);
  assert.equal(core.listCapsules().response.metadata_provenance,"mutable-content-cache");
  assert.throws(()=>core.expandAnchor({capsule_id:one.response.capsule_id,mode:"observation"}));
});
test("opt-in same-content observations isolate old source/query/status and anchors",t=>{
  fullScope(t,true);
  const text="alpha unique first\n"+"filler\n".repeat(110)+"beta unique last";
  const a=saveText(text,"source-a","alpha",23), b=saveText(text,"source-b","beta",0);
  assert.equal(a.response.capsule_id,b.response.capsule_id);assert.notEqual(a.response.observation_id,b.response.observation_id);
  const x=observation(a),y=observation(b);
  assert.equal(x.source_sha256,H("source-a"));assert.equal(y.source_sha256,H("source-b"));assert.equal(x.execution.exit_code,23);assert.equal(y.execution.exit_code,0);
  assert.equal(x.query_sha256,H("alpha"));assert.notEqual(x.query_sha256,y.query_sha256);assert.equal(x.source,undefined);
  const anchor=a.response.evidence_islands[0].anchor_id;
  assert.match(observation(a,undefined,{mode:undefined,anchor_id:anchor}).excerpt,/alpha unique first/);
  assert.throws(()=>observation(b,undefined,{mode:undefined,anchor_id:anchor}));
  const exact=observation(a,"exact",{offset_bytes:0,max_bytes:8192});assert.equal(Buffer.from(exact.data_base64,"base64").toString(),text);
});
test("wrong pairing and forged observation cannot fall back to current content",t=>{
  fullScope(t,true);const a=saveText("alpha","a","alpha"),b=saveText("beta","b","beta");
  assert.throws(()=>observation(a,"observation",{capsule_id:b.response.capsule_id}));
  assert.throws(()=>observation(a,"exact",{observation_id:"ob1_"+"0".repeat(32),max_bytes:8}));
  assert.throws(()=>observation(a,"observation",{start_line:1}));
  core.clearObservationReceipts();assert.throws(()=>observation(a));
});
test("ordinary and observation reads refuse corrupt raw and conflicting full digest",t=>{
  const state=fullScope(t,true),a=saveText("alpha","a","alpha");
  const cap=a.response.capsule_id,p=path.join(state,"capsules",cap+".txt.gz");
  fs.writeFileSync(p,zlib.gzipSync(Buffer.from("wrong")));
  assert.throws(()=>core.loadCapsule(cap),/SHA-256/);assert.throws(()=>observation(a));
  const m=path.join(state,"metadata",cap+".json"),old=JSON.parse(fs.readFileSync(m));old.sha256="0".repeat(64);fs.writeFileSync(m,JSON.stringify(old));
  assert.throws(()=>saveText("alpha","different","alpha"),/conflicts/);
});
test("observation state root identity, disable, FIFO and expiry fail closed",t=>{
  const {make}=dirs(t),a=make("a"),b=make("b"),env={CAPSULE_OBSERVATION_RECEIPTS:"1"};let time=0;
  const book=createBook({env,now:()=>time}),m={kind:"file",capsule_id:"cap_"+H("x").slice(0,16),sha256:H("x"),bytes:1,source:"s",question:"q",anchors:[]};
  const first=book.issue(a,m);assert.ok(first);assert.throws(()=>book.lookup(b,first,m.capsule_id));
  for(let i=0;i<32;i++)book.issue(a,m);
  assert.throws(()=>book.lookup(a,first,m.capsule_id));const id=book.issue(a,m);env.CAPSULE_OBSERVATION_RECEIPTS="0";assert.throws(()=>book.lookup(a,id,m.capsule_id));
  env.CAPSULE_OBSERVATION_RECEIPTS="1";time=15*60*1000;assert.throws(()=>book.lookup(a,id,m.capsule_id));
  const old=book.issue(a,m);fs.renameSync(a,a+"-old");fs.mkdirSync(a);assert.throws(()=>book.lookup(a,old,m.capsule_id));
});
async function session(t,entry,root,enabled){
  const child=spawn(process.execPath,[entry],{env:{...process.env,CAPSULE_STATE:root,CAPSULE_OBSERVATION_RECEIPTS:enabled?"1":"0",CAPSULE_CACHE_GC:"0"},stdio:["pipe","pipe","pipe"]});
  t.after(()=>{child.stdin.end();child.kill();});
  const lines=createInterface({input:child.stdout}),pending=new Map();let id=0;
  lines.on("line",line=>{const r=JSON.parse(line);pending.get(r.id)?.(r.result);pending.delete(r.id);});
  const rpc=(method,params)=>new Promise((resolve,reject)=>{const i=++id;const tm=setTimeout(()=>reject(new Error("RPC timeout")),8000);pending.set(i,v=>{clearTimeout(tm);resolve(v);});child.stdin.write(JSON.stringify({jsonrpc:"2.0",id:i,method,params})+"\n");});
  const init=()=>rpc("initialize",{protocolVersion:"2025-03-26",capabilities:{}});
  const call=async(action,payload)=>{const r=await rpc("tools/call",{name:"capsule",arguments:{action,payload}});return {bad:r.isError,text:r.content[0].text};};
  await init();return {init,call};
}
test("actual full MCP opt-in file observation expires on initialize; default portable denies",async t=>{
  const {base,make}=dirs(t),state=make("state"),file=path.join(base,"report.txt");
  fs.writeFileSync(file,"routine report line neutral evidence\n".repeat(700)+"NEEDLE\n");
  const s=await session(t,server,state,true),reply=await s.call("file",{path:file,mode:"capsule",question:"NEEDLE"});
  assert.equal(reply.bad,false,reply.text);const first=JSON.parse(reply.text);assert.match(first.observation_id,/^ob1_/);
  const p={capsule_id:first.capsule_id,observation_id:first.observation_id,mode:"observation"};
  const got=await s.call("expand",p);assert.equal(got.bad,false,got.text);
  assert.equal(JSON.parse(got.text).sha256,H(fs.readFileSync(file)));await s.init();
  assert.equal((await s.call("expand",p)).bad,true);
  const s2=await session(t,portable,make("portable"),true);assert.equal((await s2.call("expand",p)).bad,true);
});
