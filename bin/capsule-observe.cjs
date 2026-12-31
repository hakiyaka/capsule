#!/usr/bin/env node
"use strict";
// Explicit opt-in owner CLI. No model actions, executable, path to source,
// host config, network, or default launcher. State is local plaintext.
const fs=require("node:fs"), path=require("node:path"),
  {createHash,randomBytes}=require("node:crypto");
const C=fs.constants, MAX=65536, CAP=16, TOTAL=1024*1024;
const MARK="scope.v1", LOCK="writer.lock";
const at=(d,n)=>"/proc/self/fd/"+d+"/"+n, proc=d=>"/proc/self/fd/"+d;
const sha=b=>createHash("sha256").update(b).digest("hex");
const label=s=>typeof s==="string"&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(s);
const hex=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
const obsid=s=>typeof s==="string"&&/^obs1_[a-f0-9]{32}$/.test(s);
const ordinary=(k)=>k==="file"||k==="command"||k==="text";
const err=(code)=>{const e=new Error(code);e.code=code;throw e;};
const safeid=(s,t)=>s.dev===t.dev&&s.ino===t.ino;
const same=(s,t)=>safeid(s,t)&&["mode","uid","nlink","size","mtimeNs","ctimeNs"].every(k=>s[k]===t[k]);
const stat=(fd)=>fs.fstatSync(fd,{bigint:true});
const lstat=(d,n)=>fs.lstatSync(at(d,n),{bigint:true});
const nofollow=C.O_NOFOLLOW|C.O_NONBLOCK;
function dir(name,leaf){
  const fd=fs.openSync(name,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);
  try{
    const s=stat(fd), uid=BigInt(process.getuid());
    if(!s.isDirectory()||(leaf?(s.uid!==uid||(s.mode&0o7777n)!==0o700n):
      ((s.uid!==0n&&s.uid!==uid)||((s.mode&0o022n)!==0n&&(s.mode&0o1000n)===0n))))err("UNSAFE");
    return fd;
  }catch(e){fs.closeSync(fd);throw e;}
}
function root(location){
  if(process.platform!=="linux"||!C.O_NOFOLLOW||!C.O_NONBLOCK||!C.O_DIRECTORY||
    typeof location!=="string"||location==="/"||!path.isAbsolute(location)||path.resolve(location)!==location||
    location.includes("\0"))err("UNSAFE");
  const ps=location.split("/").slice(1);
  let fd=dir("/",false);
  try{
    if(!safeid(stat(fd),fs.statSync(proc(fd),{bigint:true})))err("UNSAFE");
    for(let i=0;i<ps.length;i++){const next=dir(at(fd,ps[i]),i===ps.length-1);fs.closeSync(fd);fd=next;}
    return fd;
  }catch(e){fs.closeSync(fd);throw e;}
}
function privateFile(fd,max){
  const s=stat(fd);
  if(!s.isFile()||s.uid!==BigInt(process.getuid())||s.nlink!==1n||
    (s.mode&0o7777n)!==0o600n||s.size>BigInt(max))err("UNSAFE");
  return s;
}
function read(d,n,max){
  const f=fs.openSync(at(d,n),C.O_RDONLY|nofollow);
  try{
    const s=privateFile(f,max), b=Buffer.alloc(Number(s.size));
    for(let p=0;p<b.length;){const c=fs.readSync(f,b,p,b.length-p,p);if(!c)err("CHANGED");p+=c;}
    if(!same(s,stat(f))||!same(s,lstat(d,n)))err("CHANGED");
    return b;
  }finally{fs.closeSync(f);}
}
function unlinkOwn(d,n,s){
  if(!safeid(s,lstat(d,n)))err("CHANGED");
  fs.unlinkSync(at(d,n));
}
function writeNew(d,n,b){
  const tmp=".pending_"+randomBytes(16).toString("hex");
  const f=fs.openSync(at(d,tmp),C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);
  let own;
  try{
    own=stat(f);privateFile(f,0);fs.writeFileSync(f,b);fs.fsyncSync(f);
  }finally{fs.closeSync(f);}
  // Unique temporary inode, hardlink is no-clobber publication. A reader can
  // refuse during the tiny two-link interval; never issue a receipt until closed.
  try{
    if(!safeid(own,lstat(d,tmp)))err("CHANGED");
    fs.linkSync(at(d,tmp),at(d,n));
  }finally{unlinkOwn(d,tmp,own);}
  fs.fsyncSync(d);
  if(!read(d,n,b.length).equals(b))err("VERIFY");
}
function withLock(d,fn){
  let f;
  try{f=fs.openSync(at(d,LOCK),C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);}
  catch(e){if(e.code==="EEXIST")err("BUSY_OR_INTERRUPTED");throw e;}
  const own=stat(f);
  try{privateFile(f,0);return fn();}
  finally{try{unlinkOwn(d,LOCK,own);fs.fsyncSync(d);}finally{fs.closeSync(f);}}
}
const bytesOf=obj=>Buffer.from(JSON.stringify(obj),"utf8");
function seal(obj){const body=JSON.stringify(obj);return bytesOf([body,sha(body)]);}
function unseal(b){
  try{
    const x=JSON.parse(b.toString("utf8"));
    if(!Array.isArray(x)||x.length!==2||typeof x[0]!=="string"||sha(x[0])!==x[1]||
      !bytesOf(x).equals(b))err("CORRUPT");
    return JSON.parse(x[0]);
  }catch{err("CORRUPT");}
}
function identity(d,scope){const s=stat(d);return sha(JSON.stringify(["observation-v1",String(s.dev),String(s.ino),scope]));}
function marker(d,scope){
  const id=identity(d,scope);
  if(!read(d,MARK,64).equals(Buffer.from(id)))err("SCOPE");
  return id;
}
function verifyRoot(d,location){
  const f=root(location);
  try{if(!safeid(stat(d),stat(f)))err("ROOT_CHANGED");}finally{fs.closeSync(f);}
}
function inventory(d){
  const scan=fs.opendirSync(proc(d));let n=0,bytes=0,seen=0;
  try{for(let e;(e=scan.readSync())!==null;){
    if(++seen>CAP*2+2||!e.isFile())err("STATE_LIMIT_OR_UNSAFE");
    if(e.name===MARK||e.name===LOCK)continue;
    if(/^obs1_[a-f0-9]{32}$/.test(e.name))n++;
    else if(/^blob_[a-f0-9]{64}$/.test(e.name)){
      const s=lstat(d,e.name);
      if(s.size>BigInt(MAX))err("STATE_LIMIT_OR_UNSAFE");
      bytes+=Number(s.size);
    }else err("STATE_LIMIT_OR_UNSAFE");
  }}finally{scan.closeSync();}
  return {n,bytes};
}
function validRecord(r,id,scope,now){
  if(!r||typeof r!=="object"||Array.isArray(r)||Object.keys(r).length!==13||r.id!==id||r.scope!==scope||!hex(r.blob)||
    !Number.isSafeInteger(r.bytes)||r.bytes<0||r.bytes>MAX||!ordinary(r.kind)||
    !label(r.source)||!label(r.cwd)||!label(r.run)||!hex(r.query_sha256)||
    !Number.isSafeInteger(r.created_ms)||!Number.isSafeInteger(r.expires_ms)||
    r.expires_ms-r.created_ms<5000||r.expires_ms-r.created_ms>1800000||
    (r.kind==="command"?(!Number.isInteger(r.exit_code)||r.exit_code<0||r.exit_code>255||
      r.status_origin!=="caller-declared"):(r.exit_code!==null||r.status_origin!==null)))err("CORRUPT");
  if(now<r.created_ms||now>=r.expires_ms)err("EXPIRED_OR_CLOCK");
}
function options(args){
  const [cmd,...rest]=args;
  if(!["init","save","inspect","expand"].includes(cmd)||rest.length%2)err("USAGE");
  const permitted=cmd==="save"?["state","scope","kind","source","cwd","run","query","status","ttl"]:
    cmd==="init"?["state","scope"]:["state","scope","id"];
  const o=Object.create(null);
  for(let i=0;i<rest.length;i+=2){const k=rest[i].slice(2);
    if(!rest[i].startsWith("--")||!permitted.includes(k)||Object.hasOwn(o,k))err("USAGE");
    o[k]=rest[i+1];}
  if(!o.state||!label(o.scope))err("USAGE");
  if(cmd==="save"){
    if(!ordinary(o.kind)||![o.source,o.cwd,o.run].every(label)||typeof o.query!=="string"||
      Buffer.byteLength(o.query)>512||Buffer.from(o.query).toString("utf8")!==o.query)err("USAGE");
    if(o.kind==="command"?(!/^(0|[1-9][0-9]{0,2})$/.test(o.status||"")||Number(o.status)>255):
      o.status!==undefined)err("USAGE");
    if(o.ttl!==undefined&&(!/^[0-9]{1,4}$/.test(o.ttl)||Number(o.ttl)<5||Number(o.ttl)>1800))err("USAGE");
  }else if(cmd!=="init"&&!obsid(o.id))err("USAGE");
  return {cmd,o};
}
async function stdin(){
  const xs=[];let n=0;
  for await(const b of process.stdin){n+=b.length;if(n>MAX)err("INPUT_LIMIT");xs.push(b);}
  return Buffer.concat(xs,n);
}
function execute(cmd,o,b){
  const d=root(o.state);
  try{
    if(cmd==="init")return withLock(d,()=>{
      const scan=fs.opendirSync(proc(d));
      try{const e=scan.readSync();if(!e||e.name!==LOCK||!e.isFile()||scan.readSync()!==null)err("NOT_EMPTY");}
      finally{scan.closeSync();}
      writeNew(d,MARK,Buffer.from(identity(d,o.scope)));verifyRoot(d,o.state);return {initialized:true};
    });
    const scope=marker(d,o.scope);
    if(cmd==="save")return withLock(d,()=>{
      verifyRoot(d,o.state);marker(d,o.scope);
      const inv=inventory(d), hash=sha(b), bn="blob_"+hash;
      if(inv.n>=CAP)err("FULL");
      let had=false;
      try{const old=read(d,bn,MAX);if(sha(old)!==hash||!old.equals(b))err("VERIFY");had=true;}
      catch(e){if(e.code!=="ENOENT")throw e;}
      if(!had){if(inv.bytes+b.length>TOTAL)err("FULL");writeNew(d,bn,b);}
      const id="obs1_"+randomBytes(16).toString("hex"), created_ms=Date.now();
      const rec={id,scope,blob:hash,bytes:b.length,kind:o.kind,source:o.source,cwd:o.cwd,run:o.run,
        query_sha256:sha(o.query),exit_code:o.kind==="command"?Number(o.status):null,
        status_origin:o.kind==="command"?"caller-declared":null,created_ms,expires_ms:created_ms+Number(o.ttl||900)*1000};
      writeNew(d,id,seal(rec));
      // Verify the committed metadata and blob before issuing the receipt.
      const stored=unseal(read(d,id,4096));validRecord(stored,id,scope,Date.now());
      if(!bytesOf(rec).equals(bytesOf(stored))||!read(d,bn,MAX).equals(b))err("VERIFY");
      verifyRoot(d,o.state);return {id,sha256:hash,bytes:b.length,expires_ms:rec.expires_ms};
    });
    const r=unseal(read(d,o.id,4096));validRecord(r,o.id,scope,Date.now());
    const raw=read(d,"blob_"+r.blob,MAX);
    if(raw.length!==r.bytes||sha(raw)!==r.blob)err("VERIFY");
    verifyRoot(d,o.state);validRecord(r,o.id,scope,Date.now());
    if(cmd==="expand")return raw;
    const {scope:privateScope,...publicRec}=r;return publicRec;
  }finally{fs.closeSync(d);}
}
async function main(){
  if(process.argv.length===3&&process.argv[2]==="--help"){
    process.stdout.write("Owner-managed immutable receipts. init --state DIR --scope LABEL; save --state DIR --scope LABEL --kind file|text|command --source LABEL --cwd LABEL --run LABEL --query TEXT [--status N for command] [--ttl seconds] < already-captured.bin; inspect|expand --state DIR --scope LABEL --id ID. Linux private 0700 owner state; no command execution.\n");return;}
  const {cmd,o}=options(process.argv.slice(2)), b=cmd==="save"?await stdin():null;
  const answer=execute(cmd,o,b);
  await new Promise((yes,no)=>process.stdout.write(Buffer.isBuffer(answer)?answer:JSON.stringify(answer)+"\n",e=>e?no(e):yes()));
}
if(require.main===module){
  process.stdout.on("error",e=>{process.exitCode=e.code==="EPIPE"?141:1;});
  main().catch(e=>{
  const allowed=["USAGE","UNSAFE","SCOPE","BUSY_OR_INTERRUPTED","CORRUPT","VERIFY","ROOT_CHANGED","CHANGED","EXPIRED_OR_CLOCK","STATE_LIMIT_OR_UNSAFE","FULL","INPUT_LIMIT","NOT_EMPTY"];
  process.stderr.write("observation: "+(allowed.includes(e.code)?e.code:"UNAVAILABLE")+"\n");process.exitCode=e.code==="EPIPE"?141:1;
  });
}
