"use strict";
// Optional local o200k_base ranks. Never download, execute or trust arbitrary
// tokenizer files. All comparisons include the rendered labels and references.
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { createHash } = require("node:crypto");
let ranks;
function localRanks() {
  if (ranks !== undefined) return ranks;
  ranks = null;
  try {
    const root = process.env.TIKTOKEN_CACHE_DIR ?? process.env.DATA_GYM_CACHE_DIR ?? path.join(os.tmpdir(),"data-gym-cache");
    if (!root || !path.isAbsolute(root)) return null;
    const file = path.join(root, "fb374d419588a4632f3f557e76b4b70aebbca790");
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size !== 3613922) return null;
    const data = fs.readFileSync(file);
    if (createHash("sha256").update(data).digest("hex") !== "446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d") return null;
    const table = new Map();
    for (const line of data.toString("ascii").trimEnd().split("\n")) {
      const i=line.indexOf(" ");
      table.set(Buffer.from(line.slice(0,i),"base64").toString("latin1"),Number(line.slice(i+1)));
    }
    ranks=table;
  } catch { /* No verified cache. */ }
  return ranks;
}
const split = /[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]*[\p{Ll}\p{Lm}\p{Lo}\p{M}]+(?:'[sStTmMdD]|'[rR][eE]|'[vV][eE]|'[lL][lL])?|[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]+[\p{Ll}\p{Lm}\p{Lo}\p{M}]*(?:'[sStTmMdD]|'[rR][eE]|'[vV][eE]|'[lL][lL])?|\p{N}{1,3}| ?[^\s\p{L}\p{N}]+[\r\n/]*|\s*[\r\n]+|\s+(?!\S)|\s+/gu;
function count(text) {
  const table=localRanks();
  if (!table || text.length>250000) return null;
  let total=0;
  const memo=new Map();
  for(const match of text.matchAll(split)){
    const word=match[0];
    if(memo.has(word)){total+=memo.get(word);continue;}
    const bytes=Buffer.from(word).toString("latin1");
    if(bytes.length>384)return null;
    if(table.has(bytes)){memo.set(word,1);total++;continue;}
    const parts=bytes.split("");
    while(parts.length>1){
      let best=Infinity,at=-1;
      for(let i=0;i+1<parts.length;i++){
        const score=table.get(parts[i]+parts[i+1]);
        if(score<best){at=i;best=score;}
      }
      if(at<0)break;
      parts.splice(at,2,parts[at]+parts[at+1]);
    }
    memo.set(word,parts.length);
    total+=parts.length;
  }
  return total;
}
function cheaper(a,b) {
  if(b.length>=a.length)return false;
  const x=count(a),y=count(b);
  if(x!==null&&y!==null)return y+4<x;
  return require("./core.cjs").tokenSafe(a,b,0.97,12);
}
module.exports={count,cheaper};
