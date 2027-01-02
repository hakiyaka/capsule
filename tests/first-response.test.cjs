"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const view=require("../mcp/evidence-view.cjs");
const {compressText}=require("../mcp/unified.cjs");

test("ranges preserve every line, including blank lines, out-of-band diagnostics and queries",()=>{
  const rows=Array.from({length:1000},(_,i)=>"original line "+(i+1));
  rows[211]="";rows[212]="ERROR ğ";rows[214]="needle!";
  const text=rows.join("\n");
  const v=view.preview(text,{query:"needle!"},{exit_code:0},"generic");
  const lines=v.output.split("\n");
  let seen=0;
  for(let i=0;i<lines.length;i++){
    const m=/^(\d+)(?:-(\d+))? \| (.*)$/.exec(lines[i]);
    assert.ok(m);
    const first=Number(m[1]),last=Number(m[2]||m[1]);
    assert.equal(m[3],rows[first-1]);
    for(let k=first+1;k<=last;k++)assert.equal(lines[++i],rows[k-1]);
    seen+=last-first+1;
  }
  assert.equal(seen+v.preview.omitted,rows.length);
  assert.match(v.output,/212-216 \| \nERROR ğ\noriginal line 214\nneedle!/);
});

test("path groups preserve each case-sensitive directory and suffix and never fold warnings",()=>{
  const dir="src/components/long-directory-name/";
  const paths=Array.from({length:6},(_,i)=>dir+"code.js:"+(i+1)+":content / here");
  const rest=[dir+"warn.js:3:warning here",dir.toUpperCase()+"test.js:1:content",dir+"../other/file"];
  const result=view.pathGroups([...paths,...rest].join("\n"));
  const [header,...rows]=result.split("\n");
  assert.equal(header,"[dir ×6] "+dir);
  assert.deepEqual(rows.slice(0,6).map(s=>dir+s),paths);
  assert.deepEqual(rows.slice(6),rest);
  assert.equal(view.pathGroups(result),result);
  const txt=[...paths,...Array.from({length:180},(_,i)=>"item "+i),...rest].join("\n");
  for(const opts of [{query:"code.js"},{require_full:true},{mode:"full"},{archived:false}]){
    assert.doesNotMatch(compressText(txt,{profile:"generic",archived:true,...opts},{exit_code:0}).output,/\[dir ×/);
  }
});

function pass(i,name){
  return ["# Subtest: "+name,"ok "+i+" - "+name,"  ---","  duration_ms: 1.0200","  type: 'test'","  ..."].join("\n");
}
const clean=Array.from({length:200},(_,i)=>pass(i+1,"UTF-8 İstanbul "+i)).join("\n");
const other=[pass(201,"warning detected"),pass(202,"should remain # SKIP"),pass(203,"mismatch").replace("ok 203 - mismatch","ok 203 - different"),"not ok 204 - keep this\n  ---\n  severity: error\n  ..."].join("\n");
const tap=["# stdout","TAP version 13",clean,other,"1..204","# stderr",pass(1,"stderr content")].join("\n");
const opts={profile:"log",archived:true},ok={exit_code:0};
test("archived TAP fallback folds only identical plain pass records and avoids the stderr stream",()=>{
  const result=compressText(tap,opts,ok);
  assert.equal(result.route,"compressed");
  assert.ok(result.output.includes(other));
  assert.ok(result.output.endsWith(pass(1,"stderr content")));
  assert.equal(result.output.match(/^\+ ok /gm).length,200);
  const decoded=result.output.replace(/^# Capsule: plain TAP.*\n/m,"")
    .replace(/^\+ ok (\d+) - (.+) \[1\.0200\]$/gm,(_,n,name)=>pass(n,name));
  assert.equal(decoded,tap);
  const secret=tap.replace("TAP version 13","API_TOKEN=hidden-value\nTAP version 13");
  const hidden=compressText(secret,opts,ok);
  assert.doesNotMatch(hidden.output,/hidden-value|# Capsule: plain TAP/);
});
test("TAP folding requires confirmed status, framing and an archived, unfiltered request",()=>{
  for(const execution of [undefined,{exit_code:1},{exit_code:0,signal:"SIGTERM"}])
    assert.equal(view.compactTap(tap,opts,execution),null);
  for(const extra of [{archived:false},{mode:"full"},{require_full:true},{query:"test"},{max_chars:800}])
    assert.equal(view.compactTap(tap,{...opts,...extra},ok),null);
  for(const text of [tap.replace("TAP version 13",""),tap.replace("1..204",""),tap+"\n# stderr",tap+"\n+ ok forged",tap+"\0"])
    assert.equal(view.compactTap(text,opts,ok),null);
});
