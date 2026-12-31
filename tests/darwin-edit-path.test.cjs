"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { normalizeDarwinEditPath: normalize } = require("../mcp/darwin-edit-path.cjs");
const edit = require("../mcp/edit.cjs");
const core = require("../mcp/core.cjs");

const dir = (mode=0o755,uid=0,ino=10) => ({uid,mode,ino,dev:1,isDirectory:()=>true,isSymbolicLink:()=>false});
const link = (uid=0) => ({uid,ino:2,dev:1,mode:0o777,isDirectory:()=>false,isSymbolicLink:()=>true});
function fake(prefix, modify={}) {
 const canonical="/private"+prefix;
 const d=dir(prefix==="/tmp"?0o1777:0o755,0,11);
 const map={"/":dir(),"/private":dir(),[prefix]:link(),[canonical]:d,...modify.map};
 return {
  lstatSync(key){ if(!map[key]) throw Error("missing"); return map[key]; },
  readlinkSync(){return modify.linkTarget??canonical.slice(1);},
  realpathSync(key){return modify.realpath?.[key]??canonical;},
  statSync(){return modify.followed??d;},
 };
}
test("only independently verified stock Darwin prefixes normalize, without walking the suffix",()=>{
 for (const prefix of ["/var","/tmp"]) {
  const io=fake(prefix);
  assert.equal(normalize(prefix+"/folder/file","darwin",io),"/private"+prefix+"/folder/file");
  assert.equal(normalize(prefix,"darwin",io),"/private"+prefix);
  assert.equal(normalize(prefix+"suffix/folder","darwin",io),prefix+"suffix/folder");
  assert.equal(normalize(prefix+"/folder","linux",io),prefix+"/folder");
  assert.equal(normalize("/approved/var/folder","darwin",io),"/approved/var/folder");
  // The suffix is not dereferenced by this alias helper; it is validated by
  // the regular root+canonical containment and edit parent guard afterwards.
  assert.equal(normalize(prefix+"/child-alias/file","darwin",io),"/private"+prefix+"/child-alias/file");
 }
});
test("unverified alias ownership, link target, root trust, realpath or identity do not normalize",()=>{
 for (const m of [
  {map:{"/var":link(501)}}, {map:{"/":dir(0o777)}}, {map:{"/private":dir(0o777)}},
  {map:{"/private":link()}}, {map:{"/private/var":dir(0o777,0,11)}},
  {map:{"/private/var":dir(0o755,501,11)}}, {map:{"/private/var":link()}},
  {linkTarget:"../somewhere-else"}, {realpath:{"/var":"/not-private"}},
  {realpath:{"/private/var":"/nested-alias"}}, {followed:dir(0o755,0,99)},
 ]) assert.equal(normalize("/var/folder","darwin",fake("/var",m)),"/var/folder");
 const broken={lstatSync(){throw Error("absent");}};
 assert.equal(normalize("/tmp/file","darwin",broken),"/tmp/file");
});
test("arbitrary in-root directory alias still refuses an edit and transaction state alias", t=>{
 const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"capsule-darwin-negative-")));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const root=path.join(base,"root"),actual=path.join(root,"actual");
 fs.mkdirSync(root);fs.mkdirSync(actual);
 const target=path.join(actual,"note.txt");fs.writeFileSync(target,"keep\n");
 const alias=path.join(root,"bad-link"), stateAlias=path.join(base,"state-link"),realState=path.join(base,"state");
 fs.mkdirSync(realState);
 try {fs.symlinkSync(actual,alias,process.platform==="win32"?"junction":"dir");
      fs.symlinkSync(realState,stateAlias,process.platform==="win32"?"junction":"dir");}
 catch(e){if(["EPERM","EACCES","ENOTSUP"].includes(e.code)){t.skip("symlink not available");return;}throw e;}
 assert.throws(()=>edit.edit({root,path:path.join(alias,"note.txt"),ops:[["r","keep","bad"]]}),/ambiguous parent/);
 const previous=process.env.CAPSULE_STATE;
 try{
  process.env.CAPSULE_STATE=stateAlias;
  assert.throws(()=>edit.edit({root,path:target,ops:[["r","keep","bad"]]}),/unsafe edit transaction state path/);
 }finally{if(previous===undefined)delete process.env.CAPSULE_STATE;else process.env.CAPSULE_STATE=previous;}
 assert.equal(fs.readFileSync(target,"utf8"),"keep\n");
 assert.deepEqual(fs.readdirSync(realState),[]);
});
test("macOS stock temp alias allows edits, exact undo, and denies nested links", {skip:process.platform!=="darwin"}, t=>{
 const aliasRoot="/tmp";
 const root=fs.mkdtempSync(path.join(aliasRoot,"capsule-actual-darwin-"));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const target=path.join(root,"note.txt"),state=path.join(root,"state"),nested=path.join(root,"nested");
 fs.writeFileSync(target,"old\n",{mode:0o600});fs.mkdirSync(nested);
 const hidden=path.join(nested,"other");fs.writeFileSync(hidden,"untouched\n");const symlink=path.join(root,"arbitrary");fs.symlinkSync(nested,symlink,"dir");
 const previous=process.env.CAPSULE_STATE;
 try{
  process.env.CAPSULE_STATE=state;
  const first=edit.edit({root,path:target,ops:[["r","old","new"]]}).response;
  assert.equal(fs.readFileSync(target,"utf8"),"new\n");
  assert.equal(first.files[0].path,fs.realpathSync(target));
  edit.edit({operation:"undo",transaction_id:first.transaction_id,confirm:true});
  assert.equal(fs.readFileSync(target,"utf8"),"old\n");
  assert.equal(fs.statSync(target).mode&0o777,0o600);
  const anotherRoot=fs.realpathSync(root);
  const second=edit.edit({root:anotherRoot,path:target,ops:[["r","old","mixed"]]}).response;
  assert.equal(fs.readFileSync(target,"utf8"),"mixed\n");
  edit.edit({operation:"undo",transaction_id:second.transaction_id,confirm:true});
  const same=path.join(root,"same.txt");fs.writeFileSync(same,"old\n");
  const id=core.smartFile({path:target,mode:"capsule",max_chars:1000}).response.capsule_id;
  core.saveCapsule({kind:"remember",source:"same-content synthetic note",text:"old\n",maxChars:1000});
  assert.equal(core.hasFileBaselineSource(id, fs.realpathSync(target)),true);
  assert.equal(core.hasFileBaselineSource(id, fs.realpathSync(same)),false);
  assert.equal(edit.edit({root,path:target,operation:"preview",baseline_capsule_id:id,ops:[["l",1,1,"new"]]}).response.committed,false);
  assert.throws(()=>edit.edit({root,path:same,operation:"preview",baseline_capsule_id:id,ops:[["l",1,1,"new"]]}),/baseline capsule/);
  assert.throws(()=>edit.edit({root,path:path.join(symlink,"other"),ops:[["r","untouched","bad"]]}),/ambiguous parent/);
  assert.equal(fs.readFileSync(hidden,"utf8"),"untouched\n");
 }finally{if(previous===undefined)delete process.env.CAPSULE_STATE;else process.env.CAPSULE_STATE=previous;}
});
