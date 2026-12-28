"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const {spawnSync} = require("node:child_process");
const {encodeTextRows, decodeTextRows} = require("../client/text-rows.cjs");

const hash = (s) => createHash("sha256").update(s).digest("hex");
const copy = (x) => JSON.parse(JSON.stringify(x));
const serialized = (v) => Buffer.byteLength(JSON.stringify(v),"utf8");

function table(rows = 360) {
  const species = ["birch", "çınar", "茶"];
  const zones = ["north", "east", "south", "west"];
  return Array.from({length: rows}, (_, i) =>
    `row=${String(i + 12).padStart(5,"0")} species=${species[i % 3]} remaining=${9000-i*7} zone=${zones[i % 4]} \t`
    + (i === rows - 1 ? "" : i % 7 === 0 ? "\n" : "\r\n")).join("");
}
function makeFrame(text, blocks) {
  return {format:"capsule-text-rows",version:1,encoding:"utf-8",bytes:Buffer.byteLength(text),sha256:hash(text),blocks};
}
test("no-size-win and invalid-UTF8 inputs use the literal path", () => {
  assert.equal(encodeTextRows(""), null);
  assert.equal(encodeTextRows("x\r\ny\n"), null);
  assert.equal(encodeTextRows("\ud800"), null);
  assert.equal(encodeTextRows(9), null);
  assert.equal(encodeTextRows("x".repeat(512*1024+1)), null);
  assert.equal(encodeTextRows("\n".repeat(16385)), null);
  const opaque = Array.from({length:40},(_,i) => createHash("sha256").update("deterministic opaque fixture " + i).digest("hex")).join("\n");
  assert.equal(encodeTextRows(opaque),null);
});

test("generic padded increasing/decreasing and cyclic columns survive exact transport", () => {
  const text = table();
  const frame = encodeTextRows(text);
  assert.ok(frame);
  assert.equal(frame.format,"capsule-text-rows");
  assert.equal(frame.bytes,Buffer.byteLength(text,"utf8"));
  assert.equal(frame.sha256,hash(text));
  assert.ok(serialized(frame) * 10 <= serialized(text) * 9);
  assert.ok(serialized(text)-serialized(frame)>=64);
  assert.ok(frame.blocks.some((b)=>typeof b==="object"&&b.columns.some((c)=>c?.kind==="ramp")));
  assert.ok(frame.blocks.some((b)=>typeof b==="object"&&b.columns.some((c)=>c?.kind==="cycle")));
  const wire=JSON.stringify(frame);
  assert.equal(decodeTextRows(JSON.parse(wire)),text);
  assert.equal(Buffer.from(decodeTextRows(JSON.parse(wire))).compare(Buffer.from(text)),0);
  const child = spawnSync(process.execPath,["-e",`
    let b="";process.stdin.setEncoding("utf8");
    process.stdin.on("data",x=>b+=x);
    process.stdin.on("end",()=>process.stdout.write(require(process.argv[1]).decodeTextRows(JSON.parse(b))));
  `,require.resolve("../client/text-rows.cjs")],{input:wire,encoding:null,maxBuffer:2*1024*1024,timeout:10000});
  assert.equal(child.status,0,String(child.stderr));
  assert.deepEqual(child.stdout,Buffer.from(text,"utf8"));
});

test("irregular lines, Unicode, mixed line endings and no terminal newline are preserved", () => {
  const text = "distinct heading 🌿\r\n" + table(180) + "\r\n\tblank style\n" + table(170) + "\n-- last é e\u0301";
  const f = encodeTextRows(text);
  assert.ok(f);
  assert.equal(decodeTextRows(copy(f)),text);
  assert.equal(hash(decodeTextRows(copy(f))),hash(text));
});

test("explicit decoder supports constant, ramp, cycle, values and literal blocks", () => {
  const want="head\r\n004:ç/ab\n003:茶/ac\n002:ç/ad";
  const f=makeFrame(want,["head\r\n",{rows:3,columns:[
    {kind:"ramp",start:4,step:-1,pad:3},":",{kind:"cycle",values:["ç","茶"]},"/",
    {kind:"values",values:["ab\n","ac\n","ad"]}
  ]}]);
  assert.equal(decodeTextRows(copy(f)),want);
});

test("malformed shape/digest/overflow/bounds reject before returning any text", () => {
  const f=encodeTextRows(table());
  assert.ok(f);
  const malformed=[
    {...f,format:"ROW/1"},
    {...f,version:2},
    {...f,extra:"no"},
    {...f,sha256:"0".repeat(64)},
    {...f,bytes:f.bytes-1},
    {...f,bytes:f.bytes+1},
    {...f,bytes:512*1024+1},
    {...f,bytes:NaN},
    {...f,bytes:true},
    {...f,blocks:[""]},
    {...f,blocks:["\udfff"]},
    {...f,blocks:[{rows:0,columns:["x"]}]},
    {...f,blocks:[{rows:16385,columns:["x"]}]},
    {...f,blocks:[{rows:1,columns:new Array(129).fill("x")}]},
    {...f,blocks:[{rows:16384,columns:new Array(128).fill("x")}]},
    {...f,blocks:[{rows:3,columns:[{kind:"values",values:["x","y"]}]}]},
    {...f,blocks:[{rows:3,columns:[{kind:"cycle",values:[]}]}]},
    {...f,blocks:[{rows:3,columns:[{kind:"cycle",values:["x",""]}]}]},
    {...f,blocks:[{rows:3,columns:[{kind:"ramp",start:0,step:-1,pad:0}]}]},
    {...f,blocks:[{rows:3,columns:[{kind:"ramp",start:Number.MAX_SAFE_INTEGER,step:1,pad:0}]}]},
    {...f,blocks:[{rows:1,columns:[{kind:"ramp",start:0,step:0,pad:100000000}]}]},
    {...f,blocks:[{rows:1,columns:[{kind:"unknown",values:["x"]}]}]},
    {...f,blocks:new Array(1025).fill("x")},
    {...f,blocks:new Array(1)},
    {...f,blocks:[{rows:1,columns:["x"],extra:true}]},
    {...f,blocks:[{rows:2,columns:[{kind:"ramp",start:1,step:1,pad:0,extra:true}]}]},
    JSON.parse(JSON.stringify(f).replace('"version":1','"version":1,"__proto__":{}')),
  ];
  for (const bad of malformed) assert.throws(()=>decodeTextRows(bad),TypeError);
  let accessorRan=false;
  const getter=copy(f);
  Object.defineProperty(getter,"bytes",{enumerable:true,get(){accessorRan=true;return f.bytes;}});
  assert.throws(()=>decodeTextRows(getter),TypeError);
  assert.equal(accessorRan,false);
  assert.throws(()=>decodeTextRows(makeFrame("x",[{rows:1,columns:["y"]}])),TypeError);
});
