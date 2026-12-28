"use strict";

const { isDeepStrictEqual } = require("node:util");

// These are the two complete, supported single-tool catalogues. Do not
// automatically trust a changed bundled schema or hide newly advertised tools.
const schema = {
  type: "object",
  required: ["action"],
  additionalProperties: false,
  properties: {
    action: { type: "string", minLength: 1, maxLength: 32 },
    payload: { type: "object", additionalProperties: true },
  },
};
const tool = {
  name: "capsule",
  description: "Exact context. Common: advisor,skills,project,run,batch,file,search,fetch,expand,discover.",
  inputSchema: schema,
};
const compactTool = {
  ...tool,
  inputSchema: {
    ...schema,
    properties: { ...schema.properties, payload: { type: "object" } },
  },
};

function record(value) {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function fields(value, keys) {
  if (!record(value) || Reflect.ownKeys(value).length !== keys.length) return false;
  return keys.every((key) => {
    const field = Object.getOwnPropertyDescriptor(value, key);
    return field && field.enumerable && Object.hasOwn(field, "value");
  });
}

function catalogKind(result) {
  // In particular, never collapse a partial list (nextCursor) or discard
  // metadata that this client does not understand.
  if (!fields(result, ["tools"]) || !Array.isArray(result.tools) || result.tools.length !== 1) return null;
  const [listed] = result.tools;
  if (isDeepStrictEqual(listed, tool)) return "standard";
  if (isDeepStrictEqual(listed, compactTool)) return "compact";
  return null;
}

function descriptor(mode) {
  const inputSchema = Object.freeze({
    type: "object",
    properties: Object.freeze({}),
    additionalProperties: false,
  });
  const hint = mode === "guided"
    ? { description: "Restore the original authorized tools if more work is needed." }
    : {};
  return Object.freeze([Object.freeze({ name: "restore_tools", ...hint, inputSchema })]);
}

function isRestoreCall(request) {
  return fields(request, ["name", "arguments"])
    && request.name === "restore_tools" && fields(request.arguments, []);
}

/**
 * Optional client-side view for an explicit final-answer step. It does not
 * change the MCP server, the first planning turn, messages, or result blocks.
 * `catalog` is the original complete MCP ListToolsResult, not a chosen subset.
 * `listTools` must recheck permission and query that same live connection.
 * The caller owns the session, interprets typed calls, and checks all data
 * permissions separately. Text containing "restore_tools" is only text.
 */
function createFinalView(options = {}) {
  const { catalog, allowFinal, allowRestore, mode = "guided", listTools } = options;
  if (!record(catalog) || !Array.isArray(catalog.tools)) {
    throw new TypeError("Provide the full MCP tools/list result.");
  }
  const originalKind = catalogKind(catalog);
  const shortened = allowFinal === true && allowRestore === true
    && typeof listTools === "function" && originalKind !== null
    && (mode === "guided" || mode === "ready");
  let state = shortened ? "short" : "full";

  async function restore(request) {
    if (state !== "short") throw new Error("Tool restoration is not available.");
    if (!isRestoreCall(request)) throw new TypeError("Expected a typed restore_tools call with empty arguments.");
    // Consume the request before crossing an async boundary. Failed, closed
    // and concurrent attempts never trigger an implicit retry or data call.
    state = "pending";
    try {
      const current = await listTools();
      if (state !== "pending") throw new Error("The final view was closed.");
      if (catalogKind(current) !== originalKind) throw new Error("The authorized tool catalogue changed.");
      state = "restored";
      return current.tools;
    } catch (error) {
      state = "closed";
      throw error;
    }
  }

  return Object.freeze({
    shortened,
    tools: shortened ? descriptor(mode) : catalog.tools,
    restore,
    close() { state = "closed"; },
  });
}

module.exports = { createFinalView };
