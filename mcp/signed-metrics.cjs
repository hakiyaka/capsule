"use strict";

// Opt-in reporting projection over existing local event records. No tokenizer,
// provider calls, writes, or access changes. Event-size estimates are NOT billed
// tokens. Each event is rounded independently so all grouping totals add up.
const path = require("node:path");
const VERSION = "signed-v2";
const MAX_CHARS = 256 * 1024 * 1024;
const MAX_RECORDS = 50_000;
const MAX_GROUPS = 128;
const OVERFLOW = "(other labels)";
const validChars = (n) => Number.isSafeInteger(n) && n >= 0 && n <= MAX_CHARS;
const validDate = (s) => typeof s === "string" && Number.isFinite(Date.parse(s));
const approximate = (n) => Math.ceil(n / 4);
const group = () => ({calls:0, raw_chars:0, emitted_chars:0, raw_approx_tokens:0, emitted_approx_tokens:0, net_chars:0, net_approx_tokens:0, gross_reduced_chars:0, gross_added_chars:0, gross_reduced_approx_tokens:0, gross_added_approx_tokens:0});
function add(g, raw, emitted) {
  g.calls++;
  g.raw_chars += raw;
  g.emitted_chars += emitted;
  const r = approximate(raw), e = approximate(emitted), delta = raw - emitted, tokenDelta = r - e;
  g.raw_approx_tokens += r; g.emitted_approx_tokens += e;
  g.net_chars += delta; g.net_approx_tokens += tokenDelta;
  if (delta > 0) g.gross_reduced_chars += delta;
  else g.gross_added_chars -= delta;
  if (tokenDelta > 0) g.gross_reduced_approx_tokens += tokenDelta;
  else g.gross_added_approx_tokens -= tokenDelta;
}
function finish(g) {
  return {...g, net_ratio:g.raw_chars ? Number((g.net_chars/g.raw_chars).toFixed(6)) : null};
}
function label(value, fallback="(unknown)") {
  return typeof value === "string" && value.length ? value.slice(0, 256) : fallback;
}
function projectMatches(cwd, project) {
  if (!project) return true;
  if (typeof cwd !== "string" || !path.isAbsolute(cwd)) return false;
  // Lexical component boundary only (no filesystem lookups, no authorization).
  const rel = path.relative(path.resolve(project), path.resolve(cwd));
  return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`));
}
function summarize(events, options={}) {
  const total = group(), maps = new Map();
  const excluded={malformed:0,outside_selection:0,unverified:0};
  const collapsed = {};
  const input=Array.isArray(events) ? events.slice(-MAX_RECORDS) : [];
  const fields=options.exposure ? ["captured_chars","emitted_chars"] : ["raw_chars","emitted_chars"];
  for (const event of input) {
    if (!event || typeof event !== "object" || !validDate(event.at) || !validChars(event[fields[0]]) || !validChars(event[fields[1]])) { excluded.malformed++; continue; }
    if ((options.cutoff != null && Date.parse(event.at)<options.cutoff) || !projectMatches(event.cwd,options.project)) { excluded.outside_selection++; continue; }
    if (!options.exposure && !options.includeUnverified && !(event.effective===true || (event.effective==null && !String(event.source||"mcp").startsWith("hook")))) { excluded.unverified++; continue; }
    add(total,event[fields[0]],event[fields[1]]);
    const day=new Date(event.at).toISOString().slice(0,10);
    const tags=options.exposure ? [["operation",label(event.operation)],["day",day]] : [["command",label(typeof event.command === "string" ? event.command.trim().split(/\s+/)[0] : null)],["profile",label(event.profile)],["day",day]];
    for (const [name,key] of tags) {
      if (!maps.has(name)) maps.set(name,new Map());
      const m=maps.get(name);
      // A user-supplied reserved label is escaped rather than merged with the
      // explicit overflow group. Keep at most MAX_GROUPS named report groups.
      let safeKey=key === OVERFLOW || key.startsWith("\\") ? `\\${key}` : key;
      if (!m.has(safeKey) && m.size - Number(m.has(OVERFLOW)) >= MAX_GROUPS) {
        safeKey=OVERFLOW; collapsed[name]=(collapsed[name]||0)+1;
      }
      if (!m.has(safeKey)) m.set(safeKey,group());
      add(m.get(safeKey),event[fields[0]],event[fields[1]]);
    }
  }
  return {
    measurement:VERSION,
    basis:"local-character-exposure-estimate",
    scope:options.exposure ? "recent exposure events, including pure response overhead and failures" : "selected command output projections, not complete task costs",
    tokenizer:"none; ceil(each event characters/4)",
    provider_billing:false,
    input_events:input.length,
    invalid_record_container:!Array.isArray(events),
    grouping:{max_named_groups:MAX_GROUPS,overflow_label:OVERFLOW,collapsed_event_counts:collapsed},
    truncated_input_events:Array.isArray(events) ? Math.max(0,events.length-input.length) : 0,
    excluded,
    total:finish(total),
    groups:Object.fromEntries([...maps].map(([name,m])=>[name,Object.fromEntries([...m].map(([key,g])=>[key,finish(g)]))])),
    caveat:"Net can be negative. Gross reduction minus additions equals net. Character/token estimates are per recorded event only; actual model request, schema, retry, late expansion and required answer cost must be measured by an external task harness. Project is a lexical report filter, not an access grant. Do not sum command and exposure ledgers.",
  };
}
// Default-format compatibility helpers: existing "avoided" fields remain a
// nonnegative net-savings view, not a sum of positive-only individual turns.
// Signed net is exposed separately so growth is not silently discarded.
function legacyNet(raw, emitted) {
  return {chars:raw-emitted,approx_tokens:approximate(raw)-approximate(emitted),ratio:raw ? Number(((raw-emitted)/raw).toFixed(4)) : null};
}
function legacyGroup(g, rawKey="raw_chars") {
  const raw=g[rawKey], emitted=g.emitted_chars, net=legacyNet(raw,emitted);
  return {...g, net_chars:net.chars, avoided_chars:Math.max(0,net.chars)};
}
module.exports={VERSION,summarize,validChars,validDate,projectMatches,legacyNet,legacyGroup};
