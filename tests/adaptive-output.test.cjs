"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const {spawn} = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {createHash} = require("node:crypto");
const {createInterface} = require("node:readline");
const {once} = require("node:events");
const {createAdaptiveOutput} = require("../mcp/adaptive-output.cjs");
const root = path.resolve(__dirname,"..");
const H = v => createHash("sha256").update(v).digest("hex");
const body = async (r) => {
  const msg=(await r).result; assert.equal(msg.isError,false,msg.content[0].text);
  try { return JSON.parse(msg.content[0].text); } catch { return msg.content[0].text; }
};
const err = async (r,code) => { const m=(await r).result; assert.equal(m.isError,true);
  assert.match(m.content[0].text,new RegExp(code)); };
const log = (v=1, count=100) => Array.from({length:count}, (_,i)=>`progress batch ${i} value ${v}\n`).join("");
const source = (project, text, code=0) => {
  fs.writeFileSync(path.join(project,"log.txt"),text);
  fs.writeFileSync(path.join(project,"code"),String(code));
};
async function start(t, enabled=true) {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"adaptive-contract-"));
  const cwd=path.join(temp,"project"); fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(cwd,"read.cjs"),"const f=require('node:fs');f.appendFileSync('calls.txt','x');process.stdout.write(f.readFileSync('log.txt')); process.exitCode=+f.readFileSync('code','utf8');");
  source(cwd,log());
  // Run the server outside the replaceable workspace so Windows does not lock
  // that directory as a process cwd. Every actual command passes its own cwd.
  const child=spawn(process.execPath,["--no-warnings",path.join(root,"mcp/server.cjs")],{cwd:temp, stdio:["pipe","pipe","ignore"],env:{
    PATH:process.env.PATH,SystemRoot:process.env.SystemRoot || "",HOME:temp,USERPROFILE:temp,TMPDIR:temp,
    CODEX_HOME:path.join(temp,"codex"),CAPSULE_STATE:path.join(temp,"state"),CAPSULE_ADAPTIVE_OUTPUT:enabled?"1":"0"
  }});
  const lines=createInterface({input:child.stdout}), iter=lines[Symbol.asyncIterator]();
  t.after(async()=>{const done=once(child,"close"); child.stdin.end(); await done; lines.close(); fs.rmSync(temp,{recursive:true,force:true});});
  let n=0;
  async function rpc(method,params) {
    child.stdin.write(JSON.stringify({jsonrpc:"2.0",id:++n,method,params})+"\n");
    const item=await iter.next(); assert.equal(item.done,false);
    const ret=JSON.parse(item.value); assert.equal(ret.id,n); return ret;
  }
  const init=()=>rpc("initialize",{protocolVersion:"2025-03-26",capabilities:{}});
  await init();
  const call=(action,payload)=>rpc("tools/call",{name:"capsule",arguments:{action,payload}});
  const open=async()=> (await body(call("adaptive",{operation:"open",cwd}))).scope;
  const run=(scope, extra={})=>call("run",{command:process.execPath,args:["read.cjs"],cwd,...(scope?{adaptive_scope:scope}:{}),...extra});
  const expand=(scope,id,start=0,len=8192)=>call("expand",{capsule_id:id,mode:"exact",offset_bytes:start,max_bytes:len,...(scope?{adaptive_scope:scope}:{})});
  return {cwd,temp,call,init,open,run,expand};
}
test("real full MCP: counted union, delayed exact recovery and one bounded future literal, no command rerun",async t=>{
  const x=await start(t), s=await x.open(); assert.match(s,/^[0-9a-f]{32}$/);
  const first=await body(x.run(s)); assert.equal(first.route,"compressed");
  const original=Buffer.from("# stdout\n"+log()+"\n# stderr\n");
  const half=Math.ceil(original.length/2);
  for(const [off,len] of [[0,250],[0,250],[250,half-251]]) {
    const p=await body(x.expand(s,first.capsule_id,off,len));
    assert.deepEqual(Buffer.from(p.data_base64,"base64"),original.subarray(off,off+len));
  }
  assert.equal((await body(x.run(s))).route,"compressed"); // half - 1 unique bytes
  source(x.cwd,log(2)); // expand must return the previous bytes
  const p=await body(x.expand(s,first.capsule_id,half-1,original.length-half+1));
  assert.deepEqual(Buffer.from(p.data_base64,"base64"),original.subarray(half-1));
  const next=await body(x.run(s));
  assert.equal(next.route,"adaptive-full"); assert.equal(next.exit_code,0);
  assert.equal(next.output,"# stdout\n"+log(2)+"\n# stderr\n");
  assert.notEqual(next.capsule_id,first.capsule_id);
  await body(x.expand(s,next.capsule_id)); // reading an already literal result does not train
  assert.equal(fs.readFileSync(path.join(x.cwd,"calls.txt"),"utf8"),"xxx");
  assert.equal((await body(x.run(s))).route,"compressed"); // one-shot
  const raw=await body(x.expand(undefined,next.capsule_id)); // unmodified ordinary exact API
  assert.deepEqual(Buffer.from(raw.data_base64,"base64"),Buffer.from(next.output));
});
test("actual MCP: records private to scope, wrong workspace and invalid scope reject before command",async t=>{
  const x=await start(t), a=await x.open(), b=await x.open();
  const first=await body(x.run(a));
  await err(x.expand(b,first.capsule_id),"CAPSULE_ADAPTIVE_SCOPE");
  await body(x.expand(a,first.capsule_id));
  source(x.cwd,log(3));
  assert.equal((await body(x.run(b))).route,"compressed");
  const marker=path.join(x.temp,"never-written");
  const args=["-e","require('node:fs').writeFileSync(process.argv[1], 'incorrect')",marker];
  await err(x.run("0".repeat(32),{args}),"CAPSULE_ADAPTIVE_SCOPE");
  await err(x.run(a,{cwd:x.temp,args}),"CAPSULE_ADAPTIVE_SCOPE");
  assert.equal(fs.existsSync(marker),false);
  assert.equal((await body(x.run(a))).route,"adaptive-full");
  await body(x.call("adaptive",{operation:"close",scope:a}));
  await err(x.run(a),"CAPSULE_ADAPTIVE_SCOPE");
});
test("actual MCP: query/key change, ordinary and failed reads cannot train; attach/init/reset revoke",async t=>{
  const x=await start(t), s=await x.open(), a=await body(x.run(s));
  await err(x.expand(s,a.capsule_id,99999),"CAPSULE_EXACT_RANGE");
  await body(x.expand(null,a.capsule_id));
  assert.equal((await body(x.run(s))).route,"compressed");
  await body(x.expand(s,a.capsule_id)); source(x.cwd,log(8));
  assert.notEqual((await body(x.run(s,{query:"progress"}))).route,"adaptive-full");
  await body(x.call("adaptive",{operation:"reset",scope:s}));
  assert.equal((await body(x.run(s))).route,"compressed");
  await x.init(); await err(x.run(s),"CAPSULE_ADAPTIVE_SCOPE");
});
test("actual MCP: secrets, structured output, assigned max_chars, control data, failures and >16KiB never widened",async t=>{
  const x=await start(t);
  const cases=[
    {val:log(4)+"password=secret-only-fixture\n", check:r=>!JSON.stringify(r).includes("secret-only-fixture")},
    {val:JSON.stringify(Array.from({length:150},()=>({v:"safe"})))},
    {val:log()+"\x01"}, {val:log(4,1050)},{val:log(),code:11},
    {val:log(4),opts:{max_chars:1200,passthrough_chars:0},initial:log(7,35)}
  ];
  for(const {val,code=0,opts={},check,initial=log()} of cases) {
    source(x.cwd,initial); const s=await x.open(), a=await body(x.run(s,opts));
    await body(x.expand(s,a.capsule_id)); source(x.cwd,val,code);
    const r=await body(x.run(s,opts)); assert.notEqual(r.route,"adaptive-full");
    if (check) assert.ok(check(r));
  }
});
test("actual MCP: equivalent receipt from different command cannot credit either key; stale workspace aborts",async t=>{
  const x=await start(t), s=await x.open(), first=await body(x.run(s));
  const alias=await body(x.run(s,{args:["read.cjs","other"]}));
  assert.equal(alias.capsule_id,first.capsule_id); await body(x.expand(s,first.capsule_id));
  source(x.cwd,log(8)); assert.notEqual((await body(x.run(s))).route,"adaptive-full");
  fs.renameSync(x.cwd,x.cwd+".old"); fs.mkdirSync(x.cwd);
  await err(x.run(s),"CAPSULE_ADAPTIVE_SCOPE");
});
test("default is unchanged; scope actions and scoped commands refuse when disabled",async t=>{
  const x=await start(t,false), r=await body(x.run(null)); assert.equal(r.route,"compressed");
  await err(x.call("adaptive",{operation:"open",cwd:x.cwd}),"CAPSULE_ADAPTIVE_DISABLED");
  await err(x.run("0".repeat(32)),"CAPSULE_ADAPTIVE_DISABLED");
});
test("cap live scopes at sixteen, absolute expiration and clear without real-time waiting",()=>{
  let time=0; const ctl=createAdaptiveOutput({CAPSULE_ADAPTIVE_OUTPUT:"1"},()=>time);
  const open=()=>ctl.invoke({action:"adaptive",operation:"open",cwd:process.cwd()});
  const s=open().response.scope;
  for (let i=1;i<16;i++) open();
  assert.throws(open,{code:"CAPSULE_ADAPTIVE_LIMIT"});
  time=900000;
  assert.throws(()=>ctl.invoke({action:"adaptive",operation:"close",scope:s}),{code:"CAPSULE_ADAPTIVE_SCOPE"});
  const b=open().response.scope; ctl.clear();
  assert.throws(()=>ctl.invoke({action:"adaptive",operation:"close",scope:b}),{code:"CAPSULE_ADAPTIVE_SCOPE"});
});
test("bounded receipt/FIFO and fragmented-coverage caps never fabricate a grant",()=>{
  const ctl=createAdaptiveOutput({CAPSULE_ADAPTIVE_OUTPUT:"1"});
  const cwd=process.cwd(), s=ctl.invoke({action:"adaptive",operation:"open",cwd}).response.scope;
  const compact={route:"compressed",profile:"generic"};
  const raw=i=>("ordinary output "+String(i)+"\n").repeat(300);
  const receipt=i=>"cap_"+H(raw(i)).slice(0,16);
  const a=(i)=>(args,observer)=>observer({id:receipt(i),raw:raw(i),sha:H(raw(i)),compact,redacted:v=>v,actualProfile:"generic",
    operation:{route:"compressed",response:{exit_code:0,capsule_id:receipt(i)}}});
  const run=(i)=>ctl.invoke({action:"run",command:"demo",cwd,adaptive_scope:s},a(i));
  const read=(i,start,end)=>ctl.invoke({action:"expand",adaptive_scope:s,capsule_id:receipt(i),mode:"exact"},
    null,()=>({response:{offset_bytes:start,end_offset_bytes:end,sha256:H(raw(i)),size_bytes:Buffer.byteLength(raw(i)),capsule_id:receipt(i)}}));
  run(0); for(let j=0;j<33;j++) read(0,j*2,j*2+1);
  read(0,0,Buffer.byteLength(raw(0))); assert.equal(run(1).route,"compressed");
  for(let i=2;i<34;i++) run(i);
  assert.throws(()=>read(0,0,1),{code:"CAPSULE_ADAPTIVE_SCOPE"});
});

test("ordinary verified full line read trains without Base64; truncated or partial line views do not",async t=>{
  const x=await start(t), s=await x.open(), a=await body(x.run(s));
  const line=(extra)=>body(x.call("expand",{adaptive_scope:s,capsule_id:a.capsule_id,start_line:1,end_line:1000000,...extra}));
  assert.equal((await line({max_chars:410})).truncated,true);
  assert.equal((await body(x.run(s))).route,"compressed");
  assert.equal((await line({end_line:3})).truncated,false);
  assert.equal((await body(x.run(s))).route,"compressed");
  assert.equal((await line({max_chars:12000})).truncated,false);
  source(x.cwd,log(5)); assert.equal((await body(x.run(s))).route,"adaptive-full");
});
