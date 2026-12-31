"use strict";

// Internal encoding-only helper: callers supply a page from an already
// verified archive plus the ordinary Base64 response. It cannot open files,
// resolve receipts, or authorize a scope.
const { TextDecoder } = require("node:util");

function renderExactPage({ base64Response, page, mode }) {
  if (mode !== "exact-utf8" && mode !== "exact-auto") return base64Response;
  // A page may split a code point, even when the full archive is UTF-8.
  // Never change byte intervals or introduce replacement characters.
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(page);
  } catch {
    return base64Response;
  }
  if (!Buffer.from(text, "utf8").equals(page)) return base64Response;
  const { data_base64: discarded, ...fields } = base64Response;
  const candidate = { ...fields, encoding: "utf8", text };
  // Deliberately conservative JSON wire-size heuristic, not a tokenizer.
  // Escaped controls, quotes and backslashes are counted before choosing.
  if (mode === "exact-utf8" ||
      Buffer.byteLength(JSON.stringify(candidate), "utf8") * 10 <=
        Buffer.byteLength(JSON.stringify(base64Response), "utf8") * 9) return candidate;
  return base64Response;
}

module.exports = { renderExactPage };
