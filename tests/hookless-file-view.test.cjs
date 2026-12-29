'use strict';
const {test}=require('node:test'), a=require('node:assert/strict'), fs=require('node:fs');
const os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const CLI=path.resolve(__dirname,'../bin/capsule-cli.cjs');
const linux=process.platform==='linux'&&fs.existsSync('/proc/self/fd');
function fixture(t) {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'capsule-view-test-'));
  t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
  return {d,o:path.join(d,'stdout'),e:path.join(d,'stderr'),s:path.join(d,'private-state')};
}
function cmd(argv){const p=spawnSync(process.execPath,[CLI,...argv],{input:Buffer.alloc(0),maxBuffer:1024*1024,timeout:10000});a.ifError(p.error);return p;}
const view=(f,...flags)=>cmd(['view','--state',f.s,'--code','37',...flags,'--',f.o,f.e]);
test('completed file preview restores past stdout, stderr and declared exit without rereading sources',{skip:!linux},t=>{
  const f=fixture(t), src=Buffer.from('résultat\r\n'+('écran\r\n'.repeat(130))+'field-A 93\nfin'), err=Buffer.from('diagnostic\r\n');
  fs.writeFileSync(f.o,src);fs.writeFileSync(f.e,err);
  const p=view(f,'--match','field-A');a.equal(p.status,0);a.deepEqual(p.stderr,err);a.ok(p.stdout.includes(Buffer.from('field-A 93')));a.ok(p.stdout.length<src.length);
  const id=p.stdout.toString().match(/(?:^|\n)(capsule:[a-f0-9]{32})\n$/u)[1];
  fs.writeFileSync(f.o,'NEW');fs.writeFileSync(f.e,'NEW');
  for (const [name,target] of [['stdout',src],['stderr',err],['status',Buffer.from('{"code":37,"signal":null}\n')]]) {
    const r=cmd(['expand','--state',f.s,id,'--stream',name]);a.equal(r.status,0);a.deepEqual(r.stdout,target);a.equal(r.stderr.length,0);
  }
});
test('file-view refuses >64 KiB without retaining or displaying file contents',{skip:!linux},t=>{
  const f=fixture(t);fs.writeFileSync(f.o,Buffer.alloc(65536,88));fs.writeFileSync(f.e,'z');
  const p=view(f);a.notEqual(p.status,0);a.equal(p.stdout.length,0);a.ok(!fs.existsSync(f.s));
});
test('short file-view returns exact streams without writing a receipt',{skip:!linux},t=>{
  const f=fixture(t);fs.writeFileSync(f.o,'ok\r\n');fs.writeFileSync(f.e,Buffer.from([0,1,255]));
  const p=view(f);a.equal(p.status,0);a.deepEqual(p.stdout,Buffer.from('ok\r\n'));a.deepEqual(p.stderr,Buffer.from([0,1,255]));a.ok(!fs.existsSync(f.s));
});
test('two streams need two distinct completed files, and status is never inferred',{skip:!linux},t=>{
  const f=fixture(t);fs.writeFileSync(f.o,'test');fs.writeFileSync(f.e,'');
  for(const rest of [['--code','0','--',f.o,f.o],['--',f.o,f.e],['--code','501','--',f.o,f.e]]){ const p=cmd(['view','--state',f.s,...rest]);a.notEqual(p.status,0);a.equal(p.stdout.length,0);a.ok(!fs.existsSync(f.s));}
});
