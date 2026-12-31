"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { createHash } = require("node:crypto"), { spawnSync } = require("node:child_process");
const { selected } = require("../mcp/checkpoint-store.cjs");
const { backend, parse } = require("../mcp/portable-checkpoint-server.cjs");
const DIR = path.join(__dirname, "..", "mcp"), FILE = "capsule-checkpoint.v1";
const linux = process.platform === "linux" && fs.existsSync("/proc/self/fd");
const onLinux = (title, fn) => test(title,{skip:!linux && "needs Linux/procfs private checkpoints"},fn);
function temp(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"capsule-checkpoint-test-")));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  function make(n) { const p = path.join(root,n); fs.mkdirSync(p,{mode:0o700});return p; }
  return { root, dir:make("alpha"), other:make("beta") };
}
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
function cli(script,args,input,cwd) {
  return spawnSync(process.execPath,[path.join(DIR,script),...args],{ cwd, env:{HOME:cwd,USERPROFILE:cwd},
    input,encoding:"utf8",timeout:8000,maxBuffer:256*1024 });
}
function local(command,dir,scope,previous,input) {
  const args=[command,"--state-dir",dir,"--scope",scope];
  if (previous!==undefined) args.push("--previous",previous);
  return cli("portable-checkpoint-server.cjs",args,input,path.dirname(dir));
}
function checkOK(r) { assert.equal(r.status,0,r.stderr || String(r.error)); assert.equal(r.stderr,""); return JSON.parse(r.stdout); }
const hello={jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"local-test",version:"1"}}};
const list={jsonrpc:"2.0",id:2,method:"tools/list",params:{}};
const rpc=(id,action,payload)=>({jsonrpc:"2.0",id,method:"tools/call",params:{name:"capsule",arguments:{action,payload}}});
function wire(dir,scope,calls,standard=false) {
  const input=[hello,list,...calls].map(m=>JSON.stringify(m)+"\n").join("");
  const r=standard ? cli("portable-server.cjs",[],input,path.dirname(dir)) : local("serve",dir,scope,undefined,input);
  assert.equal(r.status,0,r.stderr || String(r.error)); assert.equal(r.stderr,"");
  return new Map(r.stdout.trim().split("\n").map(line=>{const m=JSON.parse(line); return [m.id,m.result];}));
}
const msg=r=>JSON.parse(r.content[0].text);
const ok=r=>{assert.equal(r.isError,false,JSON.stringify(r));return msg(r);};
const bad=r=>{assert.equal(r.isError,true,JSON.stringify(r));assert.equal(typeof msg(r).error,"string");};
test("checkpoint launcher requires explicit fixed options; removal is revision-gated",()=>{
  assert.equal(parse(["--help"]).cmd,"help");
  for (const args of [[],["serve"],["save","--state-dir","/tmp","--scope",".."],
    ["serve","--state-dir","/tmp","--scope","a","--scope","b"],
    ["forget","--state-dir","/tmp","--scope","a"], ["serve","--state-dir","/tmp","--scope","a","--previous","ck_"+"a".repeat(32)],
    ["serve","--state-dir","/tmp","--scope","a","--open","/tmp"],["save","--scope","a","--state-dir"]])
    assert.throws(()=>parse(args));
});
onLinux("owner save → stdio resume → independent server restart and exact bounded pages",t=>{
  const { dir }=temp(t);
  const note="\uFEFF"+"a".repeat(506)+"💎"+"İşlem 🌲\r\n".repeat(28)+"finish ✓\r\n";
  const saved=checkOK(local("save",dir,"clientA",undefined,note)); assert.equal(saved.sha256,sha(note));
  const file=path.join(dir,FILE); const st=fs.statSync(file); assert.equal(st.mode & 0o7777,0o600);
  const snap=fs.readFileSync(file);
  const s1=wire(dir,"clientA",[rpc(3,"doctor",{}),rpc(4,"checkpoint",{operation:"resume"})]);
  assert.equal(ok(s1.get(3)).access,"read-only");
  const first=ok(s1.get(4)); assert.equal(first.checkpoint_id,saved.checkpoint_id); assert.equal(first.sha256,sha(note));
  assert.ok(Buffer.byteLength(first.preview)<=512); assert.ok(note.startsWith(first.preview));
  assert.equal(first.next_offset,Array.from(first.preview).length);
  const chars=Array.from(note); const calls=[]; let id=10;
  for(let at=first.next_offset;at<chars.length;at+=23) calls.push(rpc(id++,"checkpoint",{operation:"read",checkpoint_id:first.checkpoint_id,offset:at,limit:23}));
  const s2=wire(dir,"clientA",calls); let rebuilt=first.preview;
  for(const req of calls) rebuilt+=ok(s2.get(req.id)).text;
  assert.equal(rebuilt,note); assert.equal(ok(s2.get(id-1)).next_offset,null);
  assert.deepEqual(fs.readdirSync(dir),[FILE]); assert.deepEqual(fs.readFileSync(file),snap);
  assert.equal(fs.statSync(file).mtimeMs,st.mtimeMs);
});
onLinux("live readers see checked replacements/removal, not stale pages or another session",t=>{
  const { dir, other }=temp(t), scope="one";
  const old=checkOK(local("save",dir,scope,undefined,"private A"));
  const store=selected(dir,scope);t.after(()=>store.close());const api=backend(store);
  const run=(operation,fields={})=>api.invoke({action:"checkpoint",payload:{operation,...fields}});
  assert.equal(ok(run("resume")).preview,"private A");
  const no=wire(dir,"other",[rpc(4,"checkpoint",{operation:"resume"})]);bad(no.get(4));assert.ok(!JSON.stringify(no.get(4)).includes("private A"));
  assert.notEqual(local("save",dir,"other",old.checkpoint_id,"wrong").status,0);
  assert.notEqual(local("forget",dir,"other",old.checkpoint_id).status,0);
  const otherSave=checkOK(local("save",other,scope,undefined,"different directory"));
  const cross=wire(other,scope,[rpc(3,"checkpoint",{operation:"read",checkpoint_id:old.checkpoint_id})]);bad(cross.get(3));
  assert.notEqual(otherSave.checkpoint_id,old.checkpoint_id);
  assert.notEqual(local("save",dir,scope,undefined,"silently overwrite?").status,0);
  const now=checkOK(local("save",dir,scope,old.checkpoint_id,"private B"));
  bad(run("read",{checkpoint_id:old.checkpoint_id}));
  assert.equal(ok(run("resume")).preview,"private B");
  assert.notEqual(local("forget",dir,scope,old.checkpoint_id).status,0);
  assert.notEqual(local("save",dir,scope,old.checkpoint_id,"stale").status,0);
  assert.deepEqual(checkOK(local("forget",dir,scope,now.checkpoint_id)),{forgotten:true});
  bad(run("read",{checkpoint_id:now.checkpoint_id}));bad(run("resume"));
  assert.deepEqual(fs.readdirSync(dir),[]);assert.equal(ok(wire(other,scope,[rpc(3,"checkpoint",{operation:"resume"})]).get(3)).preview,"different directory");
});
onLinux("MCP cannot save, forget, follow paths, select another scope, or escalate from default",t=>{
  const { dir }=temp(t);const saved=checkOK(local("save",dir,"mine",undefined,"kept"));
  const cases=[["save",{text:"not approved"}],["checkpoint",{operation:"save",text:"unwanted"}],
    ["checkpoint",{operation:"forget",checkpoint_id:saved.checkpoint_id}],["checkpoint",{operation:"resume",path:"/etc/hosts"}],
    ["checkpoint",{operation:"resume",scope:"other"}],["checkpoint",{operation:"read",checkpoint_id:saved.checkpoint_id,offset:-1}],
    ["checkpoint",{operation:"read",checkpoint_id:saved.checkpoint_id,offset:5}],
    ["checkpoint",{operation:"read",checkpoint_id:saved.checkpoint_id,limit:1025}],
    ["checkpoint",{operation:"read",checkpoint_id:saved.checkpoint_id,limit:0}],["discover",{scope:"other"}]];
  const calls=cases.map(([action,p],i)=>rpc(i+3,action,p)), snapshot=fs.readFileSync(path.join(dir,FILE));
  const cols=wire(dir,"mine",calls);for(const call of calls)bad(cols.get(call.id));
  assert.deepEqual(fs.readFileSync(path.join(dir,FILE)),snapshot);
  const std=wire(dir,"mine",[rpc(4,"checkpoint",{operation:"resume"}),rpc(5,"doctor",{})],true);
  assert.ok(!std.get(2).tools[0].inputSchema.properties.action.enum.includes("checkpoint"));
  bad(std.get(4));assert.equal(ok(std.get(5)).persistence,false);
});
onLinux("size and UTF-8 limits reject writes intact; empty and exactly 8192 bytes round-trip",t=>{
  const { dir }=temp(t);const id=checkOK(local("save",dir,"valid",undefined,"")).checkpoint_id;
  assert.equal(ok(wire(dir,"valid",[rpc(3,"checkpoint",{operation:"resume"})]).get(3)).preview,"");
  for(const data of [Buffer.from([0xff,0x61]),Buffer.alloc(8193,65)])assert.notEqual(local("save",dir,"valid",id,data).status,0);
  const text="🔤".repeat(2048);const now=checkOK(local("save",dir,"valid",id,text));assert.equal(now.bytes,8192);
  const w=wire(dir,"valid",[rpc(3,"checkpoint",{operation:"read",checkpoint_id:now.checkpoint_id}),rpc(4,"checkpoint",{operation:"read",checkpoint_id:now.checkpoint_id,offset:1024})]);
  assert.equal(ok(w.get(3)).text+ok(w.get(4)).text,text);assert.equal(ok(w.get(4)).next_offset,null);
});
onLinux("checkpoints refuse broader permissions, unrelated entries, aliases and interrupted writes",t=>{
  const { dir, root, other }=temp(t);const saved=checkOK(local("save",dir,"one",undefined,"intact"));
  const fp=path.join(dir,FILE), otherNote=path.join(other,"unrelated");
  fs.writeFileSync(otherNote,"other data",{mode:0o600});
  const no=()=>{ assert.notEqual(local("save",dir,"one",saved.checkpoint_id,"change").status,0); assert.notEqual(local("forget",dir,"one",saved.checkpoint_id).status,0); };
  fs.chmodSync(dir,0o755);no();fs.chmodSync(dir,0o700);
  fs.chmodSync(fp,0o644);no();fs.chmodSync(fp,0o600);
  const alien=path.join(dir,"existing-user-file");fs.writeFileSync(alien,"keep");no();assert.equal(fs.readFileSync(alien,"utf8"),"keep");fs.unlinkSync(alien);
  const lock=path.join(dir,".capsule-checkpoint.lock");fs.writeFileSync(lock,"stranded");no();assert.equal(fs.readFileSync(lock,"utf8"),"stranded");fs.unlinkSync(lock);
  const alias=path.join(root,"leaf-link");fs.symlinkSync(dir,alias);
  assert.notEqual(local("forget",alias,"one",saved.checkpoint_id).status,0);
  const through=path.join(root,"parent-link");fs.symlinkSync(root,through);
  assert.notEqual(cli("portable-checkpoint-server.cjs",["forget","--state-dir",path.join(through,"alpha"),"--scope","one","--previous",saved.checkpoint_id],"",root).status,0);
  const linkFile=path.join(other,"hard");fs.linkSync(fp,linkFile);no();fs.unlinkSync(linkFile);
  fs.unlinkSync(fp);fs.symlinkSync(otherNote,fp);no();
  assert.equal(fs.readFileSync(otherNote,"utf8"),"other data");
});
onLinux("changed record, replaced directory or unrecognized record cannot be resumed, overwritten or erased",t=>{
  const { dir, other, root }=temp(t);
  const saved=checkOK(local("save",dir,"mine",undefined,"working"));
  const store=selected(dir,"mine");t.after(()=>store.close());
  const file=path.join(dir,FILE), image=fs.readFileSync(file); image[image.length-1]^=1;
  fs.writeFileSync(file,image);assert.throws(()=>store.read());
  assert.notEqual(local("forget",dir,"mine",saved.checkpoint_id).status,0);
  assert.notEqual(local("save",dir,"mine",saved.checkpoint_id,"new").status,0);
  checkOK(local("save",other,"mine",undefined,"other contents"));
  fs.renameSync(dir,path.join(root,"moved"));fs.renameSync(other,dir);
  assert.throws(()=>store.read());assert.ok(!fs.existsSync(other));
});
onLinux("two independent owner processes replacing the same revision cannot both publish",async t=>{
  const { spawn }=require("node:child_process");
  const { dir }=temp(t);const original=checkOK(local("save",dir,"one",undefined,"initial"));
  const update=label=>new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[path.join(DIR,"portable-checkpoint-server.cjs"),"save",
      "--state-dir",dir,"--scope","one","--previous",original.checkpoint_id],{
      env:{HOME:path.dirname(dir)},stdio:["pipe","pipe","pipe"],timeout:8000});
    let stdout=""; child.stdout.on("data",b=>{stdout+=b.toString("utf8");});child.stderr.resume();
    child.on("error",reject);child.on("close",code=>resolve({label,code,stdout}));
    child.stdin.on("error",()=>{});child.stdin.end(label);
  });
  const results=await Promise.all(["replacement A","replacement B"].map(update));
  const winners=results.filter(r=>r.code===0);assert.equal(winners.length,1,JSON.stringify(results));
  assert.equal(results.filter(r=>r.code===1).length,1);
  const rec=ok(wire(dir,"one",[rpc(3,"checkpoint",{operation:"resume"})]).get(3));
  assert.equal(rec.checkpoint_id,JSON.parse(winners[0].stdout).checkpoint_id);
  assert.equal(rec.preview,winners[0].label);assert.deepEqual(fs.readdirSync(dir),[FILE]);
});
onLinux("a mismatched launch scope is rejected before reading the persisted note body",t=>{
  const { dir }=temp(t); const note="CONFIDENTIAL-FIXTURE\n".repeat(160);
  checkOK(local("save",dir,"correct",undefined,note));
  const file=path.join(dir,FILE), all=fs.readFileSync(file), noteStart=all.indexOf(Buffer.from(note));
  assert.ok(noteStart>0);
  const elsewhere=selected(dir,"unrelated");t.after(()=>elsewhere.close());
  const originalRead=fs.readSync, identity=fs.statSync(file), observed=[];
  try {
    fs.readSync=function(fd,buf,off,count,pos) {
      const st=fs.fstatSync(fd);
      if (st.dev===identity.dev && st.ino===identity.ino) observed.push([pos,count]);
      return originalRead.apply(this,arguments);
    };
    assert.throws(()=>elsewhere.read());
  } finally { fs.readSync=originalRead; }
  assert.ok(observed.length>0);assert.ok(observed.every(([pos,len])=>pos+len<=noteStart));
});
