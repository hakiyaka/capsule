"use strict";
// Optional metadata-only, process-local book. Does not create archives or
// confer file access. The full server already has its own trusted scope.
const fs=require("node:fs"), crypto=require("node:crypto"), path=require("node:path");
const clock=()=>require("node:perf_hooks").performance.now();
const sha=x=>crypto.createHash("sha256").update(x).digest("hex");
const MAX=32, MAX_BYTES=256*1024, MAX_RECORD=16*1024, TTL=15*60*1000;
const validId=id=>typeof id==="string"&&/^ob1_[a-f0-9]{32}$/.test(id);
const invalid=()=>{const e=new Error("Unknown, expired, mismatched or disabled observation receipt");e.code="CAPSULE_OBSERVATION_UNAVAILABLE";throw e;};
function scope(root){
  const real=fs.realpathSync.native(root), st=fs.statSync(real,{bigint:true});
  if(!st.isDirectory())invalid();
  return sha(JSON.stringify([path.resolve(root),real,String(st.dev),String(st.ino)]));
}
function createBook({env=process.env,now=clock}={}){
  let bytes=0; const entries=new Map();
  const enabled=()=>env.CAPSULE_OBSERVATION_RECEIPTS==="1";
  function drop(id){bytes-=entries.get(id).bytes;entries.delete(id);}
  function sweep(){const t=now();for(const[id,r]of entries)if(t-r.created>=TTL||t<r.created)drop(id);}
  function issue(root,m){
    if(!enabled()||!["command","file"].includes(m.kind))return undefined;
    try{
      sweep();
      // Retain no command args, literal question, path, prompt or raw content.
      const rec={scope:scope(root),capsule_id:m.capsule_id,sha256:m.sha256,bytes:m.bytes,
        kind:m.kind,source_sha256:sha(String(m.source??"")),query_sha256:sha(String(m.question??"")),
        anchors:(m.anchors||[]).map(({anchor_id,start_line,end_line,focus_line,focus_column})=>({anchor_id,start_line,end_line,focus_line,focus_column})),
        ...(m.kind==="command"?{execution:{exit_code:m.details?.exit_code??null,
          signal:m.details?.signal??null,elapsed_ms:m.details?.elapsed_ms??null}}:{})};
      const serialized=JSON.stringify(rec), n=Buffer.byteLength(serialized);
      if(n>MAX_RECORD)return undefined;
      const id="ob1_"+crypto.randomBytes(16).toString("hex");
      while(entries.size>=MAX||bytes+n>MAX_BYTES)drop(entries.keys().next().value);
      // Serialized copy prevents accidental mutation by subsequent operations.
      entries.set(id,{serialized,bytes:n,created:now()});bytes+=n;return id;
    }catch{return undefined;}
  }
  function lookup(root,id,capsuleId){
    if(!enabled()||!validId(id))invalid();sweep();
    const saved=entries.get(id);if(!saved)invalid();
    const r=JSON.parse(saved.serialized);
    try{if(r.scope!==scope(root)||r.capsule_id!==capsuleId)invalid();}catch{invalid();}
    return r;
  }
  function verify(r,archived){
    if(archived.metadata.sha256!==r.sha256||Buffer.byteLength(archived.text,"utf8")!==r.bytes||
      sha(archived.text)!==r.sha256)invalid();
  }
  function publicInfo(id,r){
    const {scope:unused,anchors,...m}=r;
    return {observation_id:id,...m,anchor_ids:anchors.map(a=>a.anchor_id),retention:"process-local",exactness_scope:r.kind==="command"?"utf8-display":"archived-utf8-text"};
  }
  return {enabled,issue,lookup,verify,publicInfo,clear(){entries.clear();bytes=0;}};
}
module.exports={createBook};
