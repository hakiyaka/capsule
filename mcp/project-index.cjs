"use strict";

// Only this launch-time adapter touches the filesystem. A tool request cannot
// alter the root, enumerate directories, supply a path or refresh snapshots.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { LIMITS: SOURCE, capture } = require("./source-snapshots.cjs");

const LIMITS = Object.freeze({ ...SOURCE, hits: 5, terms: 8, passage: 176, window: 512, overlap: 128 });
const LABEL = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const WORD = /[\p{L}\p{M}\p{N}_]+/gu;
const controlOrSpecial = /[\x00-\x1f\x7f:*?"<>|]/u;
const device = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
// Defense in depth, not a detector for arbitrary secrets in an ordinary file.
const reserved = /^(?:sessions?|credentials?|permissions?|secrets?|auth\.json|settings\.json|known_hosts|authorized_keys|id_(?:rsa|ed25519|ecdsa|dsa)(?:\.pub)?)$/i;
const secretExt = /\.(?:pem|key|p12|pfx|kdbx)$/i;
const fail = s => { throw new Error(s); };
const saneString = s => typeof s === "string" && Buffer.from(s, "utf8").toString("utf8") === s;
const lexical = s => s.normalize("NFC").toLowerCase().normalize("NFC");
const wordList = s => (s.match(WORD) || []).map(lexical);

function safeComponent(s) {
  return saneString(s) && s.length > 0 && s.length <= 255 && !s.startsWith(".") && !/[. ]$/.test(s) &&
    !controlOrSpecial.test(s) && !device.test(s) && !reserved.test(s) && !secretExt.test(s);
}
function ownerControlled(st) {
  // POSIX mode check only; Windows grants must be in an owner-managed ACL tree.
  return typeof process.getuid !== "function" || (st.uid===process.getuid() && (st.mode & 0o022)===0);
}
function checkPhysicalDirs(base,parts,bound=false) {
  let here=base,st=fs.lstatSync(here);
  if (!st.isDirectory() || st.isSymbolicLink() || (bound && !ownerControlled(st))) fail("Invalid project directory");
  for (const part of parts) {
    here=path.join(here,part); st=fs.lstatSync(here);
    if (!st.isDirectory() || st.isSymbolicLink() || (bound && !ownerControlled(st))) fail("Invalid project directory");
  }
  if (path.relative(fs.realpathSync.native(here),here)) fail("Invalid project directory");
  return st;
}
function ownerRoot(s) {
  if (!saneString(s) || s.length > 4096 || !path.isAbsolute(s)) fail("Specify a physical absolute project directory");
  if (process.platform === "win32" && !/^[A-Za-z]:[\\/]/.test(s)) fail("Use a local drive project directory");
  if (process.platform !== "win32" && s.includes("\\")) fail("Invalid project directory");
  const base = path.parse(s).root;
  const parts = s.slice(base.length).split(/[\\/]/);
  if (!parts.every(safeComponent)) fail("Invalid project directory");
  const root = path.resolve(s);
  try {
    const st=checkPhysicalDirs(base,parts);
    if (!ownerControlled(st)) fail("Invalid project directory");
    return { root, st };
  } catch { fail("Project must be an existing physical directory"); }
}
function parse(argv) {
  if (!Array.isArray(argv) || argv[0] !== "--project" || argv.length < 5 || (argv.length-2) % 3 || argv.length > 2+3*LIMITS.files)
    fail("Use --project DIRECTORY followed by one to eight --source LABEL RELATIVE_FILE bindings");
  // Check lexical restrictions before stat/open; reject the entire profile if a binding fails.
  const selections = [], labels = new Set(), names = new Set();
  for (let i=2; i<argv.length; i+=3) {
    const [flag,label,relative] = argv.slice(i,i+3);
    if (flag !== "--source" || typeof label !== "string" || !LABEL.test(label) || labels.has(label))
      fail("Invalid or duplicate project source label");
    // One portable spelling; deny drive-relative, alternate streams, rooted, hidden and parent paths.
    if (!saneString(relative) || relative.length > 1024 || relative.includes("\\") || !relative.split("/").every(safeComponent))
      fail("Use an ordinary relative project file without hidden or protected path components");
    const folded = process.platform === "win32" ? relative.toLowerCase() : relative;
    if (names.has(folded)) fail("Duplicate project file");
    labels.add(label); names.add(folded);
    selections.push({label,relative});
  }
  return { ...ownerRoot(argv[1]), selections };
}
function getSnapshots(argv) {
  const {root,st: rootStat,selections} = parse(argv);
  const documents = [], identities = new Set();
  let total = 0;
  for (const {label,relative} of selections) {
    const file = path.join(root, ...relative.split("/"));
    // parse() disallows any traversal. This independent containment check guards future parsing changes.
    const rel = path.relative(root, file);
    if (!rel || rel === ".." || rel.startsWith(".."+path.sep) || path.isAbsolute(rel)) fail("Invalid project binding");
    let data, ident;
    try {
      checkPhysicalDirs(root,relative.split("/").slice(0,-1),true);
      const selected = fs.lstatSync(file);
      if (!selected.isFile() || selected.isSymbolicLink() || !ownerControlled(selected) || selected.nlink !== 1 || path.relative(fs.realpathSync.native(file), file))
        fail("Invalid project binding");
      ident = selected.dev + ":" + selected.ino;
      if (identities.has(ident)) fail("Duplicate project binding");
      // Inspect and read the same open file, using the common UTF-8/size/stability validation.
      data = capture(file,LIMITS.totalBytes-total,selected);
      const after = fs.lstatSync(root);
      if (after.dev !== rootStat.dev || after.ino !== rootStat.ino || path.relative(fs.realpathSync.native(root),root))
        fail("Changed project binding");
    } catch { fail("Source must be a single-link physical, bounded, stable UTF-8 file in the selected project"); }
    identities.add(ident); total += data.bytes;
    // A lookup key, not a password: every client of this registration may read its entire corpus.
    const ref = "src1_" + createHash("sha256").update(JSON.stringify([
      "capsule/project-source/1", root, String(rootStat.dev), String(rootStat.ino), label, relative, data.sha256
    ])).digest("base64url");
    documents.push({ label, ref, ...data });
  }
  return documents;
}

const only = (p,keys) => p !== null && typeof p === "object" && !Array.isArray(p) &&
  Object.keys(p).every(k=>keys.includes(k));
function integer(value, initial, min, max) {
  if (value === undefined) return initial;
  if (!Number.isSafeInteger(value) || value < min || value > max) fail("Invalid project range");
  return value;
}
function listReceipt(doc) { return {label:doc.label,ref:doc.ref,bytes:doc.bytes,code_points:doc.chars.length,sha256:doc.sha256}; }

// Select from overlapping passages, not the whole file: a result cannot win
// solely because two query terms appeared at opposite ends of a long report.
// A fixed stride bounds passage count even for degenerate line/heading input.
function buildIndex(docs) {
  const passages=[], postings=new Map();
  for (const doc of docs) {
    const a=doc.chars, stride=LIMITS.window-LIMITS.overlap;
    for (let from=0; from<a.length; from+=stride) {
      const to=Math.min(a.length,from+LIMITS.window), text=a.slice(from,to).join("");
      // Do not count window fragments as a whole word (e.g. middle of a long identifier).
      const words=new Map();
      for (const m of text.matchAll(WORD)) {
        if ((from && m.index===0 && /[\p{L}\p{M}\p{N}_]/u.test(a[from-1])) ||
            (to<a.length && m.index+m[0].length===text.length && /[\p{L}\p{M}\p{N}_]/u.test(a[to]))) continue;
        if (m[0].length>256) continue;
        const w=lexical(m[0]);
        if (!words.has(w)) words.set(w,[]);
        words.get(w).push(m.index,m.index+m[0].length);
      }
      const id=passages.push({doc,from,text})-1;
      for (const [w, offsets] of words) {
        if (!postings.has(w)) postings.set(w,new Map());
        postings.get(w).set(id,offsets);
      }
      if (to===a.length) break;
    }
  }
  return {passages,postings};
}

// Sliding coverage window over matching lexemes, not model-generated relevance.
function tightMatch(votes) {
  const hits = [];
  for (let i=0;i<votes.length;i++) {
    const v=votes[i];
    for (let j=0;j<v.length;j+=2) hits.push([v[j],v[j+1],i]);
  }
  hits.sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
  let left=0,filled=0,best;
  const seen=Array(votes.length).fill(0);
  for (let right=0;right<hits.length;right++) {
    const [,,which]=hits[right];
    if (!seen[which]++) filled++;
    while (filled===votes.length) {
      const start=hits[left][0], end=hits[right][1];
      if (!best || end-start < best[1]-best[0]) best=[start,end];
      if (!--seen[hits[left++][2]]) filled--;
    }
  }
  return best;
}
function createIndex(argv) {
  const docs=getSnapshots(argv), byRef=new Map(docs.map(d=>[d.ref,d]));
  const {passages,postings}=buildIndex(docs);
  function search(p) {
    if (!only(p,["operation","query","label","limit"])) fail("Invalid project search arguments");
    if (!saneString(p.query) || !p.query.length || p.query.length>256 || Array.from(p.query).length>LIMITS.query)
      fail("Invalid project query");
    const terms=[...new Set(wordList(p.query))];
    if (!terms.length || terms.length>LIMITS.terms) fail("Search requires one to eight word terms");
    if (p.label !== undefined && !docs.some(d=>d.label===p.label)) fail("Unknown project label");
    const limit=integer(p.limit,3,1,LIMITS.hits);
    const lists=terms.map(w=>postings.get(w));
    if (lists.some(x=>!x)) return {hits:[]};
    const seed=lists.reduce((a,b)=>a.size<=b.size ? a:b), results=[];
    for (const id of seed.keys()) {
      const {doc,from,text}=passages[id];
      if (p.label!==undefined && doc.label!==p.label) continue;
      const votes=lists.map(x=>x.get(id));
      if (votes.some(x=>!x)) continue;
      const [at,end]=tightMatch(votes);
      const match=from+Array.from(text.slice(0,at)).length, finish=match+Array.from(text.slice(at,end)).length;
      // Never imply that terms separated beyond the preview length are all visible.
      const start=Math.max(0,match-Math.min(40,Math.max(0,LIMITS.passage-(finish-match))));
      results.push({doc,match,end:finish,start,span:finish-match});
    }
    results.sort((a,b)=>a.span-b.span || (a.doc.label<b.doc.label?-1:a.doc.label>b.doc.label?1:0) || a.match-b.match);
    const hits=[],taken=new Set();
    for (const r of results) {
      const k=r.doc.ref+":"+r.match;
      if (taken.has(k)) continue;
      taken.add(k);
      const end=Math.min(r.doc.chars.length,r.start+LIMITS.passage);
      hits.push({label:r.doc.label,ref:r.doc.ref,offset:r.start,text:r.doc.chars.slice(r.start,end).join(""),
        ...(end<r.end?{match_end:r.end}:{})});
      if (hits.length===limit) break;
    }
    return {hits};
  }
  return { count:docs.length, run(p) {
    if (p?.operation==="list" && only(p,["operation"])) return {sources:docs.map(listReceipt)};
    if (p?.operation==="search") return search(p);
    if (p?.operation==="read" && only(p,["operation","ref","offset","limit"])) {
      if (typeof p.ref!=="string" || !byRef.has(p.ref)) fail("Unknown or stale project receipt");
      const d=byRef.get(p.ref),offset=integer(p.offset,0,0,d.chars.length),lim=integer(p.limit,512,1,LIMITS.page);
      const end=Math.min(d.chars.length,offset+lim);
      return {ref:d.ref,offset,text:d.chars.slice(offset,end).join(""),next_offset:end<d.chars.length?end:null};
    }
    fail("Use project list, search, or read with only documented fields");
  }};
}
module.exports={createIndex,LIMITS};
