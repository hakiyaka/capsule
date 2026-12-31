"use strict";
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const test = require("node:test");
const core = require("../mcp/core.cjs");
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
function isolated(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-exact-page-test-"));
  const prior = process.env.CAPSULE_STATE;
  process.env.CAPSULE_STATE = root;
  t.after(() => {
    if (prior === undefined) delete process.env.CAPSULE_STATE; else process.env.CAPSULE_STATE = prior;
    fs.rmSync(root, { recursive: true, force: true });
  });
  return root;
}
function save(text) {
  return core.saveCapsule({ kind: "synthetic-test", source: "isolated", text, question: "", maxChars: 800 }).response.capsule_id;
}
const page = (id, mode, offset, max) => core.expandAnchor({capsule_id:id, mode, offset_bytes:offset, max_bytes:max}).response;
function recover(id,mode,expected,max) {
  let offset=0; const chunks=[]; const kinds=[];
  do {
    const result=page(id,mode,offset,max);
    const bytes=result.encoding==="utf8" ? Buffer.from(result.text,"utf8") : Buffer.from(result.data_base64,"base64");
    assert.equal(result.offset_bytes,offset);
    assert.equal(result.end_offset_bytes,offset+bytes.length);
    assert.equal(result.page_sha256,sha(bytes));
    assert.equal(result.sha256,sha(expected));
    assert.equal(result.size_bytes,expected.length);
    chunks.push(bytes); kinds.push(result.encoding);
    offset=result.next_offset_bytes;
  } while(offset!==null);
  assert.deepEqual(Buffer.concat(chunks),expected);
  return kinds;
}
test("opt-in exact UTF-8 faithfully preserves BOM, CR/LF, NUL, emoji and falls back for split pages", t=>{
  isolated(t); const text="\uFEFFx\r\n\0😀e\u0301\rZ";
  const id=save(text), expected=Buffer.from(text,"utf8");
  assert.deepEqual(recover(id,"exact-utf8",expected,8192),["utf8"]);
  assert.ok(recover(id,"exact-utf8",expected,1).includes("base64"));
  assert.ok(recover(id,"exact",expected,1).every(kind=>kind==="base64"));
  const eof=page(id,"exact-utf8",expected.length,1);
  assert.equal(eof.text,"");assert.equal(eof.next_offset_bytes,null);
});
test("auto conservatively compares escaped JSON wire size; legacy exact unchanged",t=>{
  isolated(t);
  const prose="Routine sample text with ordinary spaces.\n".repeat(30);
  const controls="\0\x01\x02\t".repeat(300);
  assert.deepEqual(recover(save(prose),"exact-auto",Buffer.from(prose),8192),["utf8"]);
  assert.deepEqual(recover(save(controls),"exact-auto",Buffer.from(controls),8192),["base64"]);
  const p=page(save(prose),"exact",0,8192);
  assert.equal(p.encoding,"base64");assert.ok(!Object.hasOwn(p,"text"));
});
test("new exact modes keep original range and content-verification rules",t=>{
  const root=isolated(t), id=save("test 🙂");
  for(const mode of ["exact-utf8","exact-auto"]){
    assert.throws(()=>page(id,mode,-1,4096),{code:"CAPSULE_EXACT_RANGE"});
    assert.throws(()=>page(id,mode,0,8193),{code:"CAPSULE_EXACT_RANGE"});
    assert.throws(()=>core.expandAnchor({capsule_id:id,mode,start_line:1}),{code:"CAPSULE_EXACT_RANGE"});
  }
  fs.writeFileSync(path.join(root,"capsules",id+".txt.gz"),zlib.gzipSync("altered"));
  for(const mode of ["exact","exact-utf8","exact-auto"])
    assert.throws(()=>page(id,mode,0,4096),{code:"CAPSULE_ARCHIVE_MISMATCH"});
});
