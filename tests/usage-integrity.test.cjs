"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path=require("node:path");
const dir = fs.mkdtempSync(path.join(os.tmpdir(),"capsule-usage-"));
process.env.CAPSULE_STATE=dir;
test.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}));
const core=require("../mcp/core.cjs"), compat=require("../mcp/compat.cjs");
const storage=require("../mcp/storage.cjs"), usage=require("../mcp/usage.cjs");
const unified=require("../mcp/unified.cjs"), view=require("../mcp/evidence-view.cjs");
const raw="# stdout\n"+Array.from({length:1300},(_,i)=>"record "+i+" · İstanbul").join("\n")+"\n# stderr\n";
test("stored scans count output only and never mutate previous observations",()=>{
  const file=path.join(dir,"ledger.json");
  const old=JSON.stringify({events:[{operation:"capsule:discover:result",captured_chars:67072289,emitted_chars:11465,at:new Date().toISOString()}]});
  fs.writeFileSync(file,old);
  const s=core.exposureLedger().response;
  assert.equal(s.net.chars,-11465);
  assert.equal(s.avoided.chars,0);
  assert.equal(core.exposureLedger({measurement:"signed-v2"}).response.total.net_chars,-11465);
  assert.equal(fs.readFileSync(file,"utf8"),old);
  assert.equal(compat.discover({path:dir}).capturedChars,0);
});
test("a session has one opaque identity, a correlated delivery and a price at observation time",()=>{
  const runtime=usage.snapshot({model:"gpt-6.3-astra",model_source:"host",reasoning_effort:"high"},
    {usage:{input_tokens:10,cached_input_tokens:10}});
  usage.begin("my private id","codex",runtime,()=>{
    compat.recordHistory({command:"rg",raw_chars:20200,emitted_chars:200,exit_code:1});
    core.recordExposure("capsule:run:compressed",20200,200);
    core.recordExposure("capsule:run:passthrough",0,1200,{unknown_baseline:true});
    const current=core.exposureLedger({current_session:true}).response;
    assert.equal(current.net.chars,20000);
    assert.equal(current.accounting.unknown_baselines,1);
    assert.equal(current.accounting.by_model[runtime.model].estimated_usd,0.002);
    const g=compat.gain({current_session:true}).response;
    assert.equal(g.quality.no_matches,1);assert.equal(g.quality.failed_commands,0);
    const a=storage.readJson(path.join(dir,"ledger.json")).events[1];
    const b=storage.readJson(path.join(dir,"compat/history.json")).events[0];
    assert.equal(a.delivery_id,b.delivery_id);assert.equal(a.session_id,b.session_id);
    assert.notEqual(a.session_id,"my private id");
  });
  usage.begin("other","codex",null,()=>assert.equal(core.exposureLedger({current_session:true}).response.events,0));
});
test("atomic replacement survives transient EPERM and cleans failed temporary files",()=>{
  const f=path.join(dir,"atomic.json"),rename=fs.renameSync;
  let calls=0;
  try {
    fs.renameSync=(a,b)=>{ if(++calls<3)throw Object.assign(Error(),{code:"EPERM"});return rename(a,b); };
    storage.writeJsonAtomic(f,{ok:true});assert.equal(calls,3);
    fs.renameSync=()=>{throw Object.assign(Error(),{code:"ENOSPC"})};
    assert.throws(()=>storage.writeJsonAtomic(f,{ok:false}),{code:"ENOSPC"});
    assert.equal(storage.readJson(f).ok,true);
    assert.equal(fs.readdirSync(dir).some(name=>name.endsWith(".tmp")),false);
  }finally{fs.renameSync=rename}
});
test("a lock being released may briefly deny creation and inspection on Windows",()=>{
  const file=path.join(dir,"contended.json"), lock=file+".write-lock";
  const mkdir=fs.mkdirSync, stat=fs.lstatSync;
  mkdir(lock);
  let creates=0, probes=0, updates=0;
  const busy=()=>Object.assign(new Error("pending release"),{code:"EPERM"});
  try {
    fs.mkdirSync=(name,...args)=>{
      if(name===lock && ++creates===1)throw busy();
      return mkdir(name,...args);
    };
    fs.lstatSync=(name,...args)=>{
      if(name===lock){
        if(++probes===1)throw busy();
        fs.rmdirSync(lock);
      }
      return stat(name,...args);
    };
    storage.withLock(file,()=>updates++);
  } finally { fs.mkdirSync=mkdir;fs.lstatSync=stat; }
  assert.equal(probes,2);
  assert.equal(updates,1);
  assert.equal(fs.existsSync(lock),false);
});
test("parallel processes append without erasing each other's rows",async()=>{
  const script='const c=require("../mcp/core.cjs");for(let i=0;i<10;i++)c.recordExposure("worker",5,1);';
  await Promise.all(Array.from({length:5},()=>new Promise((ok,fail)=>{
    require("node:child_process").execFile(process.execPath,["-e",script],{cwd:__dirname,
      env:{...process.env,CAPSULE_STATE:dir}},e=>e?fail(e):ok());
  })));
  assert.equal(core.exposureLedger().response.by_operation.worker.calls,50);
});
test("preserve diagnostics, exact query matches and nonzero stderr, including long source lines",()=>{
  const src=raw.replace("record 1002","ERROR actual").replace("record 887","warning Türkiye").replace("record 1008","NEEDLE!");
  const v=view.preview(src,{query:"NEEDLE!"},{exit_code:0},"listing");
  for (const s of ["ERROR actual","warning Türkiye","NEEDLE!"]) assert.ok(v.output.includes(s));
  assert.equal(view.preview(src,{require_full:true},{exit_code:0},"listing"),null);
  assert.equal(view.preview(src,{query:"not_present"},{exit_code:0},"listing"),null);
  assert.equal(view.preview(src,{}, {exit_code:1},"generic"),null);
  const huge="z".repeat(15000)+" başarısız "+"x".repeat(2400);
  const v2=view.preview(src.replace("record 910",huge)+"no access to folder\n",{},{exit_code:1},"listing");
  assert.ok(v2.output.includes("başarısız"));assert.ok(v2.output.includes("no access to folder"));
  assert.ok(v2.preview.partial_lines.length);
  assert.equal(view.preview(src+"stderr".repeat(5000),{},{exit_code:1},"listing"),null);
});
test("targeted UTF-8 recovery and explicit ranges preserve content across sessions",()=>{
  const src=raw.replace("record 570","İĞÜ 💡");
  const cap=core.saveCapsule({text:src,kind:"test",source:"local",maxChars:800}).response.capsule_id;
  const hit=core.expandAnchor({capsule_id:cap,query:"💡",before:1,after:1}).response;
  assert.ok(hit.excerpt.includes("İĞÜ 💡"));assert.equal(hit.match_line,572);
  assert.equal(core.expandAnchor({capsule_id:cap,query:"absent"}).response.matched,false);
  assert.equal(core.loadCapsule(cap).text,src);
  const f=path.join(dir,"text.txt");fs.writeFileSync(f,src);
  const read=()=>core.smartFile({path:f,question:"İĞÜ",max_chars:900});
  usage.begin("one","t3",null,()=>{read();assert.equal(read().route,"file-replay")});
  usage.begin("two","t3",null,()=>assert.notEqual(read().route,"file-replay"));
});
test("captured commands do not inherit the Node test worker protocol",()=>{
  const prior=process.env.NODE_TEST_CONTEXT;
  process.env.NODE_TEST_CONTEXT="child-v8";
  try {
    const result=unified.runCommand({command:process.execPath,args:["-e","console.log(process.env.NODE_TEST_CONTEXT || 'standalone')"]});
    assert.match(core.renderOperation(result),/standalone/);
    assert.equal(process.env.NODE_TEST_CONTEXT,"child-v8");
  } finally {
    if(prior===undefined)delete process.env.NODE_TEST_CONTEXT;
    else process.env.NODE_TEST_CONTEXT=prior;
  }
});
test("invalid command bytes cannot silently enter an exact UTF-8 archive",()=>{
  assert.throws(()=>unified.runCommand({command:process.execPath,args:["-e","process.stdout.write(Buffer.from([255]))"]}),
    {code:"CAPSULE_COMMAND_ALREADY_RAN_INVALID_UTF8"});
});
