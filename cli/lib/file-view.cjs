'use strict';
// A view reads two explicitly named, already completed regular files. Never
// starts the source program, follows a link, or searches a project. The status
// is the caller's declaration, not evidence that we witnessed a process exit.
const fs = require('node:fs');
const path = require('node:path');
const store = require('./capture-store.cjs');
const C = fs.constants;
const fail = text => { const e=new Error(text); e.code='ERR_CAPSULE_VIEW'; throw e; };
function parseView(args) {
  const i = args.indexOf('--');
  if (i < 0 || i + 3 !== args.length) fail('expected exactly two filenames after --');
  const o = {}, seen = new Set();
  for (let j = 0; j < i; ++j) {
    const k = args[j], v = args[++j];
    if (seen.has(k) || j >= i || typeof v !== 'string' || !v.length) fail('invalid view option');
    seen.add(k);
    if (k === '--state') o.state = v;
    else if (k === '--code' && /^(?:0|[1-9][0-9]{0,2})$/.test(v) && Number(v) <= 255) o.code = Number(v);
    else if (k === '--match' && v.length <= 256 && !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(v)) o.match = v;
    else fail('invalid view option');
  }
  if (!o.state || o.code === undefined) fail('view requires state and a declared exit code');
  return {...o, files:args.slice(i+1)};
}
const at = (fd,k) => '/proc/self/fd/'+fd+'/'+k;
const uid = () => BigInt(process.getuid());
function namedRegular(name) {
  if (process.platform !== 'linux' || typeof process.getuid !== 'function' ||
      !name || name.includes('\0') || name.split('/').includes('..')) fail('private regular files on Linux required');
  const ps = path.resolve(name).split('/').filter(Boolean);
  if (!ps.length) fail('invalid input file');
  const fsdir = C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW;
  let d = fs.openSync('/',fsdir);
  try {
    const pinned=fs.fstatSync(d,{bigint:true}), via=fs.statSync('/proc/self/fd/'+d,{bigint:true});
    if (pinned.dev!==via.dev || pinned.ino!==via.ino) fail('procfs required');
    for (const n of ps.slice(0,-1)) {
      const next=fs.openSync(at(d,n),fsdir); fs.closeSync(d); d=next;
      const st=fs.fstatSync(d,{bigint:true});
      if ((st.uid!==0n && st.uid!==uid()) || ((st.mode&0o022n)!==0n && (st.mode&0o1000n)===0n)) fail('untrusted input path');
    }
    const parent=fs.fstatSync(d,{bigint:true});
    if (parent.uid!==uid() || (parent.mode&0o7777n)!==0o700n) fail('inputs require a dedicated private 0700 parent');
    const fd=fs.openSync(at(d,ps[ps.length-1]),C.O_RDONLY|C.O_NONBLOCK|C.O_NOFOLLOW);
    try {
      const st=fs.fstatSync(fd,{bigint:true});
      if (!st.isFile() || st.uid!==uid() || st.nlink!==1n || (st.mode&0o7022n)!==0n) fail('unsafe or nonregular input');
      return {fd,st};
    } catch(e) {fs.closeSync(fd);throw e;}
  } finally {fs.closeSync(d);}
}
function same(st,after) {
  return ['dev','ino','mode','uid','nlink','size','mtimeNs','ctimeNs'].every(k=>st[k]===after[k]);
}
function take(files) {
  const held=[];
  try {
    for (const file of files) held.push(namedRegular(file));
    if (held[0].st.dev===held[1].st.dev && held[0].st.ino===held[1].st.ino) fail('separate streams required');
    if (held[0].st.size+held[1].st.size>BigInt(store.MAX_BYTES)) fail('input exceeds capture boundary');
    const buffers=held.map(({fd,st})=>{
      const b=Buffer.alloc(Number(st.size)); let n=0;
      while(n<b.length) { const k=fs.readSync(fd,b,n,b.length-n,n); if(!k) fail('input changed'); n+=k; }
      return b;
    });
    for (const {fd,st} of held) if(!same(st,fs.fstatSync(fd,{bigint:true}))) fail('input changed during read');
    return buffers;
  } finally {for(const {fd} of held) fs.closeSync(fd);}
}
const put=(s,b)=>new Promise((ok,no)=>s.write(b,e=>e?no(e):ok()));
async function view(args,preview) {
  const o=parseView(args);
  store.validateStateDir(o.state);
  let pair;
  try { pair=take(o.files); } catch(e) {
    if(e.code==='ERR_CAPSULE_VIEW') throw e;
    fail('input is unavailable; use two completed regular files under private 0700 directories without symbolic links');
  }
  const [stdout,stderr]=pair;
  const cut=preview(stdout,stderr,o.match);
  let visible=stdout;
  if(cut!==null) {
    try {
      const id=store.saveCapture(o.state,{stdout,stderr,code:o.code,signal:null});
      visible=Buffer.from(cut+'capsule:'+id+'\n');
    } catch { /* no complete snapshot, only raw bytes are emitted */ }
  }
  await Promise.all([put(process.stdout,visible),put(process.stderr,stderr)]);
}
module.exports={view};
