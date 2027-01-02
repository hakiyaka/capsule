"use strict";
const fs=require("node:fs"), path=require("node:path");
const {sha256,readJson,writeJsonAtomic,withLock}=require("./storage.cjs");
const usage=require("./usage.cjs");
const checksum=(session,value)=>sha256(session+"\0"+value);
function outgoing(content) {
  const session=usage.sessionKey();
  if(!session)return {};
  return {delivery_state:"local",output_hash:checksum(session,JSON.stringify(content.map(b=>
    b.type==="text"?b.text:{type:b.type,mime:b.mimeType,hash:sha256(b.data||"")})))};
}
function hookEvidence(input,original,shown) {
  const id=input.tool_use_id||input.call_id||input.tool_call_id;
  const session=usage.sessionKey();
  if(!session||typeof id!=="string"||!id||!shown)return {};
  return {receipt_key:checksum(session,id),raw_hash:checksum(session,original),output_hash:checksum(session,shown)};
}
function revise(file,match) {
  const apply=(data,save)=>{
    let changed=false;
    for(const row of (data?.events||[]).slice(-256)){
      const update=match(row);
      if(!update)continue;
      changed=true;
      if(!save)return true;
      Object.assign(row,update);
    }
    if(save&&changed)writeJsonAtomic(file,data);
    return changed;
  };
  if(!apply(readJson(file,null),false))return false;
  return withLock(file,()=>apply(readJson(file,null),true));
}
// An exact, session-scoped client observation is useful evidence, not proof
// that a provider consumed those tokens. Never correlate by size or time.
function reconcile(file,observations) {
  const session=usage.sessionKey();
  if(!session||!observations.length)return false;
  const hashes=new Map();
  for(const {id,text} of observations){
    if(!id||typeof text!=="string")continue;
    const key=checksum(session,id),digest=checksum(session,text);
    hashes.set(key,hashes.has(key)&&hashes.get(key)!==digest?null:digest);
  }
  return revise(file,row=>{
    if(row?.session_id!==session||row.delivery_state!=="proposed"||
       row.host!==usage.fields().host||!hashes.get(row.receipt_key))return;
    const digest=hashes.get(row.receipt_key);
    if(digest===row.output_hash)return {effective:true,delivery_state:"observed"};
    if(digest===row.raw_hash)return {effective:true,delivery_state:"observed",raw_observed:true,
      emitted_chars:row.raw_chars,avoided_chars:0,net_chars:0};
  });
}
function transcript(file,session) {
  if(!session||typeof file!=="string"||!path.isAbsolute(file)||!file.endsWith(".jsonl"))return [];
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!stat?.isFile())return [];
  const length=Math.min(262144,stat.size),buf=Buffer.alloc(length),fd=fs.openSync(file,"r");
  let codexSession;
  try{
    const header=Buffer.alloc(Math.min(8192,stat.size));
    fs.readSync(fd,header,0,header.length,0);
    const first=header.toString("utf8").split("\n",1)[0];
    try{
      const start=JSON.parse(first);
      if(start.type==="session_meta")codexSession=start.payload?.id;
    }catch{
      // Codex can embed long instructions after the ID in the first row.
      codexSession=/^\{(?:"timestamp":"[^"]*",)?"type":"session_meta","payload":\{"id":"([a-zA-Z0-9_-]+)"/.exec(first)?.[1];
    }
    fs.readSync(fd,buf,0,length,stat.size-length);
  }finally{fs.closeSync(fd);}
  const rows=buf.toString("utf8").split("\n").slice(stat.size>length?1:0);
  const out=[];
  // No ambient directory scans. Only the tail supplied by this hook host.
  for(const line of rows){
    let event;
    try{event=JSON.parse(line);}catch{continue;}
    const r=event?.payload;
    if(codexSession===session && event?.type==="response_item"&&["function_call_output","custom_tool_call_output"].includes(r?.type)){
      out.push({id:r.call_id,text:r.output});
    }else if(event?.sessionId===session && Array.isArray(event.message?.content)){
      for(const item of event.message.content)if(item?.type==="tool_result")
        out.push({id:item.tool_use_id,text:item.content});
    }
  }
  return out;
}
function acknowledge(file,receipt) {
  const session=usage.sessionKey();
  if(!session||!receipt?.delivery_id||!receipt.output_hash)return false;
  return revise(file,row=>row?.session_id===session&&row.host===usage.fields().host&&
    row.delivery_id===receipt.delivery_id&&row.output_hash===receipt.output_hash&&
    row.delivery_state==="local"?{delivery_state:"observed"}:null);
}
module.exports={hookEvidence,reconcile,transcript,outgoing,acknowledge};
