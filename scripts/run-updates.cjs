"use strict";

// The scheduler points at this stable entry even when the original checkout
// moves. Load the updater from the last successfully activated local snapshot.
const fs = require("node:fs");
const path = require("node:path");
const state = JSON.parse(fs.readFileSync(path.join(__dirname, "state.json"), "utf8"));
if (state.enabled && /^[0-9a-f]{64}$/.test(state.engine)) {
  const updater = path.join(__dirname, "releases", state.engine, "scripts", "auto-update.cjs");
  require(updater).main("tick").catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
