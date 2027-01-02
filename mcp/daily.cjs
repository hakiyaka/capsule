"use strict";
// A per-conversation index of immutable archive IDs and visible line ranges.
// No source text is copied to the index. Cache failure always keeps the view.
const path=require("node:path"),storage=require("./storage.cjs"),core=require("./core.cjs");
const {cheaper}=require("./token-cost.cjs");
const hash=storage.sha256;
const signal=/\b(?:error|exception|fatal|warning|failed|failure|fail|assertionerror|panic|warn|timeout|skipped|denied|not found|hata|todo|truncated|passed|finished|completed|exit|result|cancelled|status|pending|interrupted)\b|not ok\b|uyarı|başarısız|^\s*(?:at |#|Traceback|Tests:|Caused by:|[+-]{3})/iu;
const cut=/…\s*[\d,]+\s+tokens truncated\s*…|output (?:was |has been )?truncated|output exceeded available|more lines hidden/i;
function literal(command, intent="") {
  const full=/(?:\b(?:verbatim|unabridged|raw output|full output|complete output|exact output)\b|(?:tam|eksiksiz|ham) çıktı)/iu;
  if(full.test(command)||full.test(intent)||/\b(?:benchmark|performance|profil(?:e|ing)|latency|duration|elapsed|timing|wall[ -]?time)\b/i.test(intent))return true;
  // File names and search patterns are not timing requests. Retain actual
  // measurement commands, flags and explicit user intent.
  return /(?:^|[\s;&|])(?:measure-command|time|hyperfine|benchmark|bench|profile|profiling|performance|latency|timing|duration|elapsed|wall-time|--(?:profile|timing|benchmark|duration|performance))(?:$|[\s;=&|])/i.test(command);
}
function protectedText(s) {
  return /[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]|⟦|⟧|-----BEGIN [A-Z ]*PRIVATE KEY-----|"(?:api[_-]?key|access[_-]?token|password|secret|authorization|cookie|private[_-]?key)"\s*:/i.test(s) ||
    require("./unified.cjs").redact(s)!==s || require("./compat.cjs").redact(s)!==s;
}
function ranges(s) {
  const rows=s.split("\n"),out=[];
  for(let i=0;i<rows.length;){
    const m=/^([1-9]\d{0,6})([:| ])(?=\D)/.exec(rows[i]);
    if(!m||signal.test(rows[i])){out.push(rows[i++]);continue;}
    let j=i;
    while(j<rows.length&&rows[j].startsWith((+m[1]+j-i)+m[2])&&!signal.test(rows[j]) &&
      !/^\d+[:| ]\d/.test(rows[j]))j++;
    if(j-i>=8){
      out.push("⟦lines "+m[1]+".."+(+m[1]+j-i-1)+" "+JSON.stringify(m[2])+"⟧");
      while(i<j){out.push(rows[i].slice(rows[i].indexOf(m[2])+1));i++;}
    }else while(i<j)out.push(rows[i++]);
  }
  return out.join("\n");
}
function paths(s) {
  if(s.includes("@@")||!/[\\/]/.test(s))return s;
  const re=/(?:[A-Za-z]:)?(?:[\p{L}\p{N}_@.-]+[\\/]){2,}[\p{L}\p{N}_.-]+(?=:\d+[:|-])/gu;
  const rows=s.split("\n"),counts=new Map(),keys=new Map();
  const skip=row=>row.length>3000||signal.test(row)||row.includes("⟦");
  for(const row of rows)if(!skip(row))for(const m of row.matchAll(re))counts.set(m[0],(counts.get(m[0])||0)+1);
  for(const [key,n] of counts)if(n>=4&&key.length>=22&&keys.size<24)keys.set(key,"@@"+(keys.size+1));
  if(!keys.size)return s;
  return [...keys].map(([k,v])=>v+"="+k).join("\n")+"\n"+
    rows.map(row=>skip(row)?row:row.replace(re,k=>keys.get(k)||k)).join("\n");
}
function verified(id,sha) {
  if(!/^cap_[a-f0-9]{16}$/.test(id))return null;
  const text=core.loadCapsule(id).text;
  return hash(text)===sha && id==="cap_"+sha.slice(0,16) ? text : null;
}
function archiveRows(entry) {
  const raw=verified(entry.id,entry.sha);
  return raw===null?null:raw.split("\n");
}
function repeated(rows,entries) {
  // Cheap fingerprints select possible matches. Reload and compare the
  // original source lines before emitting a reference, including after restart.
  const lookup=new Map();
  const hashes=rows.map(s=>s.length>=10&&!signal.test(s)?hash(s).slice(0,16):null);
  const wanted=new Set(hashes.filter(Boolean));
  let scanned=0;
  for(const entry of entries){
    if(!entry.keys.some(k=>wanted.has(k)))continue;
    if(++scanned>12)break;
    let source;
    try{source=archiveRows(entry);}catch{continue;}
    if(!source)continue;
    for(const [start,end] of entry.ranges){
      if(start<0||end>source.length)continue;
      for(let j=start;j<end;j++){
        const line=source[j];
        if(line.length<10||!wanted.has(hash(line).slice(0,16)))continue;
        const hits=lookup.get(line)||[];
        if(hits.length<6)hits.push({source,j,end,id:entry.id});
        lookup.set(line,hits);
      }
    }
  }
  const result=[];
  for(let i=0;i<rows.length;){
    let best=0,ref;
    for(const hit of lookup.get(rows[i])||[]){
      let n=0,chars=0;
      while(i+n<rows.length&&hit.j+n<hit.end&&rows[i+n]===hit.source[hit.j+n]&&!signal.test(rows[i+n])&&!cut.test(rows[i+n])){
        chars+=rows[i+n].length;n++;
      }
      if(n>best&&chars>=200&&(n>=3||chars>=480)){
        best=n;ref="⟦same "+hit.id+" lines "+(hit.j+1)+"-"+(hit.j+n)+"⟧";
      }
    }
    if(best){result.push(ref);i+=best;}
    else result.push(rows[i++]);
  }
  return result.join("\n");
}
function indexEntry(raw,id,view) {
  const visible=new Set(view.split("\n")), spans=[],keys=new Set();
  const rows=raw.split("\n");
  for(let i=0;i<rows.length&&keys.size<640;i++){
    const line=rows[i];
    if(!visible.has(line)||signal.test(line)||cut.test(line))continue;
    if(line.length>=10)keys.add(hash(line).slice(0,16));
    if(spans.at(-1)?.[1]===i)spans.at(-1)[1]++;
    else spans.push([i,i+1]);
  }
  return {id,sha:hash(raw),ranges:spans,keys:[...keys]};
}
function compact({raw,view,id,session,host,cwd,render=s=>s,original=view,blocks=true,partial=false}) {
  if(!session || !host || !id || !view || view.length<500 || raw.length>200000 ||
     protectedText(raw) || (!partial && cut.test(raw)) || protectedText(view) || process.env.CAPSULE_DAILY==="0")return view;
  try{
    const entry=indexEntry(raw,id,view);
    if(verified(id,entry.sha)!==raw)return view;
    const key=hash(JSON.stringify([host,session,cwd]));
    const file=path.join(core.stateRoot(),"daily",key+".json");
    const recent=()=>storage.readJson(file,[]).filter(x=>x.at>Date.now()-86400000).slice(0,48);
    let best=view;
    function consider(value) {
      if(value!==best && cheaper(best===view?original:render(best),render(value)))best=value;
    }
    if(blocks)consider(repeated(view.split("\n"),recent()));
    consider(ranges(best));
    consider(paths(best));
    if(blocks){
      // Never build chains of references. Only index verbatim lines.
      const record=best===view?entry:indexEntry(raw,id,best);
      if(record.keys.length) storage.withLock(file,()=>{
        const prev=recent().filter(x=>x.id!==id);
        storage.writeJsonAtomic(file,[{...record,at:Date.now()},...prev.slice(0,47)],{mode:0o600});
      });
    }
    return best;
  }catch{return view;}
}
// Keep metadata and text in the same block, with an unambiguous first line.
// Only automatic, successful, generic text responses may use this encoding.
function plain(response) {
  const {output,...header}=response;
  return "Capsule "+JSON.stringify(header)+"\n"+output;
}
module.exports={compact,literal,cut,ranges,paths,protectedText,plain};
