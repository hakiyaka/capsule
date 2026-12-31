"use strict";

// Explicit same-process, owner-selected host transport. No MCP action, I/O,
// provider, model-facing ACK, or automatic capability grant.
const {createHash,randomBytes}=require("node:crypto");
const {performance}=require("node:perf_hooks");
const LIMITS=Object.freeze({textBytes:32768,entries:8,retainedBytes:131072,
  pending:8,patches:48,lines:2048,leaseMs:600000,wireChars:6*32768+4096});
const FORMAT="capsule-exact-delta-v1", receivers=new WeakMap();
const sha=b=>createHash("sha256").update(b).digest("hex");
const id=()=>randomBytes(16).toString("hex");
const token=v=>typeof v==="string" && /^[a-f0-9]{32}$/.test(v);
const size=s=>Buffer.byteLength(s,"utf8");
const need=(condition,message)=>{if(!condition)throw new TypeError(`Exact delta: ${message}`);};
const record=v=>v!==null && typeof v==="object" && !Array.isArray(v) && Object.getPrototypeOf(v)===Object.prototype;
const boundedInt=(v,lo,hi)=>Number.isSafeInteger(v) && v>=lo && v<=hi;
function strict(value){
  need(typeof value==="string" && value.length<=LIMITS.textBytes,"unsupported text");
  const b=Buffer.from(value,"utf8");
  need(b.length<=LIMITS.textBytes && b.toString("utf8")===value && !value.includes("\0"),"unsupported UTF-8");
  return b;
}
function keys(v,names){
  need(record(v) && Object.keys(v).length===names.length && names.every(k=>Object.hasOwn(v,k)),"unexpected packet");
}
function sourcesOf(sources){
  need(Array.isArray(sources) && sources.length>=1 && sources.length<=LIMITS.entries &&
    sources.every(v=>typeof v==="string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(v)) &&
    new Set(sources).size===sources.length,"owner source labels required");
  return new Set(sources);
}
function settings({enabled,scope,sources,allow}={}){
  need(enabled===true && record(scope) && Object.isFrozen(scope) && typeof allow==="function",
    "explicit owner opt-in, frozen scope and live access check required");
  return {scope,sources:sourcesOf(sources),allow};
}
function cache(){
  const records=new Map();let bytes=0;
  return {records,
    delete(id){const r=records.get(id);if(r){records.delete(id);bytes-=r.bytes;}},
    put(r){
      this.delete(r.id);
      while(records.size>=LIMITS.entries || bytes+r.bytes>LIMITS.retainedBytes)this.delete(records.keys().next().value);
      records.set(r.id,r);bytes+=r.bytes;
    },
    clear(){records.clear();bytes=0;},
    stats(){return {records:records.size,bytes};}};
}
function rows(s){
  const list=s.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g)||[];
  return list.length<=LIMITS.lines?list:null;
}
function splice(a,b,offset){
  const x=Array.from(a),y=Array.from(b);let l=0,r=0;
  while(l<Math.min(x.length,y.length) && x[l]===y[l])l++;
  while(r<Math.min(x.length-l,y.length-l) && x[x.length-1-r]===y[y.length-1-r])r++;
  const old=x.slice(l,x.length-r).join(""),next=y.slice(l,y.length-r).join("");
  return old||next?[offset+size(x.slice(0,l).join("")),size(old),next]:null;
}
function uniqueAnchors(a,b){
  const counts=v=>{const m=new Map();v.forEach(x=>m.set(x,(m.get(x)||0)+1));return m;};
  const ac=counts(a),bc=counts(b),pos=new Map();
  b.forEach((x,j)=>{if(bc.get(x)===1)pos.set(x,j);});
  const pairs=[];a.forEach((x,i)=>{if(ac.get(x)===1&&pos.has(x))pairs.push([i,pos.get(x)]);});
  // Longest increasing sequence of unique common line anchors, O(n log n).
  const tails=[],indices=[],prev=[];
  pairs.forEach((pair,i)=>{
    const q=pair[1];let l=0,r=tails.length;
    while(l<r){const m=(l+r)>>1;if(tails[m]<q)l=m+1;else r=m;}
    prev[i]=l?indices[l-1]:-1;tails[l]=q;indices[l]=i;
  });
  const out=[];for(let i=indices.length?indices.at(-1):-1;i>=0;i=prev[i])out.push(pairs[i]);
  return out.reverse();
}
function patches(a,b){
  const single=splice(a,b,0),out=[single?[single]:[]],aa=rows(a),bb=rows(b);
  if(!aa||!bb)return out;
  const offsets=[0];aa.forEach(v=>offsets.push(offsets.at(-1)+size(v)));
  const pp=[];let i=0,j=0;
  for(const [x,y] of [...uniqueAnchors(aa,bb),[aa.length,bb.length]]){
    const p=splice(aa.slice(i,x).join(""),bb.slice(j,y).join(""),offsets[i]);if(p)pp.push(p);
    if(pp.length>LIMITS.patches)return out;i=x+1;j=y+1;
  }
  if(JSON.stringify(pp)!==JSON.stringify(out[0]))out.push(pp);
  return out;
}
function apply(base,ops){
  const bytes=strict(base);
  need(Array.isArray(ops)&&ops.length<=LIMITS.patches,"patch bound");
  const chunks=[];let off=0,length=0;
  for(const p of ops){
    need(Array.isArray(p)&&p.length===3,"patch operation");
    const [at,del,value]=p;
    need(boundedInt(at,off,bytes.length)&&boundedInt(del,0,bytes.length-at),"patch offset");
    const raw=strict(value);
    // An edit cannot cut through a Unicode continuation byte.
    need((at===bytes.length||(bytes[at]&0xc0)!==0x80) &&
      (at+del===bytes.length||(bytes[at+del]&0xc0)!==0x80),"patch boundary");
    length+=at-off+raw.length;need(length<=LIMITS.textBytes,"patch size");
    chunks.push(bytes.subarray(off,at),raw);off=at+del;
  }
  length+=bytes.length-off;need(length<=LIMITS.textBytes,"patch size");
  chunks.push(bytes.subarray(off));
  const result=Buffer.concat(chunks,length),value=result.toString("utf8");
  need(strict(value).equals(result),"patch UTF-8");
  return value;
}
function dictionary(value){
  const rr=rows(value);if(!rr)return null;
  const d=[],seq=[],ids=new Map();
  rr.forEach(row=>{
    if(!ids.has(row)){ids.set(row,d.length);d.push(row);}
    const i=ids.get(row),last=seq.at(-1);
    if(last&&last[0]===i)last[1]++;else seq.push([i,1]);
  });return {d,seq};
}
function decodeDict(d,seq){
  need(Array.isArray(d)&&d.length<=LIMITS.lines&&Array.isArray(seq)&&seq.length<=LIMITS.lines,"dictionary bound");
  let supplied=0;
  for(const v of d){supplied+=strict(v).length;need(supplied<=LIMITS.textBytes,"dictionary size");}
  let size=0,rowCount=0;const parts=[];
  for(const item of seq){
    need(Array.isArray(item)&&item.length===2,"dictionary run");
    const [i,n]=item;need(boundedInt(i,0,d.length-1)&&boundedInt(n,1,LIMITS.lines),"dictionary run bound");
    size+=Buffer.byteLength(d[i],"utf8")*n;rowCount+=n;
    need(size<=LIMITS.textBytes&&rowCount<=LIMITS.lines,"dictionary expansion bound");
    parts.push(d[i].repeat(n));
  }return parts.join("");
}
const header=["format","epoch","ticket","label","id","sha256","bytes","route"];
function materialize(w,prior){
  need(record(w)&&w.format===FORMAT&&token(w.epoch)&&token(w.ticket)&&token(w.id)&&
    typeof w.label==="string"&&typeof w.sha256==="string"&&/^[a-f0-9]{64}$/.test(w.sha256)&&
    boundedInt(w.bytes,0,LIMITS.textBytes),"packet header");
  let output;
  switch(w.route){
    case "full":keys(w,[...header,"text"]);output=w.text;break;
    case "dict":keys(w,[...header,"d","seq"]);output=decodeDict(w.d,w.seq);break;
    case "same":
      keys(w,header);need(prior&&prior.id===w.id&&prior.label===w.label,"missing same base");output=prior.text;break;
    case "delta":
      keys(w,[...header,"base","p"]);need(token(w.base)&&prior&&prior.id===w.base&&prior.label===w.label,"missing delta base");
      output=apply(prior.text,w.p);break;
    default:throw new TypeError("Exact delta: unknown route");
  }
  const bytes=strict(output);need(bytes.length===w.bytes&&sha(bytes)===w.sha256,"target mismatch");
  return output;
}
function proof(scope,r,operation){return Object.freeze({scope,label:r.label,bytes:r.bytes,sha256:r.sha256,operation});}
function createExactDeltaReceiver(options={}){
  const cfg=settings(options),store=cache();
  const state={...cfg,store,closed:false,owner:null,created:performance.now()};
  function close(){
    state.closed=true;store.clear();
    state.owner?.close();state.owner=null;
  }
  function receive(wire){
    need(state.owner,"unnegotiated receiver");
    return state.owner.receive(wire);
  }
  function recover(receiptId){
    need(state.owner,"unnegotiated receiver");
    return state.owner.recover(receiptId);
  }
  const api=Object.freeze({receive,recover,close});
  state.close=close;receivers.set(api,state);return api;
}
function createExactDeltaSender(options={}){
  const cfg=settings(options), receiver=receivers.get(options.receiver);
  need(receiver&&!receiver.owner&&!receiver.closed&&receiver.scope===cfg.scope&&
    performance.now()-receiver.created<LIMITS.leaseMs&&
    cfg.sources.size===receiver.sources.size&&[...cfg.sources].every(x=>receiver.sources.has(x)),
    "live dedicated negotiated receiver required");
  const epoch=id(),sender=cache(),pending=new Map(),acked=new Set(),created=performance.now();
  let closed=false,busy=false,timer;
  function close(){
    if(closed)return;closed=true;clearTimeout(timer);sender.clear();pending.clear();acked.clear();
    receiver.close();
  }
  function live(){
    if(closed||receiver.closed||performance.now()-created>=LIMITS.leaseMs||
      performance.now()-receiver.created>=LIMITS.leaseMs){close();throw new TypeError("Exact delta: session closed or expired");}
  }
  function guard(r,operation){
    live();let ok=false;
    try{ok=cfg.sources.has(r.label)&&cfg.allow(proof(cfg.scope,r,operation))===true&&
      receiver.allow(proof(cfg.scope,r,operation))===true;}catch{}
    if(!ok){close();throw new TypeError("Exact delta: access withheld");}
    live();
  }
  function enter(fn){
    live();need(!busy,"reentrant operation");busy=true;try{return fn();}finally{busy=false;}
  }
  function available(base,label){
    const a=sender.records.get(base),b=receiver.store.records.get(base);
    if(a&&b&&acked.has(base)&&a.label===label&&b.label===label&&a.sha256===b.sha256&&a.text===b.text){
      guard(a,"baseline");return a;
    }return null;
  }
  function tidy(){
    for(const i of acked)if(!sender.records.has(i)||!receiver.store.records.has(i))acked.delete(i);
    for(const [key,p] of pending)if(!sender.records.has(p.record.id)||
        (p.base&&!sender.records.has(p.base)))pending.delete(key);
  }
  function prepare(label,text,baseId=null){
    return enter(()=>{
      need(cfg.sources.has(label),"owner source label");
      const raw=strict(text);
      const r={label,text,bytes:raw.length,sha256:sha(raw),id:id()};
      guard(r,"prepare");
      const prior=token(baseId)?available(baseId,label):null;
      const ticket=id();
      const h={format:FORMAT,epoch,ticket,label,id:r.id,sha256:r.sha256,bytes:r.bytes};
      const full={...h,route:"full",text};
      let chosen=full,base=null;
      if(prior&&prior.text===text){
        chosen={...h,id:prior.id,route:"same"};r.id=prior.id;base=prior.id;
        // The common envelope can exceed very small text; don't invent a win.
        const n=size(JSON.stringify(chosen)),f=size(JSON.stringify(full));
        if(n+64>f||n*10>f*9){chosen=full;r.id=h.id;base=null;}
      }
      if(chosen===full){
        sender.put(r);tidy();
        const fullSize=size(JSON.stringify(full));
        function attempt(w,b){
          const wire=JSON.stringify(w),n=size(wire);
          if(n+64<=fullSize&&n*10<=fullSize*9&&n<size(JSON.stringify(chosen))&&
              materialize(w,b)===text){chosen=w;base=b?.id||null;}
        }
        const d=dictionary(text);
        if(d)attempt({...h,route:"dict",...d},null);
        if(prior&&available(prior.id,label)){
          for(const p of patches(prior.text,text))attempt({...h,route:"delta",base:prior.id,p},prior);
        }
      }
      guard(r,"prepare");
      while(pending.size>=LIMITS.pending)pending.delete(pending.keys().next().value);
      const wire=JSON.stringify(chosen);
      need(wire.length<=LIMITS.wireChars,"wire bound");
      pending.set(ticket,{record:r,base,wire,receipt:null});
      return Object.freeze({id:r.id,route:chosen.route,wire});
    });
  }
  function receive(wire){
    return enter(()=>{
      need(typeof wire==="string"&&wire.length<=LIMITS.wireChars,"wire bound");
      let w;try{w=JSON.parse(wire);}catch{throw new TypeError("Exact delta: malformed wire");}
      const p=record(w)&&pending.get(w.ticket);
      need(p&&!p.receipt&&p.wire===wire&&w.epoch===epoch&&sender.records.has(w.id),"unissued, stale or changed delivery");
      guard(p.record,"receive");
      const prior=p.base?available(p.base,p.record.label):null;
      need(!p.base||prior,"receiver baseline unavailable");
      // Decode using the receiver's actual independent copy, not sender data.
      const local=p.base?receiver.store.records.get(p.base):null;
      const text=materialize(w,local);
      need(text===p.record.text,"reconstruction does not match selected original");
      const r={id:w.id,label:w.label,text,bytes:w.bytes,sha256:w.sha256};
      guard(r,"receive");
      receiver.store.put(r);tidy();
      const receipt=Object.freeze({id:r.id,bytes:r.bytes,sha256:r.sha256});
      p.receipt=receipt;
      return receipt;
    });
  }
  function acknowledge(receipt){
    return enter(()=>{
      const found=[...pending].find(([,p])=>p.receipt!==null&&p.receipt===receipt);
      need(found,"unissued, used or foreign acknowledgement");
      const [ticket,p]=found;pending.delete(ticket);
      const a=sender.records.get(p.record.id),b=receiver.store.records.get(p.record.id);
      need(a&&b&&a.label===b.label&&a.text===b.text&&a.sha256===b.sha256,"stale acknowledgement");
      guard(a,"acknowledge");acked.add(a.id);tidy();return a.id;
    });
  }
  function recover(receiptId){
    return enter(()=>{
      need(token(receiptId),"unknown receipt");
      const r=receiver.store.records.get(receiptId);need(r,"receipt unavailable");
      guard(r,"recover");return r.text;
    });
  }
  timer=setTimeout(close,Math.max(1,Math.min(LIMITS.leaseMs,LIMITS.leaseMs-(created-receiver.created))));
  timer.unref();
  receiver.owner={close,receive,recover};
  return Object.freeze({prepare,acknowledge,close,inspect:()=>{
    return enter(()=>Object.freeze({sender:sender.stats(),receiver:receiver.store.stats(),pending:pending.size,acknowledged:acked.size}));
  }});
}
module.exports={createExactDeltaReceiver,createExactDeltaSender,LIMITS};
