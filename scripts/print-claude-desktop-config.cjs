#!/usr/bin/env node
"use strict";

// Print a fragment. Never inspect or update the user's Claude Desktop settings.
const path = require("node:path");

function desktopConfig(node = process.execPath, server = require.resolve("../mcp/portable-server.cjs"), platform = process.platform) {
  const paths = platform === "win32" ? path.win32 : path.posix;
  for (const v of [node, server]) {
    // A single leading backslash is drive-relative on Windows.
    if (typeof v !== "string" || !paths.isAbsolute(v) || v.includes("\0") ||
        (platform === "win32" && !/^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/.test(v))) {
      throw new TypeError("Node and the portable server must use fully qualified paths.");
    }
  }
  return { mcpServers: { capsule: { command: node, args: [server] } } };
}

if (require.main === module) {
  if (process.argv.length !== 2) {
    process.stderr.write("Usage: node scripts/print-claude-desktop-config.cjs\nPrints JSON only; it never reads or writes Claude Desktop settings.\n");
    process.exitCode = 2;
  } else {
    try {
      process.stdout.write(JSON.stringify(desktopConfig(), null, 2) + "\n");
    } catch {
      process.stderr.write("The portable server was not found in this Capsule installation. Use a complete, trusted copy.\n");
      process.exitCode = 1;
    }
  }
}
module.exports = { desktopConfig };
