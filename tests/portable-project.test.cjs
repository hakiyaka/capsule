"use strict";

const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),crypto=require("node:crypto");
const {spawnSync,spawn}=require("node:child_process");
const {createInterface}=require("node:readline");
const {createIndex,LIMITS}=require("../mcp/project-index.cjs");
const {projectBackend}=require("../mcp/portable-project-server.cjs");
const server=path.resolve(__dirname,"../mcp/portable-project-server.cjs");
const standard=path.resolve(__dirname,"../mcp/portable-server.cjs");

function fixture(t) {
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"project corpus ")));
  t.after(()=>fs.rmSync(root,{force:true,recursive:true,maxRetries:3}));
  return root;
}
const save=(dir,file,data)=>{const dest=path.join(dir,file); fs.mkdirSync(path.dirname(dest),{recursive:true}); fs.writeFileSync(dest,data);return dest;};
const args=(root,...pairs)=>["--project",root,...pairs.flatMap(([label,relative])=>["--source",label,relative])];
const init={jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"project-test",version:"1"}}};
const call=(id,action,payload={})=>({jsonrpc:"2.0",id,method:"tools/call",params:{name:"capsule",arguments:{action,payload}}});
const payload=m=>JSON.parse(m.result.content[0].text);
const env=root=>({HOME:root,USERPROFILE:root,PATH:process.env.PATH,...(process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{})});
function launch(root,binding,requests,entry=server) {
  const p=spawnSync(process.execPath,[entry,...binding],{cwd:root,env:env(root),encoding:"utf8",timeout:10000,
    input:[init,...requests].map(v=>JSON.stringify(v)+"\n").join("")});
  if (p.error) throw p.error;
  return {status:p.status,stderr:p.stderr,stdout:p.stdout,replies:()=>p.stdout.trim().split("\n").filter(Boolean).map(JSON.parse)};
}

test("ranked cross-source selection returns exact original offsets despite Unicode normalization",t=>{
  const root=fixture(t), utf="\uFEFF😀 start\r\nCafe\u0301\tMÜŞTERİ kayıt: 42\r\n末尾\r\n";
  save(root,"docs/yes.md",utf); save(root,"no.md","customer yalnız kayıtı");
  save(root,"distant.md","CAFÉ "+"x".repeat(190)+" MÜŞTERİ saved\n");
  const s=createIndex(args(root,["Z","distant.md"],["A","docs/yes.md"],["B","no.md"]));
  const r=s.run({operation:"search",query:"CAFÉ MÜŞTERİ"});
  assert.deepEqual(r.hits.map(x=>x.label),["A","Z"]);
  assert.ok(r.hits[0].text.includes("Cafe\u0301\tMÜŞTERİ"));
  assert.equal(Array.from(utf).slice(r.hits[0].offset,r.hits[0].offset+Array.from(r.hits[0].text).length).join(""),r.hits[0].text);
  assert.ok(r.hits[1].match_end>r.hits[1].offset+Array.from(r.hits[1].text).length);
  assert.equal(s.run({operation:"search",query:"CAFÉ",label:"B"}).hits.length,0);
  assert.equal(s.run({operation:"search",query:"CAFÉ MÜŞTERİ",limit:1}).hits.length,1);
  assert.equal(s.run({operation:"search",query:"notthere"}).hits.length,0);
  const receipt=s.run({operation:"list"}).sources.find(x=>x.label==="A");
  assert.equal(receipt.bytes,Buffer.byteLength(utf));
  assert.equal(receipt.sha256,crypto.createHash("sha256").update(utf).digest("hex"));
  assert.equal(s.run({operation:"read",ref:receipt.ref,offset:receipt.code_points}).next_offset,null);
  assert.ok(!JSON.stringify(receipt).includes("yes.md"));
});

test("multi-source ties, exact word boundaries, overlap, UTF16/code-point conversion and stable bounds",t=>{
  const root=fixture(t),base=("🚀 ".repeat(240)+" edgeword nextword ").padEnd(4096,"!");
  save(root,"b.txt",base);save(root,"a.txt",base);
  const s=createIndex(args(root,["b","b.txt"],["a","a.txt"]));
  const hits=s.run({operation:"search",query:"edgeword nextword"}).hits;
  assert.deepEqual(hits.map(h=>h.label),["a","b"]); // don't double-count the overlap
  for(const h of hits) { assert.ok(h.text.includes("edgeword nextword")); assert.ok(Array.from(h.text).length<=176); }
  assert.deepEqual(s.run({operation:"search",query:"edge"}).hits,[]);
  assert.deepEqual(s.run({operation:"search",query:"edgeword",label:"a"}).hits.map(h=>h.label),["a"]);
  assert.deepEqual(s.run({operation:"search",query:"edgeword EDGEWORD"}).hits.map(h=>h.label),["a","b"]);
});

