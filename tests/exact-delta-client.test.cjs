"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {spawnSync}=require("node:child_process");
const {createExactDeltaReceiver,createExactDeltaSender,LIMITS}=require("../client/exact-delta.cjs");
const {createHash}=require("node:crypto");
const digest=s=>createHash("sha256").update(s).digest("hex");
const text=Array.from({length:200},(_,i)=>`line ${i}: ${digest(String(i)).slice(0,32)}\n`).join("");
function session(t,options={}){
  const scope=options.scope||Object.freeze({name:"synthetic scope"}),sources=["log","other"];
  let send=true,receive=true;
  const r=createExactDeltaReceiver({enabled:true,scope,sources,allow:p=>receive&&p.scope===scope});
  const s=createExactDeltaSender({enabled:true,scope,sources,allow:p=>send&&p.scope===scope,receiver:r});
  t.after(()=>s.close());
  const deliver=(value,base,label="log")=>{
    const d=s.prepare(label,value,base);
    // Actual serialized wire crosses the local host boundary. The paired
    // recipient verifies and decodes it rather than trusting a claimed hash.
    const wire=Buffer.from(d.wire,"utf8").toString("utf8");
    const receipt=r.receive(wire);
    assert.equal(receipt.sha256,digest(value));assert.equal(receipt.bytes,Buffer.byteLength(value));
    assert.equal(r.recover(receipt.id),value);assert.equal(s.acknowledge(receipt),d.id);
    return d;
  };
  return {r,s,scope,deliver,revokeSender:()=>send=false,revokeReceiver:()=>receive=false};
}
test("explicit local capability required; fake, wrong-scope and reused recipients rejected",t=>{
  const scope=Object.freeze({name:"real"});
  const shared={enabled:true,scope,sources:["log"],allow:()=>true};
  assert.throws(()=>createExactDeltaReceiver({...shared,enabled:false}),/opt-in/);
  assert.throws(()=>createExactDeltaSender({...shared,receiver:{receive(){}}}),/negotiated/);
  const r=createExactDeltaReceiver(shared);
  assert.throws(()=>r.receive("{}"),/unnegotiated/);
  assert.throws(()=>createExactDeltaSender({...shared,scope:Object.freeze({name:"real"}),receiver:r}),/negotiated/);
  assert.throws(()=>createExactDeltaSender({...shared,sources:["other"],receiver:r}),/negotiated/);
  const s=createExactDeltaSender({...shared,receiver:r});t.after(()=>s.close());
  assert.throws(()=>createExactDeltaSender({...shared,receiver:r}),/negotiated/);
});
for(const [name,initial,next,expected] of [
  ["unchanged large",text,text,"same"],
  ["unchanged short","tiny","tiny","full"],
  ["empty","","","full"],
  ["local edit",text,text.replace("line 100:","line one hundred:"),"delta"],
  ["disjoint sparse edits",text,text.replace("line 10:","left edit:").replace("line 180:","right edit:"),"delta"],
  ["insert",text,text.replace("line 40:","extra row\nline 40:"),"delta"],
  ["remove",text,text.replace(/line 99:[^\n]+\n/,""),"delta"],
  ["dense unrelated",text,text.replace(/[0-9a-f]/g,"X"),"dict"],
  ["full unrelated",text,Array.from({length:210},(_,i)=>digest("other"+i)).join("\n"),"full"],
  ["reordering",text,text.split("\n").reverse().join("\n"),null],
  ["repeated rows","repeated Türkçe\\ row\r\n".repeat(400),"repeated Türkçe\\ row\r\n".repeat(399)+"last","dict"],
  ["BOM CRLF multilingual","\ufeff"+text.replace(/\n/g,"\r\n"),"\ufeff"+text.replace("line 100:","Ö 😁 文:").replace(/\n/g,"\r\n"),"delta"],
  ["mixed EOL no final newline",text.replace(/\n/g,(_m,k)=>k%2?"\r":"\r\n").slice(0,-1),text.replace("line 30:","ö😀:").replace(/\n/g,(_m,k)=>k%2?"\r":"\r\n").slice(0,-1),null],
]){
  test(`verified exact versions: ${name}`,t=>{
    const x=session(t),a=x.deliver(initial),b=x.deliver(next,a.id);
    if(expected)assert.equal(b.route,expected,JSON.stringify({initial:a.route,changed:b.route}));
    assert.equal(x.r.recover(a.id),initial);
    const frame=JSON.parse(b.wire);assert.equal(frame.sha256,digest(next));
    const full=JSON.stringify({...frame,route:"full",text:next,base:undefined,p:undefined,d:undefined,seq:undefined});
    if(b.route!=="full")assert.ok(Buffer.byteLength(b.wire)+64<=Buffer.byteLength(full));
  });
}
test("dictionary selected on cold repeated text and exact recovery after external source change",t=>{
  const x=session(t),dir=fs.mkdtempSync(path.join(os.tmpdir(),"delta-source-")),file=path.join(dir,"sample");
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const old="\ufeff"+("repeat line\r\n".repeat(400));
  fs.writeFileSync(file,old);const a=x.deliver(fs.readFileSync(file,"utf8"));assert.equal(a.route,"dict");
  fs.writeFileSync(file,"replacement");assert.equal(x.r.recover(a.id),old);
});
test("unacknowledged, wrong-source and foreign baselines never select dependent frame",t=>{
  const x=session(t),y=session(t);
  const pending=x.s.prepare("log",text),receipt=x.r.receive(pending.wire);
  assert.equal(x.s.prepare("log",text,pending.id).route,"full");
  assert.throws(()=>x.s.acknowledge({...receipt}),/acknowledgement/);
  x.s.acknowledge(receipt);
  assert.throws(()=>x.s.acknowledge(receipt),/acknowledgement/);
  assert.equal(x.s.prepare("other",text,pending.id).route,"full");
  assert.equal(y.s.prepare("log",text,pending.id).route,"full");
  assert.throws(()=>y.r.receive(pending.wire),/unissued/);
  assert.throws(()=>y.s.acknowledge(receipt),/acknowledgement/);
});
test("corrupted, replayed, unissued and oversized packets fail closed",t=>{
  const x=session(t),a=x.deliver(text),b=x.s.prepare("log",text.replace("line 100:","edit:"),a.id);
  assert.equal(b.route,"delta");
  const bad=JSON.parse(b.wire);bad.p[0][2]+="!";
  assert.throws(()=>x.r.receive(JSON.stringify(bad)),/changed delivery/);
  assert.throws(()=>x.r.receive("x".repeat(LIMITS.wireChars+1)),/bound/);
  assert.throws(()=>x.r.receive("{"),/malformed/);
  assert.throws(()=>x.s.acknowledge({id:b.id,sha256:bad.sha256}),/acknowledgement/);
  const receipt=x.r.receive(b.wire);assert.throws(()=>x.r.receive(b.wire),/stale/);
  x.s.acknowledge(receipt);assert.throws(()=>x.r.receive(b.wire),/stale/);
});
test("receiver/sender revocation invalidates lease, no recovery or baseline reuse",t=>{
  const x=session(t),a=x.deliver(text),b=x.s.prepare("log",text,a.id);
  x.revokeReceiver();assert.throws(()=>x.r.receive(b.wire),/withheld/);
  assert.throws(()=>x.r.recover(a.id),/unnegotiated/);assert.throws(()=>x.s.prepare("log",text),/closed/);
  const y=session(t),c=y.deliver(text);y.revokeSender();
  assert.throws(()=>y.r.recover(c.id),/withheld/);
});
test("caps evict stale records/pending; new epoch cannot use old receipt",t=>{
  const x=session(t),a=x.deliver(text);
  for(let i=0;i<12;i++)x.deliver(text+"x".repeat(i+1));
  assert.ok(x.s.inspect().sender.records<=LIMITS.entries);
  assert.ok(x.s.inspect().sender.bytes<=LIMITS.retainedBytes);
  assert.throws(()=>x.r.recover(a.id),/unavailable/);
  assert.equal(x.s.prepare("log",text,a.id).route,"full");
  const p=x.s.prepare("log",text);
  for(let i=0;i<12;i++)x.s.prepare("other",text+"x".repeat(i+1));
  assert.ok(x.s.inspect().pending<=LIMITS.pending);
  assert.throws(()=>x.r.receive(p.wire),/stale/);
  x.s.close();
  const y=session(t,{scope:x.scope});assert.throws(()=>y.r.receive(p.wire),/unissued/);
  assert.equal(y.s.prepare("log",text,a.id).route,"full");
});
test("oversize, malformed UTF8, NUL, unapproved labels and reentrant callbacks refused",t=>{
  const x=session(t);
  for(const value of ["\ud800","bad\0value","a".repeat(LIMITS.textBytes+1),Buffer.from([255])]){
    assert.throws(()=>x.s.prepare("log",value),/unsupported/);
  }
  assert.throws(()=>x.s.prepare("../path",text),/label/);
  let s;
  const scope=Object.freeze({}),sources=["log"],r=createExactDeltaReceiver({enabled:true,scope,sources,allow:()=>true});
  s=createExactDeltaSender({enabled:true,scope,sources,receiver:r,allow:()=>{s.prepare("log","unexpected");return true;}});
  t.after(()=>s.close());assert.throws(()=>s.prepare("log",text),/withheld/);
});
test("absolute lease expiry refuses old packets without real-time waiting",()=>{
  // Replace only the performance export in a fresh synthetic child before
  // importing the module. No production clock injection or mutable lease API.
  const cmd=`const p=require('node:perf_hooks').performance;
  let now=0;Object.defineProperty(p,'now',{value:()=>now});
  const assert=require('node:assert/strict');
  const {createExactDeltaReceiver,createExactDeltaSender,LIMITS}=require(process.argv[1]);
  const opt={enabled:true,scope:Object.freeze({}),sources:['log'],allow:()=>true};
  const r=createExactDeltaReceiver(opt),s=createExactDeltaSender({...opt,receiver:r});
  const a=s.prepare('log','exact value');now=LIMITS.leaseMs;
  assert.throws(()=>r.receive(a.wire),/expired/);assert.throws(()=>s.inspect(),/closed/);`;
  const result=spawnSync(process.execPath,["-e",cmd,require.resolve("../client/exact-delta.cjs")],{encoding:"utf8",timeout:10000});
  assert.equal(result.status,0,result.stderr);
});
