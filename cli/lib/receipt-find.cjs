'use strict';
// Explicit, read-only evidence from an existing standalone CLI receipt.
// No command execution, source-file reads, archive listing or cross-state fallback.
const store = require('./capture-store.cjs');
const ID=/^(?:capsule:)?([0-9a-f]{32})$/;
const MAX_EXCERPT=256, MAX_RESPONSE=2304;
const BAD=/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]|\r(?!\n)/u;
const fail=(msg)=>{const e=new Error(msg);e.code='ERR_CAPSULE_FIND';throw e;};
const validText=b=>{const s=b.toString('utf8');return Buffer.from(s,'utf8').equals(b)&&!BAD.test(s);};
function literal(s) {
  if(typeof s!=='string'||!s.length||Buffer.byteLength(s)>MAX_EXCERPT||
     /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(s)||
     Buffer.from(s,'utf8').toString('utf8')!==s) fail('invalid literal; use 1–256 bytes of plain UTF-8 on one line');
  return Buffer.from(s,'utf8');
}
function parse(args) {
  const end=args.length;
  const seen=new Set(), o={stream:'both',limit:3};
  for (let i=0;i<end;++i) {
    const k=args[i];
    if(k==='--') fail('find accepts only an existing receipt, not filenames or a command');
    if(!k.startsWith('--')&&!o.id) {
      const m=ID.exec(k);if(!m)fail('invalid receipt');o.id=m[1];continue;
    }
    if(seen.has(k)||i+1>=end) fail('invalid evidence option');
    seen.add(k); const v=args[++i];
    if(k==='--literal') o.needle=literal(v);
    else if(k==='--stream'&&['stdout','stderr','both'].includes(v))o.stream=v;
    else if(k==='--limit'&&/^[1-5]$/.test(v))o.limit=Number(v);
    else if(k==='--state'&&v) o.state=v;
    else fail('invalid evidence option');
  }
  if(!o.needle||!o.state||!o.id)fail('state, receipt and literal required');
  return o;
}
// Indices are byte offsets from the start of each original stream, not code
// points, normalized text or a concatenated stdout/stderr display.
const continuation=(buf,i)=>i<buf.length&&(buf[i]&0xc0)===0x80;
function excerpt(buf,from,to,m,needleSize) {
  let a=from,b=to;
  if(to-from>MAX_EXCERPT) {
    // Ensure exact literal is included, even when nearly the full window.
    a=Math.max(from,m-Math.floor((MAX_EXCERPT-needleSize)/2));
    while(a<m&&continuation(buf,a))++a;
    b=Math.min(to,a+MAX_EXCERPT);
    while(b>m+needleSize&&continuation(buf,b))--b;
  }
  return {offset:a,bytes:b-a,text:buf.subarray(a,b).toString('utf8')};
}
function select(capture,id,o) {
  const selected=o.stream==='both'?['stdout','stderr']:[o.stream];
  // Never call a partially scanned binary stream "no match". Existing raw
  // expand remains available to callers with that exact receipt/state.
  if(selected.some(s=>!validText(capture[s]))) fail('selected stream is not supported plain UTF-8');
  let count=0;const hits=[];
  for(const stream of selected) {
    const b=capture[stream]; let from=0,line=1;
    while(from<b.length) {
      const nl=b.indexOf(10,from), physicalEnd=nl<0?b.length:nl;
      const to=nl>=0&&physicalEnd>from&&b[physicalEnd-1]===13?physicalEnd-1:physicalEnd;
      const row=b.subarray(from,to), relative=row.indexOf(o.needle);
      if(relative>=0) {
        count++;
        if(hits.length<o.limit) {
          const m=from+relative, sub=excerpt(b,from,to,m,o.needle.length);
          hits.push({stream,line,offset:from,bytes:to-from,match_offset:m,
            excerpt_offset:sub.offset,excerpt_bytes:sub.bytes,text:sub.text,
            ...(sub.offset!==from||sub.bytes!==to-from?{clipped:true}:{})});
        }
      }
      if(nl<0)break;
      from=nl+1;line++;
    }
  }
  const result={receipt:'capsule:'+id,declared_status:{code:capture.code,signal:capture.signal},
    matching_lines:count,omitted_lines:count-hits.length,hits};
  // JSON escaping can increase the serialized size. Never hide omitted rows.
  while(Buffer.byteLength(JSON.stringify(result)+'\n')>MAX_RESPONSE&&hits.length) {
    hits.pop();result.omitted_lines=count-hits.length;
  }
  return result;
}
const write=(s,b)=>new Promise((resolve,reject)=>s.write(b,e=>e?reject(e):resolve()));
async function find(args) {
  const o=parse(args),capture=store.readCapture(o.state,o.id);
  await write(process.stdout,JSON.stringify(select(capture,o.id,o))+'\n');
}
module.exports={find,parse,select,MAX_EXCERPT,MAX_RESPONSE};