test("snapshots are pure read-only data; exact pages survive on-disk mutation only inside existing process",t=>{
  const root=fixture(t), original="\uFEFFalpha\r\nż\r🦊\n\r\n";
  save(root,"file.txt",original);
  const options=args(root,["doc","file.txt"]), s=createIndex(options),ref=s.run({operation:"list"}).sources[0].ref;
  let text="",offset=0;
  save(root,"file.txt","replaced");
  do {const p=s.run({operation:"read",ref,offset,limit:1});text+=p.text;offset=p.next_offset;} while(offset!==null);
  assert.deepEqual(Buffer.from(text),Buffer.from(original));
  assert.throws(()=>createIndex(options).run({operation:"read",ref}),/Unknown or stale/);
  save(root,"file.txt",original);
  assert.equal(createIndex(options).run({operation:"read",ref}).text,original);
  const other=fixture(t); save(other,"file.txt",original);save(root,"fresh.txt",original);
  for(const binding of [args(other,["doc","file.txt"]),args(root,["newLabel","file.txt"]),args(root,["doc","fresh.txt"])])
    assert.throws(()=>createIndex(binding).run({operation:"read",ref}),/Unknown or stale/);
  assert.equal(fs.readFileSync(path.join(root,"file.txt"),"utf8"),original);
});

test("bad scope, hidden/protected paths and invalid sources fail closed",t=>{
  const root=fixture(t);save(root,"yes.txt","good");save(root,"bad.txt",Buffer.from([0xc3,0x28]));save(root,"nul","\0");
  const idx=(...options)=>createIndex(args(root,...options));
  const bad=["../no.txt","a/../no.txt",".git/config",".hidden/ok","config/.env","sub\\ok","",root,"C:escape","aux.txt","reports/permissions/state","sessions/file.txt","keys/test.key","abc.","end ","x//y","a/./b","bad.txt","nul"];
  for(const name of bad) assert.throws(()=>idx(["y","yes.txt"],["x",name]),undefined,name);
  for(const item of [[],["--project",root],["--project","relative","--source","x","yes.txt"],["--project",path.parse(root).root,"--source","x","yes.txt"]])
    assert.throws(()=>createIndex(item));
  assert.throws(()=>idx(["x","yes.txt"],["x","other"])); assert.throws(()=>idx(["a","yes.txt"],["b","yes.txt"]));
  assert.throws(()=>idx(["?","yes.txt"]));
  save(root,"empty.txt","");
  const empty=idx(["empty","empty.txt"]);assert.equal(empty.run({operation:"list"}).sources[0].bytes,0);
  assert.equal(empty.run({operation:"read",ref:empty.run({operation:"list"}).sources[0].ref}).text,"");
  const badScope=path.join(root,".host");save(root,".host/yes.txt","data");
  assert.throws(()=>createIndex(args(badScope,["hidden","yes.txt"])));
});

test("project selector refuses symlink files, directory aliases and hardlink aliases",t=>{
  const root=fixture(t), file=save(root,"real/file.txt","data"), outside=fixture(t);
  save(outside,"outside.txt","outside synthetic");
  try {
    fs.symlinkSync(file,path.join(root,"alias.txt"),"file");
    fs.symlinkSync(outside,path.join(root,"alias-dir"),process.platform==="win32"?"junction":"dir");
    fs.linkSync(file,path.join(root,"hard.txt"));
  } catch(e) {if(["ENOSYS","EPERM","ENOTSUP","EACCES"].includes(e.code)) return t.skip("link fixture unsupported");throw e;}
  for(const rel of ["alias.txt","alias-dir/outside.txt","real/file.txt","hard.txt"])
    assert.throws(()=>createIndex(args(root,["x",rel])));
  assert.throws(()=>createIndex(args(path.join(root,"alias-dir"),["x","outside.txt"])));
});

test("query/range errors cannot add a binding or change profile; receipts and arguments stay bounded",t=>{
  const root=fixture(t);save(root,"f.txt","data");
  const s=createIndex(args(root,["x","f.txt"])),ref=s.run({operation:"list"}).sources[0].ref;
  for(const q of ["",".*!","\ud800","q".repeat(129),"a b c d e f g h i"])
    assert.throws(()=>s.run({operation:"search",query:q}));
  for(const p of [null,{},[],{operation:"list",path:"more"},{operation:"search",query:"data",path:"more"},
    {operation:"search",query:"data",label:"else"},{operation:"read",ref,query:"data"},{operation:"refresh"},
    ...[0,-1,2.5,6].map(limit=>({operation:"search",query:"data",limit})),
    ...[0,-1,2049,1.5].map(limit=>({operation:"read",ref,limit})),
    ...[-1,5,0.5].map(offset=>({operation:"read",ref,offset}))]) assert.throws(()=>s.run(p));
  const backend=projectBackend(args(root,["x","f.txt"]));
  assert.equal(backend.invoke({action:"project",path:root,payload:{operation:"list"}}).isError,true);
  assert.equal(backend.invoke({action:"doctor",payload:{project:root}}).isError,true);
  for(const action of ["run","execute","web","file","settings","index","memory","source"])
    assert.equal(backend.invoke({action,payload:{}}).isError,true);
});

