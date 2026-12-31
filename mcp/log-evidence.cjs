"use strict";

// An opt-in, loss-aware display planner. It never reads files or runs commands.
// Distinct nonroutine rows, including identifiers, remain byte-for-byte as JS
// strings. Source positions refer to the complete archived decoded-text view,
// not inferred stdout/stderr sections. The archive, not this display, is exact.
const MAX_BYTES = 256 * 1024;
const MAX_LINES = 8192;
const MAX_LINE = 4096;
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u;
const STRUCTURED = /^\s*[\[{]/u;
const ROUTINE = /^(?:\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z )?INFO (heartbeat worker|progress item) ([0-9]{1,9}) (latency|elapsed) ([0-9]{1,9})ms$/u;

function rows(text) {
  const lines = text.split(/\r\n|\r|\n/u);
  if (lines.length && lines[lines.length - 1] === "" && /[\r\n]$/u.test(text)) lines.pop();
  return lines;
}
function literals(query) {
  return [...new Set((String(query || "").normalize("NFC").toLowerCase().match(/[\p{L}\p{M}\p{N}_$.-]+/gu) || []).filter(Boolean))];
}
function queryRow(line, terms) {
  if (!terms.length) return false;
  const folded = line.normalize("NFC").toLowerCase();
  return terms.some(term => folded.includes(term));
}
function exactKey(text) { return `e:${text}`; }
function routineLine(text) {
  const m = text.match(ROUTINE);
  // Both the event kind and measurement name are explicit. No guessing that
  // arbitrary numbers are time, noise, identifiers, or status codes.
  if (!m || (m[1] === "heartbeat worker") !== (m[3] === "latency")) return null;
  return { key: `r:${m[1]}:${m[3]}`, event: m[1], unit: m[3], id: Number(m[2]), ms: Number(m[4]) };
}
function build(lines, terms, allowRoutine, maxChars) {
  const groups = new Map();
  for (let i = 0; i < lines.length; ++i) {
    const text = lines[i], position = i + 1;
    // A query match is retained exactly and cannot join a generalized group.
    const routine = allowRoutine && !queryRow(text, terms) ? routineLine(text) : null;
    const key = routine ? routine.key : exactKey(text);
    let group = groups.get(key);
    if (!group) {
      group = { first: position, last: position, count: 0, text, routine,
        minId: routine?.id, maxId: routine?.id, minMs: routine?.ms, maxMs: routine?.ms,
        rows: routine ? [] : null };
      groups.set(key, group);
    }
    group.count++; group.last = position;
    if (routine) {
      group.minId = Math.min(group.minId, routine.id); group.maxId = Math.max(group.maxId, routine.id);
      group.minMs = Math.min(group.minMs, routine.ms); group.maxMs = Math.max(group.maxMs, routine.ms);
      // Very small groups stay exact. At most 2 stored per routine group;
      // counts and min/max for all other rows are calculated on actual inputs.
      if (group.rows.length < 2) group.rows.push({ position, text });
    }
  }
  const ordered = [];
  let duplicateRows = 0, templateRows = 0, exactGroups = 0;
  for (const g of groups.values()) {
    if (g.routine && g.count < 3) {
      // Exercise the same display semantics without generalizing small sets.
      for (const row of g.rows) { ordered.push({ first: row.position, line: `L${row.position}: ${row.text}` }); exactGroups++; }
    } else if (g.routine) {
      // The output is explicitly a min/max/count summary, NOT one literal
      // representative multiplied by N. Values between min and max are not
      // asserted to have occurred. Exact row text/order can be recovered.
      const line = `L${g.first}..${g.last} [${g.count} routine rows, not necessarily contiguous] INFO ${g.routine.event} id_min=${g.minId} id_max=${g.maxId} ${g.routine.unit}_ms_min=${g.minMs} ${g.routine.unit}_ms_max=${g.maxMs}; individual rows archived`;
      ordered.push({ first: g.first, line }); templateRows += g.count;
    } else {
      const prefix = g.count === 1 ? `L${g.first}: ` : `L${g.first}..${g.last} [${g.count} exact occurrences; positions may differ]: `;
      ordered.push({ first: g.first, line: prefix + g.text });
      duplicateRows += g.count - 1; exactGroups++;
    }
  }
  ordered.sort((a,b)=>a.first-b.first);
  let length = 0; const output = [];
  for (const {line} of ordered) {
    length += line.length + (output.length ? 1 : 0);
    if (length > maxChars) return null; // never truncate protected evidence
    output.push(line);
  }
  return { output: output.join("\n"), exact_groups: exactGroups,
    exact_duplicate_rows: duplicateRows, routine_template_rows: templateRows,
    source_lines: lines.length, method: allowRoutine ? "exact-and-routine" : "exact-only" };
}

function candidates(text, query, maxChars) {
  if (typeof text !== "string" || !Number.isSafeInteger(maxChars) || maxChars < 1 ||
      Buffer.byteLength(text,"utf8") > MAX_BYTES || CONTROL.test(text)) return [];
  const lines = rows(text);
  if (lines.length > MAX_LINES || lines.some(line => line.length > MAX_LINE)) return [];
  // `# stdout`/`# stderr` strings are not trusted stream delimiters (they can
  // occur in the original output). Reject candidate if a structured-looking
  // row appears anywhere, rather than applying lossy text rules to JSONL.
  if (lines.some(line => STRUCTURED.test(line))) return [];
  const terms = literals(query);
  if (terms.length > 64 || String(query || "").length > 1024) return [];
  const all = [build(lines, terms, false, maxChars), build(lines, terms, true, maxChars)].filter(Boolean);
  return all.filter((candidate, i) => (candidate.exact_duplicate_rows || candidate.routine_template_rows) &&
    !all.slice(0,i).some(previous => previous.output === candidate.output));
}

module.exports = { candidates, MAX_BYTES, MAX_LINES, MAX_LINE };
