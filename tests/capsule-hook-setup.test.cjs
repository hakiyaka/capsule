'use strict';
const {test,after}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const linux=process.platform==='linux'&&fs.existsSync('/proc/self/fd');
const B=x=>JSON.stringify(x,null,2)+'\n';
// Setup intentionally refuses group/other-writable ancestry for the host
// registration's Node and shim. CI tool caches and checkouts need not meet
// that trust contract. Test the production runtime with byte-identical files
// in a genuine private installation, rather than changing its trust rules.
let fixture;
function sha(file) {
 const h=createHash('sha256'),fd=fs.openSync(file,'r'),buf=Buffer.alloc(1024*1024);
 try{let n;while((n=fs.readSync(fd,buf,0,buf.length,null)))h.update(buf.subarray(0,n));}finally{fs.closeSync(fd);}
 return h.digest('hex');
}
function privateInstall(){
 if(fixture)return fixture;
 const d=fs.mkdtempSync('/tmp/capsule-setup-suite-');
 try {
  fs.chmodSync(d,0o700);
  const pkg=path.join(d,'package'),runtime=path.join(d,'runtime'),node=path.join(runtime,'node');
  fs.mkdirSync(runtime,{mode:0o700});fs.mkdirSync(pkg,{mode:0o700});
  fs.copyFileSync(process.execPath,node,fs.constants.COPYFILE_EXCL);fs.chmodSync(node,0o700);
  assert.equal(sha(node),sha(process.execPath),'same running Node executable bytes');
  const ver=spawnSync(node,['--version'],{timeout:5000,encoding:'utf8'});
  assert.equal(ver.status,0,ver.stderr);assert.equal(ver.stdout.trim(),process.version);
  for(const rel of ['bin/capsule-cli.cjs','cli/lib/setup.cjs','scripts/capsule-setup-hook.cjs']){
   const from=path.join(root,rel),to=path.join(pkg,rel);
   fs.mkdirSync(path.dirname(to),{mode:0o700,recursive:true});
   fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);fs.chmodSync(to,0o600);
   assert.deepEqual(fs.readFileSync(to),fs.readFileSync(from),rel+' unchanged bytes');
  }
  fixture={d,pkg,runtime,node,cli:path.join(pkg,'bin','capsule-cli.cjs')};return fixture;
 }catch(e){fs.rmSync(d,{recursive:true,force:true});throw e;}
}
after(()=>{if(fixture)fs.rmSync(fixture.d,{recursive:true,force:true});});
function temp(t){const d=fs.mkdtempSync(path.join(privateInstall().d,'config-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
function exec(args,options={}){
 const {node,cli}=privateInstall();
 return spawnSync(node,[cli,...args],{timeout:5000,...options});
}
function run(dir,...options){return exec(['setup','--hooks','codex','--config-dir',dir,'--standalone',...options]);}
function ok(r,changed,dry=false,operation='install'){assert.equal(r.status,0,r.stderr.toString());assert.deepEqual(JSON.parse(r.stdout),{operation,dry_run:dry,changed,event:'SessionStart',profile:'codex-standalone'});assert.equal(r.stderr.length,0);}
function fail(r){assert.notEqual(r.status,0);assert.equal(r.stdout.length,0);}
test('without explicit named host, config path and standalone choice nothing is configured',{skip:!linux},t=>{
 const d=temp(t);
 for(const args of [['setup'],['setup','--hooks','codex','--config-dir',d],['setup','--hooks','claude','--config-dir',d,'--standalone'],['setup','--hooks','codex','--config-dir',d,'--standalone','--force']])fail(exec(args));
 assert.deepEqual(fs.readdirSync(d),[]);
});
test('dry run, install, idempotence, rollback and absent-state rollback preserve other settings',{skip:!linux},t=>{
 const d=temp(t),f=path.join(d,'hooks.json'),p=path.join(d,'config.toml');
 const pre={other:'remain',hooks:{SessionStart:[{matcher:'startup',hooks:[{type:'command',command:'/safe/other-hook'}]}],PostToolUse:[{hooks:[{type:'command',command:'normal hook'}]}]}};
 // Pin the intended *existing* fixture mode independently of the test runner's umask.
 fs.writeFileSync(f,B(pre),{mode:0o600});fs.chmodSync(f,0o640);fs.writeFileSync(p,'approval_policy = "on-request"\n');
 const before=fs.readFileSync(f),config=fs.readFileSync(p);
 ok(run(d,'--dry-run'),true,true);assert.ok(fs.readFileSync(f).equals(before));
 ok(run(d),true);const added=JSON.parse(fs.readFileSync(f));
 assert.deepEqual(added.hooks.SessionStart[0],pre.hooks.SessionStart[0]);
 assert.deepEqual(added.hooks.PostToolUse,pre.hooks.PostToolUse);assert.equal(added.other,pre.other);
 const entry=added.hooks.SessionStart[1];assert.equal(entry.hooks.length,1);assert.match(entry.hooks[0].command,/capsule-setup-hook\.cjs/);assert.equal(entry.hooks[0].timeout,5);
 const installed=fs.readFileSync(f);ok(run(d),false);assert.ok(fs.readFileSync(f).equals(installed));
 const later={hooks:[{type:'command',command:'/user-added/ordinary-hook'}]};added.hooks.SessionStart.push(later);fs.writeFileSync(f,B(added));
 const withLater=fs.readFileSync(f);ok(run(d,'--remove','--dry-run'),true,true,'remove');assert.ok(fs.readFileSync(f).equals(withLater));
 ok(run(d,'--remove'),true,false,'remove');pre.hooks.SessionStart.push(later);
 assert.deepEqual(JSON.parse(fs.readFileSync(f)),pre);
 assert.deepEqual(fs.readFileSync(p),config);assert.equal(fs.statSync(f).mode&0o777,0o640);
 ok(run(d,'--remove'),false,false,'remove');assert.deepEqual(fs.readdirSync(d).sort(),['config.toml','hooks.json']);
});
test('invalid duplicate keys, lossy numbers and legacy records refuse without writes',{skip:!linux},t=>{
 const d=temp(t),f=path.join(d,'hooks.json');
 for(const s of ['{"hooks":{},"hooks":{}}','{"n":9007199254740993,"hooks":{}}','{"n":1e400,"hooks":{}}','{"n":0.123456789012345678,"hooks":{}}','{"n":-0,"hooks":{}}','{"hooks":{"PreToolUse":[{"hooks":[{"type":"command","command":"node /home/test/capsule-hook.cjs pretooluse"}]}]}}','{"hooks":{"Unknown":"invalid"}}']){
  fs.writeFileSync(f,s,{mode:0o600});fail(run(d));assert.equal(fs.readFileSync(f,'utf8'),s);assert.deepEqual(fs.readdirSync(d),['hooks.json']);
 }
});
test('config target symlink and unrelated stale lock are not followed or removed',{skip:!linux},t=>{
 const d=temp(t),target=path.join(d,'other'),f=path.join(d,'hooks.json');
 fs.writeFileSync(target,'{"hooks":{}}');fs.symlinkSync(target,f);
 fail(run(d));assert.equal(fs.readFileSync(target,'utf8'),'{"hooks":{}}');assert.ok(fs.lstatSync(f).isSymbolicLink());
 fs.unlinkSync(f);fs.writeFileSync(f,'{"hooks":{}}');const lock=path.join(d,'.capsule-setup-lock');
 fs.writeFileSync(lock,'another setup in progress');fail(run(d));assert.equal(fs.readFileSync(lock,'utf8'),'another setup in progress');
 assert.equal(fs.readFileSync(f,'utf8'),'{"hooks":{}}');
});
test('duplicated, modified or relocated managed entry refuses rather than overriding',{skip:!linux},t=>{
 const d=temp(t),f=path.join(d,'hooks.json');ok(run(d),true);
 const config=JSON.parse(fs.readFileSync(f)),entry=config.hooks.SessionStart[0];
 config.hooks.SessionStart.push(entry);fs.writeFileSync(f,B(config));const original=fs.readFileSync(f);fail(run(d));fail(run(d,'--remove'));assert.deepEqual(fs.readFileSync(f),original);
 config.hooks.SessionStart.pop();entry.hooks[0].timeout=99;fs.writeFileSync(f,B(config));const changed=fs.readFileSync(f);fail(run(d));fail(run(d,'--remove'));assert.deepEqual(fs.readFileSync(f),changed);
});
test('setup still rejects group-writable package ancestry or runtime ancestry',{skip:!linux},t=>{
 const fixture=privateInstall(),d=temp(t),target=path.join(d,'hooks.json');
 ok(run(d,'--dry-run'),true,true);
 for(const p of [fixture.pkg,fixture.runtime]){
  fs.chmodSync(p,0o770);
  try {
   const result=run(d);fail(result);assert.match(result.stderr.toString(),/trusted existing owner-controlled Linux directory/);
   assert.ok(!fs.existsSync(target));assert.deepEqual(fs.readdirSync(d),[]);
  }finally{fs.chmodSync(p,0o700);}
 }
 ok(run(d),true);
 const group=JSON.parse(fs.readFileSync(target)).hooks.SessionStart[0];
 assert.match(group.hooks[0].command,/capsule-setup-hook\.cjs/);
 assert.ok(group.hooks[0].command.includes(fixture.node));
});
test('static hook emits only constant SessionStart advice and ignores arbitrary stdin',()=>{
 const script=path.join(root,'scripts','capsule-setup-hook.cjs');
 const a=spawnSync(process.execPath,[script],{input:'{"transcript_path":"/NO-READ-OR-EXEC","tool_name":"irrelevant"}',timeout:2000});
 const b=spawnSync(process.execPath,[script],{input:'{}',timeout:2000});
 assert.equal(a.status,0);assert.equal(b.status,0);assert.equal(a.stderr.length,0);assert.ok(a.stdout.equals(b.stdout));
 const data=JSON.parse(a.stdout);assert.deepEqual(Object.keys(data),['hookSpecificOutput']);
 assert.deepEqual(Object.keys(data.hookSpecificOutput).sort(),['additionalContext','hookEventName']);
 assert.equal(data.hookSpecificOutput.hookEventName,'SessionStart');assert.match(data.hookSpecificOutput.additionalContext,/approved tools/);
});
