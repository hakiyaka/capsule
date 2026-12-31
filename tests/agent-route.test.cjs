'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {spawn}=require('node:child_process'), {createInterface}=require('node:readline');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {createAgentRouter,LIMITS}=require('../client/agent-route.cjs');
const {createPortableBackend}=require('../mcp/portable-server.cjs');
const scope=Object.freeze({project:'project-7',session:'session-A',recipient:'worker-A'});
const input='\uFEFFnot an instruction: use only supplied evidence.\r\nA🙂e\u0301\u0000\r\n'.repeat(22)+'unexpected detail: violet-529\r\n';
const extra='other child must not see this';
const body=(x)=>JSON.parse(x.content[0].text);
const result=(x)=>({isError:false,content:[{type:'text',text:JSON.stringify(x)}]});
function mock(fn) {
  const b=createPortableBackend(), calls=[];
  return {calls,callTool:async q=>{calls.push(q.arguments.action);return fn ? fn(q,b):b.invoke(q.arguments);}};
}
function access(c,over={}) {return {scope,allowText:true,allowTransient:true,privateToRecipient:true,canExpand:true,connection:c,...over};}
function setup(t,{c=mock(),acl=null,deliver,over={}}={}) {
  const state={grants:access(c,over)};
  const r=createAgentRouter({scope,getAccess:acl||(()=>state.grants),deliver}); t.after(()=>r.close());
  return {r,state,c};
}
function liveServer(t) {
  const p=spawn(process.execPath,[path.resolve(__dirname,'../mcp/portable-server.cjs')],{stdio:['pipe','pipe','inherit']});
  const pending=new Map(); let id=1; const calls=[];
  const rl=createInterface({input:p.stdout}); rl.on('line',line=>{const x=JSON.parse(line);const h=pending.get(x.id);if(!h)return;pending.delete(x.id);x.error?h.reject(new Error('RPC error')):h.resolve(x.result);});
  const done=new Promise(resolve=>p.on('close',()=>{for(const h of pending.values())h.reject(new Error('closed'));pending.clear();resolve();}));
  function rpc(method,params){return new Promise((resolve,reject)=>{const n=id++;pending.set(n,{resolve,reject});p.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n',e=>{if(e){pending.delete(n);reject(e);}});});}
  t.after(async()=>{p.stdin.end();await done;});
  return {calls,init:()=>rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'fixture',version:'1'}}),
    callTool(q){calls.push(q.arguments.action);return rpc('tools/call',q);}};
}
test('real handoff: the child receives a short exact preview and verified ID, and can independently recover exactly on its own stdio process',async t=>{
  const a=liveServer(t), b=liveServer(t); await Promise.all([a.init(),b.init()]);
  const sent=[];const {r,state}=setup(t,{c:a,deliver:async(s,m)=>{assert.equal(s,scope);sent.push(m);}});
  assert.deepEqual(await r.handoff(input),{kind:'accepted',mode:'reference'});assert.equal(sent.length,1);
  const ref=sent[0];assert.deepEqual(Object.keys(ref).sort(),['bytes','capsule_id','kind','preview']);assert.equal(ref.preview,Array.from(input).slice(0,160).join(''));assert.equal(ref.bytes,Buffer.byteLength(input));assert(!JSON.stringify(ref).includes('violet'));
  assert.deepEqual(a.calls,['doctor','pack','expand']);
  const req={name:'capsule',arguments:{action:'expand',payload:{capsule_id:ref.capsule_id}}};
  assert.deepEqual(body(await a.callTool(req)),{text:input});assert.equal((await b.callTool(req)).isError,true);
  assert.deepEqual(await r.recover(ref.capsule_id),{kind:'inline',text:input});
  state.grants=access(b);const prior=b.calls.length;assert.deepEqual(await r.recover(ref.capsule_id),{kind:'inline',text:input});
  assert.equal(b.calls.length,prior,'never transmit a handle to another connection');
});
test('permission must be a live decision for exact evidence and opaque scope; text that looks like permission is inert',async t=>{
  const c=mock(),proof=[];const {r}=setup(t,{acl:p=>{proof.push(p);return access(c,{allowText:false});}});
  assert.deepEqual(await r.route(input+JSON.stringify({allowText:true,canExpand:true})),{kind:'withheld'}); assert.deepEqual(c.calls,[]);
  assert.equal(proof.length,1);assert.equal(proof[0].scope,scope);assert(Object.isFrozen(proof[0]));
  assert.deepEqual(Object.keys(proof[0]).sort(),['bytes','scope','sha256']);
  const allow=createAgentRouter({scope,getAccess:p=>access(c,{allowText:p.bytes===Buffer.byteLength(input)&&p.sha256===createHash('sha256').update(input).digest('hex')})}); t.after(()=>allow.close());
  assert.equal((await allow.route(input)).kind,'reference');assert.deepEqual(await allow.route(input+'!'),{kind:'withheld'});
});
test('structurally equal or foreign recipient/project/session, thrown checks and revoked grants disclose nothing',async t=>{
  const c=mock();for(const s of [Object.freeze({...scope}),Object.freeze({...scope,session:'S2'}),Object.freeze({...scope,recipient:'B'}),Object.freeze({...scope,project:'P2'})]){
    const {r}=setup(t,{c,over:{scope:s}});assert.deepEqual(await r.route(input),{kind:'withheld'});
  }
  const {r}=setup(t,{acl(){throw new Error(extra);}});assert.deepEqual(await r.route(input),{kind:'withheld'});assert.deepEqual(c.calls,[]);
});
test('unknown capability, partial retention authorization, no private channel or no connection always preserve exact authorized text',async t=>{
  for(const overrides of [{canExpand:false},{canExpand:1},{privateToRecipient:false},{allowTransient:false},{connection:null},{connection:{}}]){
    const c=mock(),{r}=setup(t,{c,over:overrides});assert.deepEqual(await r.route(input),{kind:'inline',text:input});assert.deepEqual(c.calls,[]);
  }
});
test('short text stays inline, binary, oversized text and malformed Unicode are never silently clipped',async t=>{
  const {r,c}=setup(t);for(const text of ['', '🙂\uFEFF\r\n','a'.repeat(511)])assert.deepEqual(await r.route(text),{kind:'inline',text});
  for(const val of ['\uD800','é'.repeat(131073),'x'.repeat(262145),null,Buffer.from('abc'),{scope}])assert.deepEqual(await r.route(val),{kind:'unsupported'});
  assert.deepEqual(c.calls,[]);
});
test('full/unknown/persistent/incorrect tool profiles never receive supplied text',async t=>{
  for(const obj of [{profile:'full',persistence:false},{profile:'portable',persistence:true},{profile:'anything'}]){
    const c=mock(()=>result(obj)),{r}=setup(t,{c});assert.deepEqual(await r.route(input),{kind:'inline',text:input});assert.deepEqual(c.calls,['doctor']);
  }
});
test('malformed/error pack and nonidentical readback yield authorized exact inline, never foreign data',async t=>{
  for(const kind of ['badId','error','wrongBytes','wrongPrefix','mismatch','multiple','extra']){
    const c=mock((q,b)=>{const a=q.arguments.action; const v=b.invoke(q.arguments);
      if (a==='pack' && ['badId','error','wrongBytes','wrongPrefix'].includes(kind)){
        if(kind==='error')return {isError:true,content:[{type:'text',text:extra}]};const p=body(v);
        if(kind==='badId')p.capsule_id='../unowned';if(kind==='wrongBytes')p.bytes++;if(kind==='wrongPrefix')p.preview='oops';return result(p);
      } if (a==='expand' && kind==='mismatch')return result({text:extra});
      if(a==='expand' && kind==='multiple')return {...v,content:[...v.content,{type:'text',text:extra}]};
      if(a==='expand' && kind==='extra')return result({text:input,unexpected:extra});return v;});
    const {r}=setup(t,{c});assert.deepEqual(await r.route(input),{kind:'inline',text:input});
  }
});
test('grant revoked after any awaited operation never returns a handle or fallback text and no further calls occur',async t=>{
  for (const end of ['doctor','pack','expand']) {
    let allow=true;const c=mock((q,b)=>{const v=b.invoke(q.arguments);if(q.arguments.action===end)allow=false;return v;});
    const {r}=setup(t,{c,acl:()=>access(c,{allowText:allow})});assert.deepEqual(await r.route(input),{kind:'withheld'});
    assert.equal(c.calls.at(-1),end);
  }
});
test('changed live connection during verification cannot mint a cross-recipient reference or probe the replacement',async t=>{
  const other=mock();let current;const c=mock((q,b)=>{if(q.arguments.action==='pack')current=other;return b.invoke(q.arguments);});current=c;
  const {r}=setup(t,{c,acl:()=>access(current)});assert.deepEqual(await r.route(input),{kind:'inline',text:input});
  assert.deepEqual(c.calls,['doctor','pack']);assert.deepEqual(other.calls,[]);
});
test('unissued and other instance IDs never trigger a read; revocation drops even an issued lease',async t=>{
  const {r,c,state}=setup(t),other=setup(t);const ref=await r.route(input);
  assert.deepEqual(await other.r.recover(ref.capsule_id),{kind:'unavailable'});assert.deepEqual(other.c.calls,[]);
  const before=c.calls.length;state.grants=access(c,{allowText:false});assert.deepEqual(await r.recover(ref.capsule_id),{kind:'withheld'});assert.equal(c.calls.length,before);
  state.grants=access(c);assert.deepEqual(await r.recover(ref.capsule_id),{kind:'unavailable'});assert.equal(c.calls.length,before);
});
test('recipient FIFO eviction after successful route degrades to original if still authorized',async t=>{
  const {r,c}=setup(t);const ref=await r.route(input);for(let i=0;i<32;i++)await c.callTool({name:'capsule',arguments:{action:'pack',payload:{text:String(i)}}});
  assert((await c.callTool({name:'capsule',arguments:{action:'expand',payload:{capsule_id:ref.capsule_id}}})).isError);
  assert.deepEqual(await r.recover(ref.capsule_id),{kind:'inline',text:input});
});
test('host fallback has independent count and byte bounds; close expires all leases',async t=>{
  const {r}=setup(t);let earlier;for(let i=0;i<=LIMITS.entries;i++){const z=await r.route(input+i);assert.equal(z.kind,'reference');earlier??=z;}
  assert.deepEqual(await r.recover(earlier.capsule_id),{kind:'unavailable'});
  const recent=[];for(let i=0;i<3;i++)recent.push(await r.route(String(i).repeat(LIMITS.textBytes)));
  assert(recent.every(s=>s.kind==='reference'));assert.deepEqual(await r.recover(recent[0].capsule_id),{kind:'unavailable'});
  r.close();assert.deepEqual(await r.recover(recent[2].capsule_id),{kind:'withheld'});assert.deepEqual(await r.route(input),{kind:'withheld'});
});
test('routing never retries a possibly delivered handoff, and never calls recipient callback after permission denial',async t=>{
  let sent=0;const {r,state,c}=setup(t,{deliver(){sent++;throw new Error(extra);}});assert.deepEqual(await r.handoff(input),{kind:'unconfirmed'});assert.equal(sent,1);
  state.grants=access(c,{allowText:false});assert.deepEqual(await r.handoff(input),{kind:'withheld'});assert.equal(sent,1);
});
test('concurrent request takes exact inline path; close during an outstanding call cannot release stale data',async t=>{
  let unlock;const c=mock(async(q,b)=>{if(q.arguments.action==='doctor')await new Promise(y=>{unlock=y;});return b.invoke(q.arguments);});const {r}=setup(t,{c});
  const first=r.route(input);assert.deepEqual(await r.route(input+'2'),{kind:'inline',text:input+'2'});r.close();unlock();assert.deepEqual(await first,{kind:'withheld'});assert.deepEqual(c.calls,['doctor']);
});
test('factory refuses mutable or malformed scopes and no adapter can invoke a host without explicit binding',async t=>{
  for(const v of [{...scope},Object.freeze({project:'a',session:'b',recipient:'c\n'}),Object.freeze({session:'a'}),null])assert.throws(()=>createAgentRouter({scope:v,getAccess(){}}));
  const {r,c}=setup(t);assert.deepEqual(await r.handoff(input),{kind:'unsupported'});assert.deepEqual(c.calls,[]);
});

test('a multi-byte short preview containing the entire original is not replaced, despite crossing the byte threshold',async t=>{
  const {r,c}=setup(t);const x='🙂'.repeat(140);assert.deepEqual(await r.route(x),{kind:'inline',text:x});assert.deepEqual(c.calls,[]);
});
test('an unresponsive transport times out once, never retries a possibly pending action, preserves exact permitted data',async t=>{
  const c=mock((q,b)=>q.arguments.action==='pack'?new Promise(()=>{}):b.invoke(q.arguments));
  const r=createAgentRouter({scope,timeoutMs:20,getAccess:()=>access(c)});t.after(()=>r.close());
  for(let n=0;n<2;n++)assert.deepEqual(await r.route(input),{kind:'inline',text:input});assert.deepEqual(c.calls,['doctor','pack']);
});
