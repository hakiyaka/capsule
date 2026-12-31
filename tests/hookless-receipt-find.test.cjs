'use strict';
const {test,after}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const cli=path.join(__dirname,'../bin/capsule-cli.cjs');
const store=require('../cli/lib/capture-store.cjs');
const {select,parse,MAX_RESPONSE}=require('../cli/lib/receipt-find.cjs');
const linux=process.platform==='linux'&&fs.existsSync('/proc/self/fd');
const top=fs.mkdtempSync(path.join(os.tmpdir(),'cap-find-test-'));
after(()=>fs.rmSync(top,{recursive:true,force:true}));
const scratch=(name)=>{const p=path.join(top,name);fs.mkdirSync(p,0o700);return p;};
const invoke=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:null,timeout:20000});
const decoded=r=>{assert.equal(r.status,0,r.stderr.toString());return JSON.parse(r.stdout);};
const capture=(stdout,stderr=Buffer.alloc(0),code=23)=>({stdout,stderr,code,signal:null});
const data=Buffer.from('\ufeffbefore\r\nQV-870 same-ish\r\nQV-871 🌘\r\nQuoted QV-871 "path"\\end');
const err=Buffer.from('WARN QV-871\r\n');
const opts=(q,stream='both',limit='3')=>parse(['--state','state','0'.repeat(32),'--literal',q,'--stream',stream,'--limit',limit]);
function assertFail(r){assert.notEqual(r.status,0);assert.equal(r.stdout.length,0);assert(!r.stderr.includes(Buffer.from('QV-871')));}
function record(s,id){return path.join(s,'s'+id[0],'capture');}
test('literal exact, separate stream identity, BOM and CRLF offsets',()=>{
 const item=capture(data,err),j=select(item,'0'.repeat(32),opts('QV-871'));
 assert.equal(j.matching_lines,3);assert.equal(j.omitted_lines,0);
 assert.deepEqual(j.declared_status,{code:23,signal:null});
 assert.deepEqual(j.hits.map(h=>h.stream),['stdout','stdout','stderr']);
 assert.deepEqual(j.hits.map(h=>h.line),[3,4,1]);
 for(const h of j.hits){
  const b=item[h.stream];
  assert.equal(b.subarray(h.match_offset,h.match_offset+6).toString(),'QV-871');
  assert.equal(b.subarray(h.excerpt_offset,h.excerpt_offset+h.excerpt_bytes).toString(),h.text);
  assert(!h.text.endsWith('\r'));
 }
});
test('literal long UTF8 full needle preserved with bounded exact excerpt',()=>{
 const literal='🌘'.repeat(64),buf=Buffer.from('前'.repeat(500)+literal+'後'.repeat(500)+'\r\n');
 const j=select(capture(buf),'0'.repeat(32),opts(literal));
 assert.equal(j.hits[0].text,literal);assert.equal(j.hits[0].excerpt_bytes,256);
 assert.equal(j.hits[0].match_offset,1500); assert.equal(j.hits[0].clipped,true);
});
test('single-line repeated literal counted by matching lines, omitted bounded/absent clear',()=>{
 const buf=Buffer.from('AA AA AA\n'+('AA unique line\n'.repeat(30)));
 const j=select(capture(buf),'0'.repeat(32),opts('AA','stdout','2'));
 assert.equal(j.matching_lines,31);assert.equal(j.omitted_lines,29);assert.equal(j.hits.length,2);
 const no=select(capture(buf),'0'.repeat(32),opts('absent'));
 assert.equal(no.matching_lines,0);assert.equal(no.omitted_lines,0);assert.deepEqual(no.hits,[]);
});
test('serialized JSON byte bound even escaped content; no concealed omitted rows',()=>{
 const b=Buffer.from(('A'+('"\\'.repeat(124))+'\n').repeat(10));
 const j=select(capture(b),'0'.repeat(32),opts('A','stdout','5'));
 assert(Buffer.byteLength(JSON.stringify(j)+'\n')<=MAX_RESPONSE);
 assert.equal(j.omitted_lines,10-j.hits.length);assert(j.hits.length>0);
});
test('reject controls, newline and ambiguous parsing; invalid UTF8 not no-match',()=>{
 for(const bad of ['a\nb','\u0000','\u202e','', 'x'.repeat(257),'\ud800'])assert.throws(()=>opts(bad));
 assert.throws(()=>parse(['--state','a','0'.repeat(32),'--literal','needle','--','echo']));
 assert.throws(()=>parse(['--state','a','0'.repeat(32),'--literal','a','--literal','b']));
 assert.equal(select(capture(Buffer.from('text -- flag')),'0'.repeat(32),opts('--')).hits[0].match_offset,5);
 assert.throws(()=>select(capture(Buffer.from([0xff])),'0'.repeat(32),opts('ok')),/not supported/);
});
test('actual old receipt survives source mutation and exact recovery, no write', {skip:!linux},()=>{
 const d=scratch('positive'),s=path.join(d,'state'),out=path.join(d,'out'),er=path.join(d,'err');
 const stdout=Buffer.concat([Buffer.from('routine check\n'.repeat(300)),data]);fs.writeFileSync(out,stdout,{mode:0o600});fs.writeFileSync(er,err,{mode:0o600});
 const initial=invoke('view','--state',s,'--code','23','--match','QV-871','--',out,er);
 assert.equal(initial.status,0);assert.deepEqual(initial.stderr,err);
 const id=initial.stdout.toString().match(/^capsule:([0-9a-f]{32})$/m)[1];
 const saved=fs.readFileSync(record(s,id)), before=fs.statSync(record(s,id));
 fs.writeFileSync(out,'CHANGED');fs.writeFileSync(er,'OTHER');
 const j=decoded(invoke('find','--state',s,id,'--literal','Quoted'));
 assert.equal(j.matching_lines,1); assert.match(j.hits[0].text,/Quoted QV-871/);
 assert.deepEqual(invoke('expand','--state',s,id,'--stream','stdout').stdout,stdout);
 assert.deepEqual(invoke('expand','--state',s,id,'--stream','stderr').stdout,err);
 assert.deepEqual(decoded(invoke('expand','--state',s,id,'--stream','status')),{code:23,signal:null});
 assert.deepEqual(fs.readFileSync(record(s,id)),saved);assert.equal(fs.statSync(record(s,id)).mtimeMs,before.mtimeMs);
});
test('foreign ID/malformed/stale/corrupt receipt, state scope and traversal are denied', {skip:!linux},()=>{
 const d=scratch('negative'),s=path.join(d,'state'),other=path.join(d,'other'),item=capture(data,err);
 const id=store.saveCapture(s,item);store.saveCapture(other,item);
 const find=(state,rec,...extra)=>invoke('find','--state',state,rec,'--literal','QV-871',...extra);
 assertFail(find(other,id)); assertFail(find(s,'0'.repeat(32)));assertFail(find(s,'../../outside'));
 assertFail(find(s,id,'--','x'));assertFail(find(s,id,'--stream','outside'));
 assertFail(find(path.join(s,'..','other'),id));
 const rec=record(s,id),b=fs.readFileSync(rec);b[b.length-1]^=1;fs.writeFileSync(rec,b);
 assertFail(find(s,id));fs.unlinkSync(rec);assertFail(find(s,id));
});
test('unsafe state mode/symlink/hardlink cannot expose receipt; no raw stdout', {skip:!linux},()=>{
 const d=scratch('modes'),s=path.join(d,'state'),id=store.saveCapture(s,capture(data,err));
 const find=(state)=>invoke('find','--state',state,id,'--literal','QV-871');
 fs.chmodSync(s,0o755);assertFail(find(s));fs.chmodSync(s,0o700);
 const alias=path.join(d,'alias');fs.symlinkSync(s,alias);assertFail(find(alias));
 const rec=record(s,id),link=path.join(d,'record-copy');fs.linkSync(rec,link);assertFail(find(s));fs.unlinkSync(link);
 const moved=path.join(d,'moved');fs.renameSync(rec,moved);fs.symlinkSync(moved,rec);assertFail(find(s));
});
test('stock view remains binary/JSONL and short/raw fallback, oversize refused', {skip:!linux},()=>{
 const d=scratch('fallback'),state=path.join(d,'state'),out=path.join(d,'out'),er=path.join(d,'err');
 fs.writeFileSync(er,'WARN', {mode:0o600});
 const call=()=>invoke('view','--state',state,'--code','23','--match','KEY','--',out,er);
 for(const b of [Buffer.from('short KEY'),Buffer.concat([Buffer.alloc(200,255),Buffer.from('KEY')]),Buffer.from(('{"k":"KEY"}\n').repeat(300))]){
  fs.writeFileSync(out,b,{mode:0o600});const r=call();assert.equal(r.status,0);assert.deepEqual(r.stdout,b);assert.equal(r.stderr.toString(),'WARN');assert(!fs.existsSync(state));
 }
 fs.writeFileSync(out,Buffer.alloc(store.MAX_BYTES+1,65)); assertFail(call());
});
test('stock full state archive returns original completed stdout/stderr without fake receipt', {skip:!linux},()=>{
 const d=scratch('full'),s=path.join(d,'state'),o=path.join(d,'out'),e=path.join(d,'err');
 for(let i=0;i<store.MAX_ENTRIES;i++)store.saveCapture(s,capture(Buffer.from('initial'+i)));
 const stdout=Buffer.from('routine\n'.repeat(800)+'KEY end');fs.writeFileSync(o,stdout,{mode:0o600});fs.writeFileSync(e,err,{mode:0o600});
 const r=invoke('view','--state',s,'--code','23','--match','KEY','--',o,e);
 assert.equal(r.status,0);assert.deepEqual(r.stdout,stdout);assert.deepEqual(r.stderr,err);
});

test('query-view is not published and find cannot initialize a new state', {skip:!linux},()=>{
 const d=scratch('none'),s=path.join(d,'state');
 assertFail(invoke('query-view','--state',s,'--code','23','--literal','KEY','--','missing','missing2'));
 assertFail(invoke('find','--state',s,'0'.repeat(32),'--literal','KEY'));
 assert(!fs.existsSync(s));
});
test('searching a stored invalid UTF8 stream refuses instead of claiming no match',{skip:!linux},()=>{
 const d=scratch('binary'),s=path.join(d,'state');
 const id=store.saveCapture(s,capture(Buffer.from([255,0,65]),Buffer.from('WARN')));
 assertFail(invoke('find','--state',s,id,'--literal','absent','--stream','stdout'));
 assertFail(invoke('find','--state',s,id,'--literal','absent','--stream','both'));
 const j=decoded(invoke('find','--state',s,'capsule:'+id,'--literal','WARN','--stream','stderr'));
 assert.equal(j.matching_lines,1);assert.equal(j.hits[0].stream,'stderr');
});
