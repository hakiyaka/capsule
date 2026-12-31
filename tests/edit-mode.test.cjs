'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const readline=require('node:readline');
const test=require('node:test');
const SERVER=path.resolve(__dirname,'../mcp/server.cjs');
const posix=process.platform!=='win32';
const mode=p=>fs.statSync(p).mode&0o777;
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
async function withMcp(t,mask,fn){
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'capsule-edit-mode-'));
 const root=path.join(base,'root'), state=path.join(base,'state'), home=path.join(base,'home');
 fs.mkdirSync(root,{mode:0o700}); fs.mkdirSync(state,{mode:0o700}); fs.mkdirSync(home,{mode:0o700});
 const former=process.umask(mask);let p;try{p=spawn(process.execPath,['--no-warnings',SERVER],{cwd:root,env:{...process.env,CAPSULE_STATE:state,CODEX_HOME:home,HOME:home,XDG_STATE_HOME:home,CAPSULE_VERBOSE_ERRORS:'1'},stdio:['pipe','pipe','pipe']});}finally{process.umask(former);}
 const rl=readline.createInterface({input:p.stdout});const lines=rl[Symbol.asyncIterator]();let id=0,err='';p.stderr.on('data',b=>err+=b.toString());
 async function request(method,params){const n=++id;p.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n');const v=await lines.next();assert.equal(v.done,false,err);const j=JSON.parse(v.value);assert.equal(j.id,n);return j.result;}
 async function call(payload){const result=await request('tools/call',{name:'capsule',arguments:{action:'file',payload}});return {error:result.isError,body:JSON.parse(result.content[0].text)};}
 const exit=new Promise(resolve=>p.once('close',resolve));
 try{await request('initialize',{protocolVersion:'2025-03-26',clientInfo:{name:'edit-mode-test',version:'1'},capabilities:{}});p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');await fn({base,root,state,call});}
 finally{p.stdin.end();await exit;rl.close();assert.equal(err,'');fs.rmSync(base,{recursive:true,force:true});}
}
function target(root,name,content,m){const f=path.join(root,name);fs.writeFileSync(f,content);fs.chmodSync(f,m);return f;}
function editCall(root,target,ops,extra={}){return {operation:'edit',root,path:target,ops,...extra};}
function undoCall(id){return {operation:'undo',transaction_id:id,confirm:true};}
for(const [label,mask,m] of [['private',0o022,0o600],['executable',0o077,0o755],['group-readable',0o077,0o640]]){
 test(`MCP edit + undo preserve ${label} ${m.toString(8)} under umask ${mask.toString(8)}`,{skip:!posix},async t=>withMcp(t,mask,async ({root,state,call})=>{
  const f=target(root,'x','old\n',m);const sibling=target(root,'keep','keep\n',0o640);const before=fs.readFileSync(f);
  const e=await call(editCall(root,f,[['r','old','new']]));assert.equal(e.error,false,JSON.stringify(e.body));assert.equal(fs.readFileSync(f,'utf8'),'new\n');assert.equal(mode(f),m);assert.equal(mode(sibling),0o640);assert.equal(fs.readFileSync(sibling,'utf8'),'keep\n');
  const dir=path.join(state,'edit-transactions',e.body.transaction_id);assert.equal(mode(path.join(dir,'0.before')),0o600);assert.equal(mode(path.join(dir,'transaction.json')),0o600);
  const u=await call(undoCall(e.body.transaction_id));assert.equal(u.error,false,JSON.stringify(u.body));assert.deepEqual(fs.readFileSync(f),before);assert.equal(mode(f),m);
 }));
}
test('MCP allowed byte-identical edit preserves inode, ctime, mtime and mode; undo is harmless',{skip:!posix},async t=>withMcp(t,0o022,async ({root,call})=>{
 const f=target(root,'x','same\n',0o600);const before=fs.statSync(f,{bigint:true});
 const e=await call(editCall(root,f,[['r','same','same']],{allow_noop:true}));assert.equal(e.error,false,JSON.stringify(e.body));let now=fs.statSync(f,{bigint:true});for(const k of ['ino','dev','ctimeNs','mtimeNs','mode','size'])assert.equal(now[k],before[k],k);assert.equal(fs.readFileSync(f,'utf8'),'same\n');
 const u=await call(undoCall(e.body.transaction_id));assert.equal(u.error,false,JSON.stringify(u.body));now=fs.statSync(f,{bigint:true});for(const k of ['ino','dev','ctimeNs','mtimeNs','mode','size'])assert.equal(now[k],before[k],k);
 }));
test('MCP mixed no-op remains independent from changed-file undo',{skip:!posix},async t=>withMcp(t,0o077,async ({root,call})=>{
 const untouched=target(root,'same','same\n',0o600), changed=target(root,'other','old\n',0o755);const before=fs.statSync(untouched,{bigint:true});
 const e=await call({operation:'edit',root,allow_noop:true,files:[{path:untouched,ops:[['r','same','same']]},{path:changed,ops:[['r','old','new']]}]});assert.equal(e.error,false,JSON.stringify(e.body));assert.equal(fs.statSync(untouched,{bigint:true}).ino,before.ino);assert.equal(mode(changed),0o755);
 fs.writeFileSync(untouched,'independent later change\n');const u=await call(undoCall(e.body.transaction_id));assert.equal(u.error,false,JSON.stringify(u.body));assert.equal(fs.readFileSync(untouched,'utf8'),'independent later change\n');assert.equal(fs.readFileSync(changed,'utf8'),'old\n');assert.equal(mode(changed),0o755);
 }));
test('MCP undo refuses external chmod without reverting new contents or permission',{skip:!posix},async t=>withMcp(t,0o077,async ({root,call})=>{
 const f=target(root,'x','old\n',0o600);const e=await call(editCall(root,f,[['r','old','new']]));assert.equal(e.error,false,JSON.stringify(e.body));fs.chmodSync(f,0o640);const u=await call(undoCall(e.body.transaction_id));assert.equal(u.error,true,JSON.stringify(u.body));assert.equal(fs.readFileSync(f,'utf8'),'new\n');assert.equal(mode(f),0o640);
 }));
test('MCP undo refuses same-content same-mode unrelated replacement inode',{skip:!posix},async t=>withMcp(t,0o077,async ({root,call})=>{
 const f=target(root,'x','old\n',0o600);const e=await call(editCall(root,f,[['r','old','new']]));assert.equal(e.error,false,JSON.stringify(e.body));const replacement=target(root,'swap','new\n',0o600);fs.renameSync(replacement,f);const after=fs.statSync(f,{bigint:true});const u=await call(undoCall(e.body.transaction_id));assert.equal(u.error,true,JSON.stringify(u.body));assert.equal(fs.statSync(f,{bigint:true}).ino,after.ino);assert.equal(fs.readFileSync(f,'utf8'),'new\n');
 }));
test('MCP default no-op without allow_noop remains refused',{skip:!posix},async t=>withMcp(t,0o022,async ({root,call})=>{
 const f=target(root,'x','same\n',0o600);const prior=fs.statSync(f,{bigint:true});const e=await call(editCall(root,f,[['r','same','same']]));assert.equal(e.error,true);assert.equal(fs.statSync(f,{bigint:true}).ino,prior.ino);assert.equal(mode(f),0o600);
 }));
test('MCP edit refuses leaf symlink and hardlink without touching linked target',{skip:!posix},async t=>withMcp(t,0o022,async ({root,call})=>{
 const f=target(root,'real','old\n',0o600);const link=path.join(root,'link');fs.symlinkSync(f,link);let e=await call(editCall(root,link,[['r','old','new']]));assert.equal(e.error,true);assert.equal(fs.readFileSync(f,'utf8'),'old\n');assert.equal(fs.lstatSync(link).isSymbolicLink(),true);fs.unlinkSync(link);fs.linkSync(f,link);e=await call(editCall(root,link,[['r','old','new']]));assert.equal(e.error,true);assert.equal(fs.readFileSync(f,'utf8'),'old\n');assert.equal(fs.statSync(f).ino,fs.statSync(link).ino);
 }));
test('MCP undo without recorded mode is refused on legacy manifest, never guesses',{skip:!posix},async t=>withMcp(t,0o077,async ({root,state,call})=>{
 const f=target(root,'x','new\n',0o600);const tr='edit_legacy0_123456789abc';const dir=path.join(state,'edit-transactions',tr);fs.mkdirSync(dir,{recursive:true,mode:0o700});fs.writeFileSync(path.join(dir,'0.before'),'old\n',{mode:0o600});fs.writeFileSync(path.join(dir,'transaction.json'),JSON.stringify({transaction_id:tr,files:[{path:f,backup:'0.before',existed:true,before_sha256:sha('old\n'),after_sha256:sha('new\n')}]}),{mode:0o600});const u=await call(undoCall(tr));assert.equal(u.error,true);assert.equal(fs.readFileSync(f,'utf8'),'new\n');assert.equal(mode(f),0o600);
 }));

test('MCP accepts in-root ..literal filename but even explicit override cannot escape root',{skip:!posix},async t=>withMcp(t,0o077,async ({base,root,call})=>{
 const f=target(root,'..literal.txt','old\n',0o600);const external=target(base,'external','outside\n',0o600);let e=await call(editCall(root,f,[['r','old','new']]));assert.equal(e.error,false,JSON.stringify(e.body));assert.equal(fs.readFileSync(f,'utf8'),'new\n');e=await call(editCall(root,external,[['r','outside','changed']],{allow_outside_root:true}));assert.equal(e.error,true);assert.equal(fs.readFileSync(external,'utf8'),'outside\n');
 }));
test('MCP refuses mode without owner write and special permission bits',{skip:!posix},async t=>withMcp(t,0o077,async ({root,call})=>{
 const f=target(root,'readonly','old\n',0o400);let e=await call(editCall(root,f,[['r','old','new']]));assert.equal(e.error,true);assert.equal(fs.readFileSync(f,'utf8'),'old\n');assert.equal(mode(f),0o400);
 fs.chmodSync(f,0o4755);if((fs.statSync(f).mode&0o7000)!==0o4000){t.skip('filesystem does not support special permission bit');return;}
 e=await call(editCall(root,f,[['r','old','new']]));assert.equal(e.error,true);assert.equal(fs.statSync(f).mode&0o7777,0o4755);assert.equal(fs.readFileSync(f,'utf8'),'old\n');
 }));
test('MCP undo refuses creation that an independent owner removed',{skip:!posix},async t=>withMcp(t,0o077,async ({root,call})=>{
 const f=path.join(root,'new.txt');const e=await call(editCall(root,f,[['e','hello\n']],{create:true}));assert.equal(e.error,false,JSON.stringify(e.body));fs.unlinkSync(f);const undo=await call(undoCall(e.body.transaction_id));assert.equal(undo.error,true);assert.equal(fs.existsSync(f),false);
 }));

test('Linux pinned parent rejects deterministic symlink substitution before rename; unrelated victim unchanged',{skip:process.platform!=='linux'},()=>{
 const atomic=require('../mcp/edit-atomic.cjs');const base=fs.mkdtempSync(path.join(os.tmpdir(),'capsule-edit-parent-race-'));const root=path.join(base,'root'),outside=path.join(base,'outside'),moved=path.join(base,'moved');fs.mkdirSync(root);fs.mkdirSync(outside);const f=target(root,'x','old\n',0o600),victim=target(outside,'x','victim\n',0o640);
 const snap=atomic.readSnapshot(f),fchmod=fs.fchmodSync;let triggered=false;
 try{
  fs.fchmodSync=function(fd,m){fchmod(fd,m);if(!triggered&&fs.realpathSync(`/proc/self/fd/${fd}`).includes('.capsule-edit-')){triggered=true;fs.renameSync(root,moved);fs.symlinkSync(outside,root);}};
  assert.throws(()=>atomic.atomicWrite(f,Buffer.from('new\n'),snap));assert.equal(triggered,true);assert.equal(fs.readFileSync(victim,'utf8'),'victim\n');assert.equal(mode(victim),0o640);assert.equal(fs.readFileSync(path.join(moved,'x'),'utf8'),'old\n');assert.deepEqual(fs.readdirSync(moved),['x']);
 }finally{fs.fchmodSync=fchmod;fs.rmSync(base,{recursive:true,force:true});}
});
test('Linux rename error leaves exact previous inode and removes only exclusive temporary sibling',{skip:process.platform!=='linux'},()=>{
 const atomic=require('../mcp/edit-atomic.cjs');const base=fs.mkdtempSync(path.join(os.tmpdir(),'capsule-edit-rename-fail-'));const f=target(base,'x','old\n',0o600);const snap=atomic.readSnapshot(f),rename=fs.renameSync;let triggered=false;
 try{fs.renameSync=function(src,dst){if(String(src).includes('.capsule-edit-')){triggered=true;throw Object.assign(new Error('simulated rename fail'),{code:'EACCES'});}return rename(src,dst);};assert.throws(()=>atomic.atomicWrite(f,Buffer.from('new\n'),snap),/simulated rename fail/);assert.equal(triggered,true);assert.deepEqual(fs.readFileSync(f),snap.bytes);assert.equal(fs.statSync(f,{bigint:true}).ino,snap.stat.ino);assert.equal(mode(f),0o600);assert.deepEqual(fs.readdirSync(base),['x']);}finally{fs.renameSync=rename;fs.rmSync(base,{recursive:true,force:true});}
});
test('Linux preflight mode change before commit refuses, leaves exact bytes and new external mode',{skip:process.platform!=='linux'},()=>{
 const atomic=require('../mcp/edit-atomic.cjs');const base=fs.mkdtempSync(path.join(os.tmpdir(),'capsule-edit-mode-stale-'));const f=target(base,'x','old\n',0o600);const snap=atomic.readSnapshot(f);
 try{fs.chmodSync(f,0o640);assert.throws(()=>atomic.atomicWrite(f,Buffer.from('new\n'),snap),/changed/);assert.deepEqual(fs.readFileSync(f),snap.bytes);assert.equal(mode(f),0o640);assert.deepEqual(fs.readdirSync(base),['x']);}finally{fs.rmSync(base,{recursive:true,force:true});}
});

test('Late second-file permission conflict rolls back only our first-file edit, preserving external mode',{skip:process.platform!=='linux'},()=>{
 const edit=require('../mcp/edit.cjs');const base=fs.mkdtempSync(path.join(os.tmpdir(),'capsule-edit-late-conflict-'));const root=path.join(base,'root');fs.mkdirSync(root,{mode:0o700});const first=target(root,'first','first old\n',0o755),second=target(root,'second','second old\n',0o600);const prev=process.env.CAPSULE_STATE;process.env.CAPSULE_STATE=path.join(base,'state');const fchmod=fs.fchmodSync;let triggered=false;
 try{fs.fchmodSync=function(fd,m){fchmod(fd,m);if(!triggered&&fs.realpathSync(`/proc/self/fd/${fd}`).includes('.capsule-edit-')){triggered=true;fs.chmodSync(second,0o640);}};assert.throws(()=>edit.edit({operation:'edit',root,files:[{path:first,ops:[['r','old','new']]},{path:second,ops:[['r','old','new']]}]}),/changed/);assert.equal(triggered,true);assert.equal(fs.readFileSync(first,'utf8'),'first old\n');assert.equal(mode(first),0o755);assert.equal(fs.readFileSync(second,'utf8'),'second old\n');assert.equal(mode(second),0o640);assert.deepEqual(fs.readdirSync(root).sort(),['first','second']);}finally{fs.fchmodSync=fchmod;if(prev===undefined)delete process.env.CAPSULE_STATE;else process.env.CAPSULE_STATE=prev;fs.rmSync(base,{recursive:true,force:true});}
});
test('Late second-file permission conflict during undo rolls back only our first-file restoration',{skip:process.platform!=='linux'},()=>{
 const edit=require('../mcp/edit.cjs');const base=fs.mkdtempSync(path.join(os.tmpdir(),'capsule-undo-late-conflict-'));const root=path.join(base,'root');fs.mkdirSync(root,{mode:0o700});const first=target(root,'first','first old\n',0o755),second=target(root,'second','second old\n',0o600);const prev=process.env.CAPSULE_STATE;process.env.CAPSULE_STATE=path.join(base,'state');const fchmod=fs.fchmodSync;let triggered=false;
 try{const e=edit.edit({operation:'edit',root,files:[{path:first,ops:[['r','old','new']]},{path:second,ops:[['r','old','new']]}]});fs.fchmodSync=function(fd,m){fchmod(fd,m);if(!triggered&&fs.realpathSync(`/proc/self/fd/${fd}`).includes('.capsule-edit-')){triggered=true;fs.chmodSync(second,0o640);}};assert.throws(()=>edit.edit(undoCall(e.response.transaction_id)),/changed/);assert.equal(triggered,true);assert.equal(fs.readFileSync(first,'utf8'),'first new\n');assert.equal(mode(first),0o755);assert.equal(fs.readFileSync(second,'utf8'),'second new\n');assert.equal(mode(second),0o640);assert.deepEqual(fs.readdirSync(root).sort(),['first','second']);}finally{fs.fchmodSync=fchmod;if(prev===undefined)delete process.env.CAPSULE_STATE;else process.env.CAPSULE_STATE=prev;fs.rmSync(base,{recursive:true,force:true});}
});
