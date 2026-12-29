'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {spawnSync}=require('node:child_process');
const cli=path.resolve(__dirname,'../bin/capsule-cli.cjs'), {parse,preview}=require(cli);
const B=s=>Buffer.from(s), empty=Buffer.alloc(0);
const run=(a,opts={})=>spawnSync(process.execPath,[cli,...a],{timeout:10000,env:a.includes('--compact')?{...process.env,CAPSULE_EXPERIMENTAL_LIVE:'1'}:process.env,...opts});
const program=(script,...args)=>['--',process.execPath,'-e',script,...args];
test('raw parser preserves everything after --, including an empty and an option-looking argument',()=>{
 const x=parse(['run','--','app','--match','a b','',"'","a;b","\\","☃"]);
 assert.deepEqual(x.argv,['--match','a b','',"'","a;b","\\","☃"]);assert.equal(x.compact,false);
});
test('invalid/ambiguous usage never becomes a child command',()=>{
 const bad=[['oops'],['run','echo'],['run','--'],['run','--match','x','--','app'],['run','--compact','--','app'],['run','--state','d','--','app'],['run','--compact','--state','d','--match','a\nb','--','app'],['run','--compact','--compact','--state','d','--','app'],['expand','--state','d','bad'],['expand','--state','d','1'.repeat(32),'--stream','other']];
 for(const a of bad) assert.throws(()=>parse(a));
});
test('help and real raw argv round trip do not start a server',()=>{
 assert.match(run(['--help']).stdout.toString(),/capsule-run run/);
 const argv=['a b','x|y','',"'","*","☃",'--other'];
 const g=run(['run',...program('process.stdout.write(JSON.stringify(process.argv.slice(1)))',...argv)]);
 assert.equal(g.status,0);assert.deepEqual(JSON.parse(g.stdout),argv);assert.deepEqual(g.stderr,empty);
});
test('raw child returns distinct byte streams and original exit status',()=>{
 const g=run(['run',...program("const f=require('fs');f.writeSync(1,Buffer.from([0,255,13,10]));f.writeSync(2,Buffer.from([0,254,10]));process.exitCode=17")]);
 assert.equal(g.status,17);assert.deepEqual(g.stdout,Buffer.from([0,255,13,10]));assert.deepEqual(g.stderr,Buffer.from([0,254,10]));
});
test('preview never uses short, binary, cursor-control, JSON or JSONL stdout',()=>{
 for(const data of [B('OK'),Buffer.from([0,255]),B('f\x1b[2K'.repeat(200)),B('a\rreplaced\n'.repeat(100)),B(JSON.stringify({data:Array(20).fill('row')},null,2)),B((JSON.stringify({q:'record'})+'\n').repeat(32))]) assert.equal(preview(data,empty),null);
 assert.equal(preview(B('line abcdef\n'.repeat(200)),Buffer.from([0,255])),null);
});
test('literal search retains all matches, including duplicates, without matching a regexp',()=>{
 const s=B('other filler row\r\n'.repeat(100)+'?literal\r\n?literal\r\nAAL\r\n');
 assert.equal(preview(s,empty,'?literal'),'?literal\n?literal\n[matched 2 of 103 stdout lines]\n');
 assert.match(preview(s,empty,'.*'),/matched 0 of 103 stdout lines/);
 assert.equal(preview(B('same literal\n'.repeat(120)),empty,'literal'),null);
});
test('ordinary preview preserves order, shows omission count, small savings stay raw',()=>{
 const s=B(Array.from({length:100},(_,i)=>'regular line '+i).join('\n')+'\n');
 assert.equal(preview(s,empty),'regular line 0\nregular line 1\nregular line 2\n[... 95 stdout lines omitted ...]\nregular line 98\nregular line 99\n');
 assert.equal(preview(B('small\n'.repeat(10)),empty),null);
});
test('recommended package cannot intercept a live command even if the lab environment flag is present',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'capsule-gate-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const mark=path.join(dir,'ran'),state=path.join(dir,'state');
  for(const value of ['0','1']) {
    const result=run(['run','--state',state,'--compact',...program("require('fs').writeFileSync(process.argv[1],'1')",mark)],{env:{...process.env,CAPSULE_EXPERIMENTAL_LIVE:value}});
    assert.equal(result.status,2);assert.equal(fs.existsSync(mark),false);assert.equal(fs.existsSync(state),false);
  }
});
