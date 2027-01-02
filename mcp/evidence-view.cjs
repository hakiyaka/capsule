"use strict";

// A numbered preview is only a view. The archive must remain retrievable.
const signal = /(?:\b(?:error|fatal|failed|failure|exception|warning|warn|panic|assertionerror|denied|timeout|skipped|todo|traceback|fail|not found|hata|uyarı|başarısız)\b|not ok\b|^# (?:stdout|stderr)|^\s*(?:at |Caused by:|Bail out!|Tests?:|Summary:|Passed:|Skipped:))/iu;
// Minified source matches can contain many kilobytes on either side of a
// diagnostic word. Keep every occurrence with its location and both sides.
// Never crop actual diagnostics, stderr, explicit query matches or log rows.
function fragments(row) {
  const windows=[];
  for (const match of row.matchAll(new RegExp(signal.source,"giu"))) {
    const start=Math.max(0,match.index-36),end=Math.min(row.length,match.index+match[0].length+36);
    const last=windows.at(-1);
    if (last && last.end>=start) last.end=end;
    else windows.push({start,end});
    if (windows.length>40) return row;
  }
  return windows.map(({start,end})=>{
    if (start && /[\udc00-\udfff]/.test(row[start])) start--;
    if (end<row.length && /[\udc00-\udfff]/.test(row[end])) end++;
    return "…[col "+(start+1)+"] "+row.slice(start,end)+"…";
  }).join(" ");
}
// Mark each consecutive range once. No selected source row is discarded.
function numbered(lines, selected) {
  const ids = [...selected].sort((a,b)=>a-b);
  const spans = [];
  for (let at=0;at<ids.length;) {
    const first=ids[at++];
    let last=first;
    while (ids[at]===last+1) last=ids[at++];
    const label=last>first ? (first+1)+"-"+(last+1) : String(first+1);
    spans.push(label+" | "+lines.slice(first,last+1).join("\n"));
  }
  return spans.join("\n");
}

// Retain the exact test number, name and duration. Only the redundant TAP
// subtest heading and fixed YAML framing of clean passes can be inferred.
function compactTap(text, options, execution) {
  if (!options.archived || execution?.exit_code!==0 || execution.signal || execution.spawn_error ||
      options.require_full || options.mode==="full" || options.query || options.question ||
      text.length<12000 || !/^TAP version 13\r?$/m.test(text) || !/^1\.\.\d+\r?$/m.test(text) ||
      /\r(?!\n)/.test(text) ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(text)) return null;
  const rows=text.split(/\r?\n/);
  const stop=rows.indexOf("# stderr");
  if (stop<1 || rows[0]!=="# stdout" || stop!==rows.lastIndexOf("# stderr") ||
      rows.some(row=>row.startsWith("# Capsule: plain TAP") || row.startsWith("+ ok "))) return null;
  const out=[];
  let changed=0, tap=false;
  for(let i=0;i<rows.length;i++){
    const row=rows[i];
    if(row==="TAP version 13") tap=true;
    if(/^1\.\.\d+$/.test(row)) tap=false;
    if(tap && i+5<stop && row.startsWith("# Subtest: ") && !signal.test(row) &&
       rows[i+2]==="  ---" && rows[i+4]==="  type: 'test'" && rows[i+5]==="  ..."){
      const ok=/^ok \d+ - (.+)$/.exec(rows[i+1]);
      const ms=/^  duration_ms: (\d+(?:\.\d+)?)$/.exec(rows[i+3]);
      if(ok && ms && row.slice(11)===ok[1] && !ok[1].includes("#") && !signal.test(rows[i+1])){
        if (!changed++) out.push("# Capsule: plain TAP passes as + ok N - subtest [duration_ms], type=test");
        out.push("+ "+rows[i+1]+" ["+ms[1]+"]");
        i+=5;
        continue;
      }
    }
    out.push(row);
  }
  if(changed<4)return null;
  const output=out.join("\n");
  if(output.length>=text.length*0.88 || (options.max_chars!=null && output.length>Number(options.max_chars)))return null;
  return {route:"compressed",profile:"log",output,raw_chars:text.length,query_coverage:1};
}

// Factor only complete directory components shared by consecutive paths.
// A legend and explicit row count delimit each group. Do not rewrite code,
// diagnostic lines, query hits or paths with traversal components.
function pathGroups(output) {
  if(output.includes("[dir ×"))return output;
  const rows=output.split("\n"), result=[];
  const directory=s=>{
    if (s.length<26 || signal.test(s)) return "";
    const match=/^((?:[A-Za-z]:)?[\p{L}\p{N}_.@/\\-]+[\\/])[\p{L}\p{N}_.@-]+(?::\d+:.*)?$/u.exec(s);
    return match && !/[\\/]\.\.?[\\/]/.test(match[1]) ? match[1] : "";
  };
  for(let i=0;i<rows.length;){
    const first=rows[i];
    const prefix=directory(first);
    if(prefix.length<18){result.push(first);i++;continue;}
    let end=i+1;
    while(end<rows.length && directory(rows[end])===prefix)end++;
    if (end-i<4 || (end-i-1)*prefix.length<96){
      while(i<end)result.push(rows[i++]);
      continue;
    }
    result.push("[dir ×"+(end-i)+"] "+prefix);
    while(i<end)result.push(rows[i++].slice(prefix.length));
  }
  return result.join("\n");
}

function preview(text, options, execution, profile) {
  if (text.length < 12000 || !execution || !Number.isInteger(execution.exit_code) || execution.signal ||
      execution.spawn_error || options.require_full || options.mode === "full" ||
      options.passthrough_chars >= text.length ||
      !["env","listing","grep","generic","build","diagnostic","raw"].includes(profile) ||
      options.profile === "raw" || /^(?:# stdout\s*)?[\[{]/.test(text.trimStart())) return null;
  const query = String(options.query || options.question || "").toLowerCase().trim();
  const terms = [...new Set(query.match(/[\p{L}\p{N}_$.-]{2,}/gu)||[])];
  if (query && (!terms.length || terms.length > 16)) return null;
  const lines = text.split(/\r?\n/);
  if (lines.length < 25) return null;
  // For a failed listing/search keep the complete stderr stream as well
  // as its status. If the stream boundary is ambiguous, retain everything.
  const failed = execution.exit_code !== 0;
  const separator=lines.indexOf("# stderr");
  if (failed && (!["listing","grep"].includes(profile) || separator<1 ||
      separator!==lines.lastIndexOf("# stderr") || lines[0]!=="# stdout")) return null;
  const budget = Math.min(12000, Math.max(600, Number(options.max_chars)||12000));
  const selected = new Set(), neighbours = new Set();
  let length=0, found=false;
  const fragmentLines=[];
  function keep(i) {
    if (i<0 || i>=lines.length || selected.has(i)) return;
    selected.add(i);
    length += lines[i].length + String(i+1).length + 4;
  }
  for (let i=0;i<lines.length;i++) {
    const row = lines[i];
    const match = terms.length && terms.some(t=>row.toLowerCase().includes(t));
    if (match) found=true;
    if (!match && row.length>4096 && i<separator && ["listing","grep"].includes(profile) &&
        !signal.test(row.slice(0,256)) && signal.test(row)) {
      const summary=fragments(row);
      if (summary.length<row.length) { lines[i]=summary; fragmentLines.push(i+1); }
    }
    if (match || signal.test(row) || (failed && i>=separator)) {
      keep(i); neighbours.add(i-1); neighbours.add(i+1);
    }
    if (length > budget) return null;
  }
  if (query && !found) return null;
  const optional = i => {
    if(i<0 || i>=lines.length || lines[i].length>600 || length+lines[i].length+14>budget) return;
    keep(i);
  };
  for(const i of neighbours) optional(i);
  for(let i=0;i<5;i++) { optional(i); optional(lines.length-1-i); }
  if (selected.size<4 || (failed && selected.size<=lines.length-separator+1)) return null;
  const output = numbered(lines,selected);
  if (selected.size === lines.length || JSON.stringify(output).length+350>=text.length*0.85) return null;
  return {route:"compressed",profile,output,raw_chars:text.length,query_coverage:1,
    preview:{lines:lines.length,omitted:lines.length-selected.size,restore:"expand",
      ...(fragmentLines.length?{partial_lines:fragmentLines,exact_mode:"exact-utf8"}:{})}};
}
function preserves(raw, output) {
  const seen = new Set(output.split(/\r?\n/).map(x=>x.trimEnd()));
  return raw.split(/\r?\n/).every(line=>!signal.test(line)||seen.has(line.trimEnd()));
}
module.exports={preview,preserves,compactTap,pathGroups};
