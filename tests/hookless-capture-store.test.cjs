'use strict';
const { test } = require('node:test');
const a = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const runFile = promisify(execFile);
const apiPath = require.resolve('../cli/lib/capture-store.cjs');
const { validateStateDir, saveCapture, readCapture, MAX_BYTES, MAX_ENTRIES } = require(apiPath);
const linux = process.platform === 'linux' && fs.existsSync('/proc/self/fd');
const local = (title, run) => test(title, { skip: !linux }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capsule-hookless-state-test-'));
  t.after(() => fs.rmSync(dir, { force:true, recursive:true }));
  return run(path.join(dir, 'state'), dir);
});
const empty = (over = {}) => Object.assign({ stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), code: 0, signal: null }, over);
const absent = (fn) => a.throws(fn, e => e.code === 'ERR_CAPSULE_CAPTURE_MISSING');
const closed = fn => a.throws(fn, e => e.name === 'CapsuleStateError');
local('store refuses a missing state argument and never creates an implicit directory', (_state, dir) => {
  closed(() => validateStateDir()); closed(() => saveCapture('', empty()));
  a.deepEqual(fs.readdirSync(dir), []);
});
local('new state 0700 and stored metadata/data 0600', state => {
  a.equal(validateStateDir(state), true); a.equal(fs.existsSync(state), false);
  fs.mkdirSync(state, {mode:0o700}); a.equal(validateStateDir(state),true); a.deepEqual(fs.readdirSync(state),[]);
  const id = saveCapture(state, empty()); a.match(id, /^[0-9a-f]{32}$/);
  const slot = path.join(state, 's'+id[0]);
  for (const p of [state, slot]) a.equal(fs.statSync(p).mode & 0o7777, 0o700);
  for (const p of [path.join(state,'.capsule-cli-format-v1'), path.join(slot,'capture')]) a.equal(fs.statSync(p).mode & 0o7777, 0o600);
});
local('binary, non-UTF8, empty streams, CR/LF, NUL, child status retained exactly', state => {
  const items = [empty(), empty({stdout:Buffer.from([255,0,3,13,10,10,1]), stderr:Buffer.from([128,255,2]), code:61}), empty({stderr:Buffer.from('α\r\n'), code:null, signal:'SIGTERM'})];
  for(const c of items) { const id=saveCapture(state,c); a.deepEqual(readCapture(state,id),c); }
});
local('capture is immutable after original bytes or returned Buffers change', state => {
  const c = empty({stdout:Buffer.from('original')}); const id=saveCapture(state,c); c.stdout.fill(0);
  const first=readCapture(state,id); first.stdout.fill(255);
  a.equal(readCapture(state,id).stdout.toString(),'original');
});
local('size boundary is combined stream bytes and enforced before creating state', state => {
  closed(() => saveCapture(state,empty({stdout:Buffer.alloc(MAX_BYTES),stderr:Buffer.from('!')}))); a.equal(fs.existsSync(state),false);
  const c=empty({stdout:Buffer.alloc(MAX_BYTES/2,200), stderr:Buffer.alloc(MAX_BYTES/2,0)}); const id=saveCapture(state,c); a.deepEqual(readCapture(state,id),c);
});
local('invalid or ambiguous exit state is refused', state => {
  for (const c of [empty({code:-1}), empty({code:null}), empty({signal:'SIGTERM'}), empty({code:null,signal:'invalid'}), empty({stdout:'text'})]) closed(() => saveCapture(state,c));
  a.equal(fs.existsSync(state),false);
});
local('recovery in a different process uses only selected state and receipt', async state => {
  const id=saveCapture(state,empty({stdout:Buffer.from([1,3,5]),stderr:Buffer.from([11]),code:19}));
  const r=await runFile(process.execPath,['-e',"const v=require(process.argv[1]).readCapture(process.argv[2],process.argv[3]); console.log(v.code,v.stdout.toString('hex'),v.stderr.toString('hex'));",apiPath,state,id]);
  a.equal(r.stdout.trim(),'19 010305 0b');
});
local('wrong per-worker state cannot resolve receipt, and missing state is not created', (state,dir) => {
  const id=saveCapture(state,empty({stdout:Buffer.from('not in other')})); const other=path.join(dir,'other');
  closed(() => readCapture(other,id)); a.equal(fs.existsSync(other),false);
  validateStateDir(other); absent(()=>readCapture(other,id));
  const changed=id[0]+(id[1]==='f'?'0':'f')+id.slice(2); absent(()=>readCapture(state,changed));
  absent(()=>readCapture(state,'not-a-receipt')); absent(()=>readCapture(state,'..'));
});
local('unmarked, nonempty directory is rejected and unrelated files untouched', state => {
  fs.mkdirSync(state,{mode:0o700}); const cfg=path.join(state,'keep');fs.writeFileSync(cfg,'keep');
  closed(()=>validateStateDir(state)); a.deepEqual(fs.readdirSync(state),['keep']);a.equal(fs.readFileSync(cfg,'utf8'),'keep');
});
local('open permissions on leaf, non-sticky writable ancestor, and traversal are refused', (state,dir) => {
  fs.mkdirSync(state,{mode:0o700});fs.chmodSync(state,0o755);closed(()=>validateStateDir(state));
  const loose=path.join(dir,'loose');fs.mkdirSync(loose);fs.chmodSync(loose,0o777);
  closed(()=>validateStateDir(path.join(loose,'next')));a.equal(fs.existsSync(path.join(loose,'next')),false);
  closed(()=>validateStateDir(state+'/../new'));a.equal(fs.existsSync(path.join(dir,'new')),false);
});
local('symlink leaf, ancestor, marker and slot are never followed', (state,dir) => {
  const target=path.join(dir,'target');fs.mkdirSync(target,{mode:0o700});fs.symlinkSync(target,state);
  closed(()=>validateStateDir(state));closed(()=>validateStateDir(path.join(state,'sub')));a.deepEqual(fs.readdirSync(target),[]);
  fs.unlinkSync(state);fs.mkdirSync(state,{mode:0o700});fs.symlinkSync(target,path.join(state,'.capsule-cli-format-v1'));closed(()=>validateStateDir(state));
  fs.unlinkSync(path.join(state,'.capsule-cli-format-v1'));validateStateDir(state);fs.symlinkSync(target,path.join(state,'s1'));closed(()=>saveCapture(state,empty())); a.deepEqual(fs.readdirSync(target),[]);
});
local('refuses symlink/hardlink replacements, malformed snapshots, relaxed file permissions', (state,dir) => {
  const id=saveCapture(state,empty({stdout:Buffer.from('bytes')}));const record=path.join(state,'s'+id[0],'capture');
  const bytes=fs.readFileSync(record); const dest=path.join(dir,'public');
  fs.writeFileSync(dest,'none',{mode:0o600});fs.unlinkSync(record);fs.symlinkSync(dest,record);closed(()=>readCapture(state,id));a.equal(fs.readFileSync(dest,'utf8'),'none');fs.unlinkSync(record);
  fs.writeFileSync(record,bytes,{mode:0o600});fs.linkSync(record,path.join(dir,'additional'));closed(()=>readCapture(state,id));fs.unlinkSync(path.join(dir,'additional'));a.deepEqual(readCapture(state,id).stdout,Buffer.from('bytes'));
  fs.chmodSync(record,0o644);closed(()=>readCapture(state,id));fs.chmodSync(record,0o600);
  const corrupt=Buffer.from(bytes);corrupt[corrupt.length-33]^=1;fs.writeFileSync(record,corrupt);absent(()=>readCapture(state,id));
  fs.writeFileSync(record,Buffer.alloc(MAX_BYTES+300));closed(()=>readCapture(state,id));
});
local('full state never overwrites or evicts an older receipt', state => {
  const records=Array.from({length:MAX_ENTRIES},(_,i)=> {const c=empty({stdout:Buffer.from('r'+i),code:i});return [saveCapture(state,c),c];});
  a.equal(new Set(records.map(r=>r[0])).size,MAX_ENTRIES);
  a.throws(()=>saveCapture(state,empty()),{code:'ERR_CAPSULE_STATE_FULL'});
  for (const [id,c] of records) a.deepEqual(readCapture(state,id),c);
});
local('parallel independent processes reserve at most sixteen immutable captures', async state => {
  const code="const s=require(process.argv[1]), v=process.argv[3];try{let id=s.saveCapture(process.argv[2],{stdout:Buffer.from(v),stderr:Buffer.alloc(0),code:0,signal:null}); console.log(id);}catch(e){console.log(e.code)}";
  const rs=await Promise.all(Array.from({length:MAX_ENTRIES+4},(_,i)=>runFile(process.execPath,['-e',code,apiPath,state,String(i)])));
  const ids=rs.map(r=>r.stdout.trim());a.equal(ids.filter(i=>i==='ERR_CAPSULE_STATE_FULL').length,4);
  const valid=ids.filter(i=>/^[0-9a-f]{32}$/.test(i));a.equal(new Set(valid).size,MAX_ENTRIES);
  ids.forEach((id,i)=>{if(id!=='ERR_CAPSULE_STATE_FULL')a.equal(readCapture(state,id).stdout.toString(),String(i));});
  a.equal(fs.readdirSync(state).length,MAX_ENTRIES+1);
});
local('incomplete slot never yields output; another slot can still be used', state => {
  const anchor=saveCapture(state,empty()); const digit=anchor[0]==='0'?'1':'0';const slot=path.join(state,'s'+digit);fs.mkdirSync(slot,{mode:0o700});fs.writeFileSync(path.join(slot,'pending'),'not published',{mode:0o600});
  absent(()=>readCapture(state,digit.repeat(32)));const id=saveCapture(state,empty());a.notEqual(id[0],digit);a.deepEqual(readCapture(state,id),empty());
});
test('non-Linux receipt state fails closed without creating a folder',{skip:process.platform==='linux'},()=>{
  const p=path.join(os.tmpdir(),'capsule-unsupported-'+process.pid);
  a.throws(()=>validateStateDir(p),{code:'ERR_CAPSULE_STATE_UNAVAILABLE'});a.equal(fs.existsSync(p),false);
});
