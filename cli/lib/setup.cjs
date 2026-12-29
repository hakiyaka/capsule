'use strict';
// Explicit configuration-only setup. Never imports the legacy hook installer,
// starts a host, invokes another hook or touches a host authorization setting.
const fs=require('node:fs'),path=require('node:path'),{randomBytes}=require('node:crypto');
const {TextDecoder}=require('node:util');
const {isDeepStrictEqual}=require('node:util');
const C=fs.constants, MAX=1024*1024, FILE='hooks.json', LOCK='.capsule-setup-lock';
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const object=o=>!!o&&typeof o==='object'&&!Array.isArray(o);
const mark='capsule-setup-hook.cjs';
const fail=message=>{const e=new Error(message);e.code='ERR_CAPSULE_SETUP';throw e;};
const refuse=()=>fail('setup requires a trusted existing owner-controlled Linux directory and an unchanged regular hooks.json; no host is launched');
const conflict=()=>fail('existing or ambiguous Capsule hook integration; disable/remove it manually before standalone setup (no records changed)');
const invalid=()=>fail('hooks.json is invalid, ambiguous or too large; no records changed');
const at=(fd,name)=>'/proc/self/fd/'+fd+'/'+name;
const owner=()=>BigInt(process.getuid());
function opts(args) {
  const o={standalone:false,dry_run:false,operation:'install'};
  const seen=new Set();
  for(let i=0;i<args.length;i++) {
    const k=args[i];if(seen.has(k))fail('duplicate setup option');seen.add(k);
    if(k==='--standalone'){o.standalone=true;continue;}
    if(k==='--dry-run'){o.dry_run=true;continue;}
    if(k==='--remove'){o.operation='remove';continue;}
    if(k==='--hooks'&&args[++i]==='codex'){o.host=true;continue;}
    if(k==='--config-dir') {const v=args[++i];if(!v||v.startsWith('--'))fail('provide an explicit existing config directory');o.dir=v;continue;}
    fail('usage: setup --hooks codex --config-dir DIR --standalone [--dry-run] [--remove]');
  }
  if(!o.host||!o.dir||!o.standalone)fail('setup requires --hooks codex, --config-dir DIR, and --standalone (native Capsule plugin must be disabled)');
  return o;
}
function trusted(st,leaf,extraOwner=null) {
  if(!st.isDirectory())refuse();
  if(leaf) {
    if(st.uid!==owner()||(st.mode&0o7022n)!==0n)refuse();
  } else if((st.uid!==0n&&st.uid!==owner()&&st.uid!==extraOwner) || ((st.mode&0o022n)!==0n&&(st.mode&0o1000n)===0n))refuse();
}
function openDir(p, requireOwner=true, extraOwner=null) {
  if(process.platform!=='linux'||typeof process.getuid!=='function'||!C.O_NOFOLLOW||!C.O_DIRECTORY||
    p.includes('\0')||p.split('/').includes('..'))refuse();
  const parts=path.resolve(p).split('/').filter(Boolean);
  if(!parts.length)refuse();
  let fd=fs.openSync('/',C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);
  try {
    const s=fs.fstatSync(fd,{bigint:true}), k=fs.statSync('/proc/self/fd/'+fd,{bigint:true});
    if(s.dev!==k.dev||s.ino!==k.ino)refuse();
    trusted(s,false,extraOwner);
    for(let i=0;i<parts.length;i++) {
      const n=fs.openSync(at(fd,parts[i]),C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);
      fs.closeSync(fd);fd=n;trusted(fs.fstatSync(fd,{bigint:true}),requireOwner&&i===parts.length-1,extraOwner);
    }
    return fd;
  } catch(e){fs.closeSync(fd);throw e;}
}
function fileOK(st) {
  if(!st.isFile()||st.uid!==owner()||st.nlink!==1n||(st.mode&0o7022n)!==0n||
     st.size>BigInt(MAX))refuse();
}
function same(a,b) {
  if(a===null||b===null)return a===b;
  return ['dev','ino','uid','nlink','mode','size','mtimeNs','ctimeNs'].every(k=>a[k]===b[k]);
}
function sameIdentity(fd,p) {
  const a=fs.fstatSync(fd,{bigint:true}),b=fs.lstatSync(p,{bigint:true});
  return b.isFile()&&a.dev===b.dev&&a.ino===b.ino;
}
function read(fd) {
  let source;
  try {source=fs.openSync(at(fd,FILE),C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);}
  catch(e){if(e.code==='ENOENT')return {stat:null,data:null};throw e;}
  try{
    const stat=fs.fstatSync(source,{bigint:true});fileOK(stat);
    const buf=Buffer.alloc(Number(stat.size));let n=0;
    while(n<buf.length){const k=fs.readSync(source,buf,n,buf.length-n,n);if(!k)refuse();n+=k;}
    if(!same(stat,fs.fstatSync(source,{bigint:true})))refuse();
    return {stat,data:buf};
  }finally{fs.closeSync(source);}
}
// JSON.parse would silently discard duplicate keys. A duplicate-aware bounded
// grammar walk runs after strict parse and before any mutation.
function decode(data) {
  if(data===null)return {hooks:{}};
  let s,js;
  try {s=new TextDecoder('utf-8',{fatal:true}).decode(data);js=JSON.parse(s);} catch {invalid();}
  let i=0;
  const ws=()=>{while(i<s.length&&/\s/u.test(s[i]))i++;};
  const token=()=>{
    const j=i++;
    while(i<s.length){const c=s[i++];if(c==='\\')i++;else if(c==='"')return JSON.parse(s.slice(j,i));}
    invalid();
  };
  function walk(level) {
    if(level>64)invalid();
    ws();
    if(s[i]==='{'){
      i++;ws();const seen=new Set();
      if(s[i]==='}'){i++;return;}
      while(i<s.length) {
        ws();const key=token();
        if(seen.has(key))invalid();seen.add(key);
        ws();i++;walk(level+1);ws();if(s[i++]==='}')return;
      }
    }else if(s[i]==='['){
      i++;ws();if(s[i]===']'){i++;return;}
      while(i<s.length){walk(level+1);ws();if(s[i++]===']')return;}
    }else if(s[i]==='"')token();
    else {
      const start=i;while(i<s.length&&!/[\s,\]}]/u.test(s[i]))i++;
      const raw=s.slice(start,i);
      if(/^[-0-9]/.test(raw)) {
        // Avoid rewriting arbitrary existing config numbers to a rounded or
        // infinite value during serialization. Compare exact decimal values.
        const n=Number(raw);
        if(!Number.isFinite(n)||(Number.isInteger(n)&&!Number.isSafeInteger(n))||Object.is(n,-0))invalid();
        function normalized(v) {
          const m=/^(-?)([0-9]+)(?:\.([0-9]+))?(?:[Ee]([+-]?[0-9]+))?$/.exec(v);
          if(!m||((m[4]||'').length>10))invalid();
          let digits=(m[2]+(m[3]||'')).replace(/^0+/,'');
          if(!digits)return '0';
          let exp=Number(m[4]||0)-(m[3]||'').length;
          const trimmed=digits.replace(/0+$/,'');exp+=digits.length-trimmed.length;digits=trimmed;
          return m[1]+digits+'e'+exp;
        }
        if(normalized(raw)!==normalized(String(n)))invalid();
      }
    }
  }
  walk(0);ws();if(i!==s.length||!object(js))invalid();
  if(!own(js,'hooks'))js.hooks={};
  if(!object(js.hooks))invalid();
  return js;
}
function quoted(p) {
  // This is a Linux host command string, not an expansion of user arguments.
  // Refuse unusual runtime paths rather than guess another shell's escaping.
  if(!path.isAbsolute(p)||/[\x00-\x1f\x7f'\\]/u.test(p))fail('unsupported local package/node path for host hook; choose an ordinary trusted install location');
  return "'"+p+"'";
}
function registration() {
  const hook=path.resolve(__dirname,'../../scripts',mark);
  // Verify package hook source through no-follow package parents and check
  // the leaf's identity/mode. Do not resolve a user-replaced symlink.
  let held;
  try {
    held=openDir(path.dirname(hook),false);
    const h=fs.lstatSync(at(held,mark),{bigint:true});
    if(!h.isFile()||h.nlink!==1n||(h.mode&0o7022n)!==0n||(h.uid!==owner()&&h.uid!==0n))refuse();
  }finally{if(held!==undefined)fs.closeSync(held);}
  // Node is the executable currently running this reviewed package; its
  // installation can be owned by a managed runtime account. Check that the
  // command points to the very same executable inode, not a later replacement.
  const nodePath=fs.realpathSync(process.execPath);
  const n=fs.statSync(nodePath,{bigint:true}), running=fs.statSync('/proc/self/exe',{bigint:true});
  if(!n.isFile()||(n.mode&0o7022n)!==0n||n.dev!==running.dev||n.ino!==running.ino)refuse();
  const nodeParent=openDir(path.dirname(nodePath),false,n.uid);
  try {
    const nf=fs.lstatSync(at(nodeParent,path.basename(nodePath)),{bigint:true});
    if(!nf.isFile()||!same(n,nf))refuse();
  }finally{fs.closeSync(nodeParent);}
  return {hooks:[{type:'command',command:quoted(nodePath)+' --no-warnings '+quoted(hook),timeout:5}]};
}

function legacy(command) {
  return /capsule(?:[-_](?:setup[-_])?hook\.cjs|[^/\\\s'"]*[\\/].*scripts[\\/]hook\.cjs)|\$\{CLAUDE_PLUGIN_ROOT\}[\\/]scripts[\\/]hook\.cjs/i.test(command);
}
function update(config,entry,mode) {
  let found=0;
  for(const [event,groups] of Object.entries(config.hooks)){
    if(!Array.isArray(groups))invalid();
    for(const group of groups){
      if(!object(group)||!Array.isArray(group.hooks))invalid();
      let resembles=false;
      for(const h of group.hooks){
        if(!object(h))invalid();
        if(typeof h.command==='string'&&legacy(h.command))resembles=true;
      }
      if(resembles){
        if(event==='SessionStart'&&isDeepStrictEqual(group,entry))found++;
        else conflict();
      }
    }
  }
  if(found>1)conflict();
  const groups=config.hooks.SessionStart||[];
  if(mode==='remove'){
    if(!found)return false;
    const kept=groups.filter(g=>!isDeepStrictEqual(g,entry));
    if(kept.length)config.hooks.SessionStart=kept;
    else delete config.hooks.SessionStart;
  }else{
    if(found)return false;
    config.hooks.SessionStart=[...groups,entry];
  }
  return true;
}
function write(fd,original,json) {
  const temp='.capsule-setup-'+randomBytes(12).toString('hex')+'.tmp';
  const target=at(fd,FILE), pending=at(fd,temp);
  let tmp, created=false;
  try{
    tmp=fs.openSync(pending,C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);created=true;
    const mode=original.stat===null?0o600:Number(original.stat.mode&0o777n);
    fs.fchmodSync(tmp,mode);
    fs.writeFileSync(tmp,json);
    fs.fsyncSync(tmp);
    const current=read(fd);
    if(!same(original.stat,current.stat)||(original.data!==null&&!original.data.equals(current.data))||!sameIdentity(tmp,pending))refuse();
    // Exclusive creation avoids overwriting an entry created since preflight.
    // Existing files use an adjacent atomic rename after a stale-read check.
    // The cooperative setup lock does not lock uncooperative external editors.
    if(original.stat===null){fs.linkSync(pending,target);fs.unlinkSync(pending);created=false;}
    else{fs.renameSync(pending,target);created=false;}
    fs.fsyncSync(fd);
  }finally{
    if(created&&tmp!==undefined)try{if(sameIdentity(tmp,pending))fs.unlinkSync(pending);}catch{}
    if(tmp!==undefined)fs.closeSync(tmp);
  }
}
function configure(args) {
  const o=opts(args);
  let root,lock,held=false;
  try{
    root=openDir(o.dir);
    // A leftover launcher or pointer may be registered in another config
    // source. Refuse instead of modifying or disabling it automatically.
    for(const old of ['capsule-hook.cjs','capsule-hook-target.json']) {
      try {fs.lstatSync(at(root,old));conflict();}
      catch(e) {if(e.code!=='ENOENT')throw e;}
    }
    if(!o.dry_run){
      lock=fs.openSync(at(root,LOCK),C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);
      held=true;
    }
    const state=read(root);
    const d=decode(state.data), entry=registration();
    const changed=update(d,entry,o.operation);
    if(changed&&!o.dry_run){
      if(state.stat!==null&&(state.stat.mode&0o200n)===0n)refuse();
      write(root,state,JSON.stringify(d,null,2)+'\n');
    }
    return {operation:o.operation,dry_run:o.dry_run,changed,event:'SessionStart',profile:'codex-standalone'};
  }catch(e){
    if(e.code==='ERR_CAPSULE_SETUP')throw e;
    refuse();
  }finally{
    if(lock!==undefined){if(held)try{if(sameIdentity(lock,at(root,LOCK)))fs.unlinkSync(at(root,LOCK));}catch{}fs.closeSync(lock);}
    if(root!==undefined)fs.closeSync(root);
  }
}
async function setup(args) {
  const result=configure(args);
  await new Promise((resolve,reject)=>process.stdout.write(JSON.stringify(result)+'\n',e=>e?reject(e):resolve()));
}
module.exports={setup,configure};
