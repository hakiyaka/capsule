"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const core = require("../mcp/core.cjs");
const edit = require("../mcp/edit.cjs");

test("new private state archives and metadata do not inherit broad umask permissions", {skip: process.platform === "win32"}, () => {
  const base=fs.mkdtempSync(path.join(os.tmpdir(),"capsule-private-state-"));
  const old=process.env.CAPSULE_STATE;
  const oldMask=process.umask(0o022);
  try {
    const state=path.join(base,"state"); process.env.CAPSULE_STATE=state;
    const target=path.join(base,"secret.txt");fs.writeFileSync(target,"private sample\n",{mode:0o600});
    const result=edit.edit({root:base,path:target,ops:[["r","sample","fixture"]]});
    const m=p=>fs.statSync(p).mode & 0o777;
    for(const d of [state,path.join(state,"capsules"),path.join(state,"metadata"),path.join(state,"result-futures")])assert.equal(m(d),0o700);
    for(const id of [result.response.files[0].exact_before,result.response.files[0].exact_after]) {
      assert.equal(m(path.join(state,"capsules",`${id}.txt.gz`)),0o600);
      assert.equal(m(path.join(state,"metadata",`${id}.json`)),0o600);
    }
    assert.equal(m(path.join(state,"sources.json")),0o600);
    // Existing state directory mode is never changed in a blanket migration.
    const legacy=path.join(base,"legacy");fs.mkdirSync(legacy,{mode:0o755});process.env.CAPSULE_STATE=legacy;
    core.saveCapsule({kind:"file",source:target,text:"synthetic legacy\n",maxChars:200});
    assert.equal(m(legacy),0o755);assert.equal(m(path.join(legacy,"capsules")),0o700);
  } finally {process.umask(oldMask);if(old===undefined)delete process.env.CAPSULE_STATE;else process.env.CAPSULE_STATE=old;fs.rmSync(base,{recursive:true,force:true});}
});

test("deduplicated file receipts remain bound to previously read paths only",()=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),"capsule-source-provenance-"));const old=process.env.CAPSULE_STATE;
  try {
    process.env.CAPSULE_STATE=path.join(base,"state");const a=path.join(base,"a.txt"),b=path.join(base,"b.txt"),c=path.join(base,"c.txt");
    for(const f of [a,b,c])fs.writeFileSync(f,"same\nline\n");
    const id=core.smartFile({path:a,mode:"capsule",max_chars:1000}).response.capsule_id;
    assert.equal(core.smartFile({path:b,mode:"capsule",max_chars:1000}).response.capsule_id,id);
    // A new same-text non-file capsule may replace the shared content metadata.
    core.saveCapsule({kind:"remember",source:"synthetic note",text:"same\nline\n",maxChars:1000});
    for(const f of [a,b])assert.equal(edit.edit({root:base,path:f,operation:"preview",baseline_capsule_id:id,ops:[["l",2,2,"LINE"]]}).response.committed,false);
    assert.throws(()=>edit.edit({root:base,path:c,operation:"preview",baseline_capsule_id:id,ops:[["l",2,2,"LINE"]]}),/baseline capsule/);
    fs.appendFileSync(a,"later\n");
    assert.throws(()=>edit.edit({root:base,path:a,operation:"preview",baseline_capsule_id:id,ops:[["l",2,2,"LINE"]]}),/stale/);
    assert.equal(fs.readFileSync(b,"utf8"),"same\nline\n");assert.equal(fs.readFileSync(c,"utf8"),"same\nline\n");
  }finally{if(old===undefined)delete process.env.CAPSULE_STATE;else process.env.CAPSULE_STATE=old;fs.rmSync(base,{recursive:true,force:true});}
});
