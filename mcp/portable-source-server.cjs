#!/usr/bin/env node
"use strict";

const { createSourceSnapshots, LIMITS } = require("./source-snapshots.cjs");
const { createPortableBackend, serve } = require("./portable-server.cjs");
const { version } = require("../package.json");

const response = (value, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(value) }], isError });

function sourceBackend(argv) {
  const sources = createSourceSnapshots(argv);
  const base = createPortableBackend();
  const tool = JSON.parse(JSON.stringify(base.tool));
  tool.description = "Portable Capsule: inspect preselected local text snapshots by label, or work with inline text.";
  const fields = tool.inputSchema.properties;
  fields.action.enum.push("source");
  Object.assign(fields.payload.properties, {
    operation: { type: "string", enum: ["list", "find", "read"] },
    label: { type: "string", description: "Owner-selected name returned by source.list." },
    query: { type: "string", description: "Literal, case-sensitive Unicode text for find; not a path or expression." },
    offset: { type: "integer", minimum: 0, description: "Zero-based Unicode code-point offset." },
    limit: { type: "integer", minimum: 1, maximum: LIMITS.page },
  });
  return {
    tool,
    instructions: "Use source.list for owner-selected snapshots, source.find for literal search or source.read for exact bounded pages. No tool opens paths. Inline pack and expand remain available.",
    invoke(args) {
      if (!args || typeof args !== "object" || Array.isArray(args) ||
          Object.keys(args).some(k => k !== "action" && k !== "payload")) return response({ error: "Invalid source arguments" }, true);
      if (args.action === "source") {
        try { return response(sources.run(args.payload)); }
        catch (e) { return response({ error: e.message }, true); }
      }
      const original = base.invoke(args);
      if (original.isError || (args.action !== "doctor" && args.action !== "discover")) return original;
      return response(args.action === "doctor" ? { profile: "portable-sources", version, source_count: sources.size, persistence: false }
        : { ...JSON.parse(original.content[0].text), profile: "portable-sources", actions: fields.action.enum,
          source_operations: ["list", "find", "read"], max_source_files: LIMITS.files, max_source_file_bytes: LIMITS.fileBytes,
          max_source_total_bytes: LIMITS.totalBytes, max_page_code_points: LIMITS.page });
    },
  };
}

if (require.main === module) {
  try {
    const backend = sourceBackend(process.argv.slice(2));
    serve(process.stdin, process.stdout, backend).catch(() => { process.exitCode = 1; });
  } catch (e) {
    process.stderr.write("Capsule source startup: " + e.message + "\n");
    process.exitCode = 1;
  }
}
module.exports = { sourceBackend };