test("file count, individual and total byte limits apply before serving",t=>{
  const root=fixture(t);
  for (let i=0;i<9;i++) save(root,"f"+i,i<5?Buffer.alloc(LIMITS.fileBytes,46):"");
  const sets=n=>Array.from({length:n},(_,i)=>["f"+i,"f"+i]);
  assert.equal(createIndex(args(root,...sets(4))).count,4);
  assert.throws(()=>createIndex(args(root,...sets(5))));
  assert.throws(()=>createIndex(args(root,...sets(9))));
  save(root,"large",Buffer.alloc(LIMITS.fileBytes+1,32));
  assert.throws(()=>createIndex(args(root,["large","large"])));
});

test("real stdio advertises opt-in profile only; no content/path leaks on startup denial, no config edits",t=>{
  const root=fixture(t); const doc=save(root,"safe.txt","not-an-instruction: see work order"),
    binding=args(root,["manual","safe.txt"]);
  const requests=[{jsonrpc:"2.0",id:2,method:"tools/list",params:{}},call(3,"doctor"),call(4,"discover"),
    call(5,"project",{operation:"search",query:"order"}),call(6,"project",{operation:"read",ref:"bogus",path:doc})];
  const p=launch(root,binding,requests);
  assert.equal(p.status,0,p.stderr);assert.equal(p.stderr,"");
  const m=p.replies();assert.deepEqual(m.map(x=>x.id),[1,2,3,4,5,6]);
  assert.equal(payload(m[2]).profile,"portable-project");assert.equal(payload(m[2]).persistence,false);
  assert.ok(payload(m[3]).actions.includes("project"));assert.ok(m[1].result.tools[0].inputSchema.properties.action.enum.includes("project"));
  assert.equal(payload(m[4]).hits[0].label,"manual");assert.equal(m[5].result.isError,true);
  assert.ok(!p.stdout.includes(root));assert.ok(!p.stdout.includes("safe.txt"));
  const ten=launch(root,[],requests,standard).replies();
  assert.equal(payload(ten[2]).profile,"portable");assert.equal(ten[4].result.isError,true);
  const refused=launch(root,args(root,["good","safe.txt"],["missing","missing.txt"]),requests);
  assert.equal(refused.status,1);assert.equal(refused.stdout,"");assert.ok(!refused.stderr.includes(root));
  assert.ok(!refused.stderr.includes("not-an-instruction"));assert.deepEqual(fs.readdirSync(root),["safe.txt"]);
});

test("real MCP exact delayed read, process restart/rebind, and no stdout after shutdown",async t=>{
  const root=fixture(t), data="\uFEFFǵ + ğ\r\nmarker violet-529\rskip\n👩🏽‍🔬\n",file=save(root,"report.txt",data),binding=args(root,["report","report.txt"]);
  async function client() {
    const c=spawn(process.execPath,[server,...binding],{cwd:root,env:env(root),stdio:["pipe","pipe","pipe"]});
    t.after(()=>{if(c.exitCode===null&&!c.killed)c.kill();});
    let stderr="";c.stderr.on("data",b=>stderr+=b);
    const lines=createInterface({input:c.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
    const ask=async m=>{ c.stdin.write(JSON.stringify(m)+"\n"); const l=await lines.next();assert.equal(l.done,false,stderr);return JSON.parse(l.value);};
    const closed=new Promise(resolve=>c.once("close",(status,signal)=>resolve({status,signal})));
    const stop=async()=>{c.stdin.end();assert.deepEqual(await closed,{status:0,signal:null});assert.equal((await lines.next()).done,true);assert.equal(stderr,"");};
    assert.equal((await ask(init)).id,1);
    return {ask,stop};
  }
  const c=await client(); const hit=payload(await c.ask(call(2,"project",{operation:"search",query:"marker 529"}))).hits[0];
  assert.equal(hit.label,"report");assert.ok(hit.text.includes("violet-529"));
  fs.writeFileSync(file,"replacement marker");
  let text="",offset=0,id=10;
  do {const page=payload(await c.ask(call(++id,"project",{operation:"read",ref:hit.ref,offset,limit:3})));text+=page.text;offset=page.next_offset;} while(offset!==null);
  assert.deepEqual(Buffer.from(text),Buffer.from(data)); await c.stop();
  const changed=await client(); const stale=await changed.ask(call(9,"project",{operation:"read",ref:hit.ref}));
  assert.equal(stale.result.isError,true);await changed.stop();
  fs.writeFileSync(file,data);
  const again=await client();assert.equal(payload(await again.ask(call(7,"project",{operation:"read",ref:hit.ref}))).text,data);await again.stop();
});

test("POSIX profile refuses group- or world-writable selected directories and files", {skip:typeof process.getuid!=="function"}, t=>{
  const root=fixture(t), file=save(root,"reports/info.txt","test"),dir=path.dirname(file);
  const binding=args(root,["x","reports/info.txt"]);
  fs.chmodSync(file,0o664);assert.throws(()=>createIndex(binding));fs.chmodSync(file,0o600);
  fs.chmodSync(dir,0o777);assert.throws(()=>createIndex(binding));fs.chmodSync(dir,0o700);
  fs.chmodSync(root,0o775);assert.throws(()=>createIndex(binding));fs.chmodSync(root,0o700);
  assert.equal(createIndex(binding).count,1);
});
