'use strict';
// Existing-file byte/mode replacement with an exclusive temporary sibling.
// Linux pins the parent through procfs. Other hosts use identity rechecks;
// same-UID adversarial concurrent changes cannot be made a portable CAS by Node.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const C=fs.constants;
const posix=process.platform!=='win32';
const identityKeys=['dev','ino','mode','uid','gid','nlink','size','mtimeNs','ctimeNs'];
const statId=s=>Object.fromEntries(identityKeys.map(k=>[k,String(s[k])]));
const same=(a,b)=>identityKeys.every(k=>a[k]===b[k]);
const sameInode=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
const fileMode=s=>Number(s.mode&0o777n);
const proc=fd=>`/proc/self/fd/${fd}`;
function changed(target){return new Error(`file changed after transaction or preflight: ${target}`);}
function guardRegular(s,target){
 if(!s.isFile()||s.nlink!==1n)throw new Error(`unsafe or nonregular edit target: ${target}`);
 if(posix){
  if((s.mode&0o7000n)!==0n)throw new Error(`special permission bits are unsupported for edit: ${target}`);
  if(typeof process.geteuid==='function'&&s.uid!==BigInt(process.geteuid()))throw new Error(`edit target is not owned by the process user: ${target}`);
 }
}
function parentHandle(target){
 if(!path.isAbsolute(target))throw new Error('edit target must be absolute');
 const parent=path.dirname(target),leaf=path.basename(target);
 const expected=fs.lstatSync(parent,{bigint:true});
 if(!expected.isDirectory()||expected.isSymbolicLink()||fs.realpathSync(parent)!==parent)throw changed(target);
 let fd;
 if(process.platform==='linux'){
  if(!C.O_NOFOLLOW||!C.O_DIRECTORY||!C.O_NONBLOCK)throw new Error('safe atomic edit requires no-follow Linux directory descriptors');
  try{
   fd=fs.openSync('/',C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);
   if(!sameInode(fs.fstatSync(fd,{bigint:true}),fs.statSync(proc(fd),{bigint:true})))throw new Error('safe atomic edit requires procfs');
   for(const part of parent.split('/').filter(Boolean)){
    const next=fs.openSync(`${proc(fd)}/${part}`,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);fs.closeSync(fd);fd=next;
   }
   if(!sameInode(expected,fs.fstatSync(fd,{bigint:true})))throw changed(target);
  }catch(e){if(fd!==undefined)fs.closeSync(fd);throw e;}
 }
 const anchor=fd===undefined?parent:proc(fd);
 const handle={
  name:n=>path.join(anchor,n), leaf,
  check(){
   const s=fs.lstatSync(parent,{bigint:true});
   if(!s.isDirectory()||s.isSymbolicLink()||!sameInode(s,expected)||fs.realpathSync(parent)!==parent)throw changed(target);
   if(fd!==undefined&&!sameInode(s,fs.fstatSync(fd,{bigint:true})))throw changed(target);
  },
  close(){if(fd!==undefined)fs.closeSync(fd);}
 };
 return handle;
}
function readHeld(h,target){
 h.check();const name=h.name(h.leaf),l=fs.lstatSync(name,{bigint:true});guardRegular(l,target);
 const fd=fs.openSync(name,C.O_RDONLY|(C.O_NOFOLLOW||0)|(C.O_NONBLOCK||0));
 try{
  const st=fs.fstatSync(fd,{bigint:true});guardRegular(st,target);
  if(!same(l,st))throw changed(target);
  const bytes=fs.readFileSync(fd);const after=fs.fstatSync(fd,{bigint:true});
  if(!same(st,after)||!same(after,fs.lstatSync(name,{bigint:true}))||BigInt(bytes.length)!==st.size)throw changed(target);
  h.check();return {bytes,stat:st,mode:fileMode(st)};
 }finally{fs.closeSync(fd);}
}
function readSnapshot(target){const h=parentHandle(target);try{return readHeld(h,target);}finally{h.close();}}
function requireSame(actual,expected,target){
 if(!expected||!same(actual.stat,expected.stat)||!actual.bytes.equals(expected.bytes))throw changed(target);
}
function matchesIdentity(snapshot,id){return id&&identityKeys.every(k=>typeof id[k]==='string'&&String(snapshot.stat[k])===id[k]);}
function atomicWrite(target,bytes,expected){
 if(!Buffer.isBuffer(bytes)||!expected)throw new Error('existing-file edit requires exact preflight snapshot');
 const h=parentHandle(target),tmp=h.name(`.capsule-edit-${process.pid}-${crypto.randomBytes(12).toString('hex')}.tmp`),dest=h.name(h.leaf);
 let fd,created=false,renamed=false,tempStat,createdStat;
 try{
  const original=readHeld(h,target);requireSame(original,expected,target);
  if(posix&&(original.mode&0o200)===0)throw new Error(`edit target has no owner write permission: ${target}`);
  h.check();fd=fs.openSync(tmp,C.O_WRONLY|C.O_CREAT|C.O_EXCL|(C.O_NOFOLLOW||0),0o600);created=true;createdStat=fs.fstatSync(fd,{bigint:true});
  fs.writeFileSync(fd,bytes);
  if(posix){
   const st=fs.fstatSync(fd,{bigint:true});
   if(st.uid!==original.stat.uid||st.gid!==original.stat.gid)fs.fchownSync(fd,Number(original.stat.uid),Number(original.stat.gid));
  }
  fs.fchmodSync(fd,original.mode);fs.fsyncSync(fd);tempStat=fs.fstatSync(fd,{bigint:true});
  if(fileMode(tempStat)!==original.mode||BigInt(bytes.length)!==tempStat.size||!tempStat.isFile()||tempStat.nlink!==1n||posix&&(tempStat.uid!==original.stat.uid||tempStat.gid!==original.stat.gid))throw new Error(`temporary file metadata changed: ${target}`);
  fs.closeSync(fd);fd=undefined;
  requireSame(readHeld(h,target),expected,target);h.check();
  if(!same(tempStat,fs.lstatSync(tmp,{bigint:true})))throw changed(target);
  fs.renameSync(tmp,dest);renamed=true;
  const after=readHeld(h,target);
  if(!sameInode(after.stat,tempStat)||!after.bytes.equals(bytes)||after.mode!==original.mode)throw changed(target);
  return after;
 }catch(e){
  if(renamed){const error=new Error(`edit committed but post-commit verification failed; do not overwrite a changed target: ${target}`,{cause:e});error.commitUncertain=true;throw error;}
  throw e;
 }finally{
  if(fd!==undefined)try{fs.closeSync(fd);}catch{}
  if(created&&!renamed)try{const st=fs.lstatSync(tmp,{bigint:true});if(createdStat&&sameInode(st,createdStat))fs.unlinkSync(tmp);}catch{}
  h.close();
 }
}
function unlinkSnapshot(target,expected){
 const h=parentHandle(target);try{requireSame(readHeld(h,target),expected,target);h.check();fs.unlinkSync(h.name(h.leaf));}finally{h.close();}
}
module.exports={readSnapshot,atomicWrite,unlinkSnapshot,statId,matchesIdentity};
