"use strict";
const {test,after}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"capsule-daily-"));
process.env.CAPSULE_STATE=root;
after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:5}));
const core=require("../mcp/core.cjs"),daily=require("../mcp/daily.cjs");
const usage=require("../mcp/usage.cjs"),compat=require("../mcp/compat.cjs");
const delivery=require("../mcp/delivery.cjs"),cost=require("../mcp/token-cost.cjs");
const shared=Array.from({length:38},(_,i)=>"istanbul ŞĞ satır "+i+" · a long line used for a test fixture").join("\n");
function put(raw,scope={}){
  const id=core.saveCapsule({kind:"command",text:raw,source:"test"}).response.capsule_id;
  return {id,out:daily.compact({raw,view:raw,id,session:"test",host:"codex",cwd:root,...scope})};
}
test("literal output requests survive, including profiling flags but not names in paths and searches",()=>{
  for(const s of ["rg 'profile|user' src","cat scripts/profile.js","Get-Content C:\\apps\\profile\\a","rg 'duration:' css"])assert.equal(daily.literal(s),false);
  for(const s of ["Measure-Command { get }","myapp --profile=perf","npm run benchmark","time ls"])assert.equal(daily.literal(s),true);
  assert.equal(daily.literal("cat x","full output"),true);
  assert.equal(daily.literal("cat x","tam çıktıyı göster"),true);
});
test("only previously visible exact rows are referenced, and session, project, host and missing archives isolate reads",()=>{
  const old=put("start\n"+shared+"\nERROR before");
  const text="next\n"+shared+"\nERROR after\nexit 2";
  for(const scope of [{session:"other"},{host:"claude"},{cwd:"elsewhere"}])assert.equal(put(text,scope).out,text);
  const result=put(text);
  assert.ok(result.out.includes(old.id+" lines 2-39"));
  assert.match(result.out,/ERROR after\nexit 2/);
  const a=core.expandAnchor({capsule_id:old.id,start_line:2,end_line:39,max_chars:12000});
  assert.ok(a.response.excerpt.includes("ŞĞ satır 37"));
  assert.equal(core.loadCapsule(result.id).text,text);
  fs.unlinkSync(path.join(root,"capsules",old.id+".txt.gz"));
  assert.equal(put("fresh\n"+shared).out,"fresh\n"+shared);
});
test("daily never shortens damaged or secret input and flags partial source",()=>{
  for(const s of ["API_TOKEN=unsafe-value\n"+shared,shared+"\n…102 tokens truncated…",shared+"\u0000"]){
    assert.equal(put(s).out,s);
  }
  const op=require("../mcp/unified.cjs").runCommand({command:process.execPath,args:["-e","console.log('…999 tokens truncated…')"]});
  assert.equal(op.response.source_incomplete,true);
  assert.equal(op.response.exact_expand,false);
  assert.ok(core.loadCapsule(op.response.capsule_id).text.includes("truncated"));
});
test("numbers, Unicode and path groups are reversible with no diagnostic hidden",()=>{
  const file="src/examples/long/path/to/project/file.vue";
  const lines=Array.from({length:32},(_,i)=>file+":"+(i+1)+":文字 "+i);
  lines.push(file+":34:warning problem");
  const grouped=daily.paths(lines.join("\n")).split("\n");
  assert.equal(grouped.shift(),"@@1="+file);
  assert.equal(grouped.at(-1),lines.at(-1));
  assert.deepEqual(grouped.map(s=>s.replace("@@1",file)),lines);
  const numbered=lines.map((s,i)=>(i+1)+" "+s);
  const result=daily.ranges(numbered.join("\n")).split("\n");
  assert.equal(result.shift(),'⟦lines 1..32 " "⟧');
  assert.deepEqual(result.slice(0,32),lines.slice(0,32));
  assert.equal(result.at(-1),numbered.at(-1));
  assert.equal(cost.cheaper("short",shared),false);
});
test("provider usage is request scoped, deduplicated and distinct from avoided context",()=>{
  const input_usage=usage.inputUsage({response_id:"once",usage:{input_tokens:4000,input_tokens_details:{cached_tokens:3800}}});
  const r={input_usage,raw_chars:100,emitted_chars:2};
  const report=usage.report([r,r],"raw_chars",{});
  assert.deepEqual(report.observed_input_tokens,{requests:1,total:4000,cached:3800,uncached:200});
  const projected=usage.report([],"raw_chars",{},[{...r,source:"hook",delivery_state:"proposed"}]);
  assert.deepEqual(projected.observed_input_tokens,report.observed_input_tokens);
  assert.equal(projected.transport.unconfirmed_hooks,1);
  assert.deepEqual(Object.keys(projected.by_model),[]);
  assert.equal(usage.inputUsage({response_id:"a",usage:{input_tokens:1}}),null);
  assert.equal(usage.inputUsage({response_id:"a",usage:{input_tokens:1,cached_input_tokens:2}}),null);
  assert.equal(usage.inputUsage({request_id:"b",usage:{input_tokens:30,cache_creation_input_tokens:5,cache_read_input_tokens:100}}).total,135);
  assert.equal(usage.inputUsage({request_id:"c",usageMetadata:{promptTokenCount:45,cachedContentTokenCount:23}}).uncached,22);
});
test("a proposed hook never earns savings without an exact independent receipt",()=>{
  function record(id){
    compat.recordHistory({source:"hook",command:"Bash",route:"compressed",raw_chars:shared.length,emitted_chars:5,
      receipt:delivery.hookEvidence({tool_use_id:id},shared,"shown")});
  }
  const proof=[{id:"1",text:"shown"}];
  usage.begin("daily-hook","claude",null,()=>{
    record("1");record("2");
    assert.equal(compat.gain({current_session:true}).response.calls,0);
    assert.equal(compat.reconcileHook([{id:"1",text:"other"}]),false);
  });
  usage.begin("another","claude",null,()=>assert.equal(compat.reconcileHook(proof),false));
  usage.begin("daily-hook","claude",null,()=>{
    assert.equal(compat.reconcileHook([...proof,{id:"2",text:shared}]),true);
    assert.equal(compat.reconcileHook(proof),false);
    const gain=compat.gain({current_session:true}).response;
    assert.equal(gain.calls,2);
    assert.equal(gain.avoided.chars,shared.length-5);
    assert.equal(gain.verification.observed_raw,1);
  });
});
test("MCP delivery IDs cannot be acknowledged by another thread or with different bytes",()=>{
  const file=path.join(root,"ledger.json");
  let proof;
  usage.begin("alpha","t3",null,()=>{
    const image=data=>delivery.outgoing([{type:"image",mimeType:"image/png",data}]).output_hash;
    assert.notEqual(image("YWJj"),image("ZGVm"));
    const deliveryMeta=delivery.outgoing([{type:"text",text:"hello"}]);
    core.recordExposure("capsule:run",40,5,deliveryMeta);
    proof={...deliveryMeta,delivery_id:usage.fields().delivery_id};
    assert.equal(delivery.acknowledge(file,{...proof,output_hash:"other"}),false);
  });
  usage.begin("beta","t3",null,()=>assert.equal(delivery.acknowledge(file,proof),false));
  usage.begin("alpha","t3",null,()=>assert.equal(delivery.acknowledge(file,proof),true));
});
test("a transcript must belong to the supplied conversation",()=>{
  const file=path.join(root,"examples.jsonl");
  fs.writeFileSync(file,[
    {type:"session_meta",payload:{id:"right",description:"x".repeat(300000)}},
    {type:"response_item",payload:{type:"function_call_output",call_id:"x",output:"confirmed"}},
    {sessionId:"claude-a",message:{content:[{type:"tool_result",tool_use_id:"y",content:"seen"}]}}
  ].map(x=>JSON.stringify(x)).join("\n"));
  assert.deepEqual(delivery.transcript(file,"other"),[]);
  assert.deepEqual(delivery.transcript(file,"right"),[{id:"x",text:"confirmed"}]);
  assert.deepEqual(delivery.transcript(file,"claude-a"),[{id:"y",text:"seen"}]);
});
test("plain response retains every field and the exact output, including separators",()=>{
  const response={route:"compressed",exit_code:0,preview:{lines:9,omitted:2},output:"\r\nCapsule {}\nİ\"\\\n"};
  const wire=daily.plain(response),split=wire.indexOf("\n");
  assert.deepEqual({...JSON.parse(wire.slice(8,split)),output:wire.slice(split+1)},response);
  const data=Array.from({length:25},(_,i)=>(i+1)+":00:02").join("\n");
  assert.equal(daily.ranges(data),data);
});
test("recovered volume excludes summaries and other continuity controls",()=>{
  const rows=["continuity","expand","continuity"].map((op,i)=>({
    operation:"capsule:"+op+":result",raw_chars:0,emitted_chars:12,recovery:i===2}));
  assert.equal(usage.report(rows,"raw_chars",{}).transport.recovery_chars,24);
});
test("a poll after restart retains new progress and protected rows",()=>{
  const params={session:"poll",cwd:root,host:"t3"};
  const head=put("status pending\n"+shared+"\nWARN retry",params);
  delete require.cache[require.resolve("../mcp/daily.cjs")];
  const raw="status running\n"+shared+"\nWARN retry\nnew progress\nexit 0";
  const id=core.saveCapsule({kind:"command",text:raw,source:"poll"}).response.capsule_id;
  const next=require("../mcp/daily.cjs").compact({...params,id,raw,view:raw});
  assert.ok(next.includes(head.id));
  assert.ok(next.endsWith("WARN retry\nnew progress\nexit 0"));
  assert.ok(next.startsWith("status running"));
});
