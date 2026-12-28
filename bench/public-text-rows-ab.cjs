"use strict";

// Data-only local codec benchmark. Do not treat bytes of an encoded object as
// model-visible text; the receiver must restore the exact original string.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { gzipSync, gunzipSync } = require("node:zlib");
const { encodeTextRows, decodeTextRows } = require("../client/text-rows.cjs");
const byteSize = s => Buffer.byteLength(s, "utf8");
const hash = s => createHash("sha256").update(s, "utf8").digest("hex");
const fixture = {
  "small": "a\nb\n",
  "empty": "",
  "repeated-rows": Array.from({length: 200}, (_, i) => `id=${i}; status=ready; category=public; count=${i % 7}; enabled=true\n`).join(""),
  "unicode-crlf-noeol": Array.from({length: 100}, (_, i) => `Şişli · item ${i} · 静岡 · القاهرة · e\u0301 · status=ready`).join("\r\n"),
  "tabbed-crlf": Array.from({length: 80}, (_, i) => `id=${i}\tclass=public\tstate=ok`).join("\r\n"),
  "high-entropy-rows": Array.from({length: 80}, (_, i) => createHash("sha256").update(`generated-public-${i}`).digest("hex")).join("\n"),
  "repeated-literal-lines": "same deterministic line with stable evidence\n".repeat(180),
};
function ordinaryGzip(text) {
  const buf = Buffer.from(text,"utf8");
  return { format:"ordinary-gzip-text", encoding:"utf-8", bytes:buf.length, sha256:hash(text), data:gzipSync(buf,{level:9}).toString("base64") };
}
function fromGzip(frame) {
  const bytes=gunzipSync(Buffer.from(frame.data,"base64")); const text=bytes.toString("utf8"); assert(bytes.equals(Buffer.from(text,"utf8"))); assert.equal(frame.bytes,bytes.length);assert.equal(frame.sha256,hash(text));return text;
}
function decodeProcess(kind,wire){
  return spawnSync(process.execPath,[__filename,kind],{input:Buffer.from(wire,"utf8"),maxBuffer:2*1024*1024});
}
function run(){
  const rows=[];let corruptionChecked=false;
  for(const [name,text] of Object.entries(fixture)){
    const rawJson=JSON.stringify(text);const frame=encodeTextRows(text);const candidateWire=frame===null?rawJson:JSON.stringify(frame);
    const physical=decodeProcess("--decode-row",candidateWire);assert.equal(physical.status,0);assert.equal(physical.stderr.length,0);assert(physical.stdout.equals(Buffer.from(text)));const actualCandidate=physical.stdout.toString("utf8");
    const ordinarySameCodec=encodeTextRows(text);const ordinarySameWire=ordinarySameCodec===null?rawJson:JSON.stringify(ordinarySameCodec);assert.equal(ordinarySameWire,candidateWire);
    const strong=ordinaryGzip(text);const gzipWire=JSON.stringify(strong);const useGzip=byteSize(gzipWire)<byteSize(rawJson);const ordinaryWire=useGzip?gzipWire:rawJson;const ordinaryPhysical=decodeProcess("--decode-ordinary",ordinaryWire);assert.equal(ordinaryPhysical.status,0);assert.equal(ordinaryPhysical.stderr.length,0);assert(ordinaryPhysical.stdout.equals(Buffer.from(text)));
    if(frame&&!corruptionChecked){const bad={...frame,sha256:"0".repeat(64)};assert.throws(()=>decodeTextRows(bad));const badPhysical=decodeProcess("--decode-row",JSON.stringify(bad));assert.notEqual(badPhysical.status,0);assert.equal(badPhysical.stdout.length,0);corruptionChecked=true;}
    rows.push({ case:name, source_utf8_bytes:byteSize(text), unencoded_json_wire_bytes:byteSize(rawJson), text_rows_route:frame===null?"raw-fallback":"text-rows", text_rows_actual_wire_bytes:byteSize(candidateWire), ordinary_gzip_base64_wire_bytes:byteSize(gzipWire), ordinary_same_codec_wire_bytes:byteSize(ordinarySameWire), strongest_ready_ordinary_route:useGzip?"gzip-base64":"raw", strongest_ready_ordinary_wire_bytes:byteSize(ordinaryWire), exact_decoded_literal_utf8_bytes:physical.stdout.length, physical_ordinary_decoded_stdout_bytes:ordinaryPhysical.stdout.length, exact_decode_both:true });
  }
  assert(corruptionChecked,"No positive codec activation in the public fixture");
  console.log(JSON.stringify({benchmark:"public-text-rows-ab",scope:"Pure local data-only codec, generated UTF-8 fixtures. Serialized JSON transfer bytes including wrapper/proof, actual child-process exact stdout decode for both paths; same-code ordinary parity and ready standard gzip/base64 or raw fallback. No model invocation, tool dispatch, provider token count or billing. Decoding is required before literal text is available. No dataset-frequency claim.",platform:process.platform,runtime:process.version,release_scope:"Unreleased checkout; package_version is metadata, not a published-release claim.",package_version:require("../package.json").version,cases:rows,corrupt_digest_rejected:corruptionChecked},null,2));
}
try{
  if(process.argv[2]==="--decode-row"||process.argv[2]==="--decode-ordinary"){
    const v=JSON.parse(fs.readFileSync(0,"utf8"));const text=typeof v==="string"?v:process.argv[2]==="--decode-row"?decodeTextRows(v):fromGzip(v);process.stdout.write(Buffer.from(text,"utf8"));
  }else run();
}catch(e){console.error(e.message);process.exitCode=1;}
