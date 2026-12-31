"use strict";

// A display window in archived text, not a new index or a new source of truth.
// Lines are 1-based within the indexed capsule (not necessarily the whole file).
const HEADING = /^\s{0,3}#{1,6}(?:\s|$)/u;
const high = (n) => n >= 0xd800 && n <= 0xdbff;
const low = (n) => n >= 0xdc00 && n <= 0xdfff;

// JS lowercasing can change UTF-16 length (e.g. U+0130). Convert a folded
// match position back to a source boundary before slicing long source lines.
function sourceOffset(line, folded, at) {
  if (!at || line.length === folded.length) return at;
  let original = 0, normalized = 0;
  for (const point of line) {
    const next = normalized + point.toLowerCase().length;
    if (next > at) break;
    original += point.length;
    normalized = next;
  }
  return original;
}

function windowIn(line, at, maximum) {
  if (line.length <= maximum) return { text: line, start: 0, clipped: false };
  // Include some left context but favor the text following the matching term.
  let start = Math.max(0, Math.min(line.length - maximum, at - Math.floor(maximum / 4)));
  if (low(line.charCodeAt(start)) && high(line.charCodeAt(start - 1))) start++;
  let end = Math.min(line.length, start + maximum);
  if (high(line.charCodeAt(end - 1)) && low(line.charCodeAt(end))) end--;
  return { text: line.slice(start, end), start, clipped: true };
}

function searchPassage(text, query, terms, maximum) {
  const lines = text.split(/\r\n|\r|\n/u);
  const phrase = query.trim().toLowerCase();
  let best = 0, score = -1, anchor = 0, matchLines = 0;
  function match(line) {
    const folded = line.toLowerCase();
    const exact = phrase ? folded.indexOf(phrase) : -1;
    let hits = 0, first = -1;
    for (const term of terms) {
      const at = folded.indexOf(term);
      if (at >= 0) { hits++; if (first < 0 || at < first) first = at; }
    }
    return { folded, score: hits + (exact >= 0 ? terms.length + 1 : 0), at: exact >= 0 ? exact : first };
  }
  for (let i = 0; i < lines.length; i++) {
    const m = match(lines[i]);
    if (m.score) matchLines++;
    if (m.score > score) {
      best = i; score = m.score;
      anchor = m.at <= 0 ? 0 : sourceOffset(lines[i], m.folded, m.at);
    }
  }
  const focus = windowIn(lines[best], anchor, maximum);
  let passage = focus.text, end = best, clipped = focus.clipped;
  let shownMatches = score > 0 ? 1 : 0;
  // A heading or short label usually names, but does not answer, the question.
  // Include its first body line across up to one blank separator, never the
  // next section's heading. All text in the returned range is contiguous.
  if (!clipped && (HEADING.test(lines[best]) || /[:：]\s*$/u.test(lines[best]) ||
      (phrase && lines[best].trim().toLowerCase() === phrase))) {
    let next = best + 1;
    if (next < lines.length && lines[next] === "") next++;
    if (next < lines.length && lines[next].trim() && !HEADING.test(lines[next])) {
      const padding = "\n".repeat(next - best);
      const left = maximum - passage.length - padding.length;
      if (left >= 16) {
        const body = windowIn(lines[next], 0, left);
        passage += padding + body.text; end = next; clipped = body.clipped;
        if (match(lines[next]).score && match(body.text).score) shownMatches++;
      } else clipped = true;
    }
  }
  return {
    line: best + 1,
    ...(end !== best ? { end_line: end + 1 } : {}),
    ...(focus.start ? { column: focus.start + 1 } : {}),
    passage,
    ...(clipped ? { clipped: true } : {}),
    ...(matchLines > shownMatches ? { other_match_lines: matchLines - shownMatches } : {}),
    ...(score <= 0 ? { literal: false } : {}),
  };
}

module.exports = { searchPassage };
