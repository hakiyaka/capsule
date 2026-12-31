#!/usr/bin/env node
"use strict";

// Exercise the package the way a local consumer would, without publishing or
// installing global hooks. No credentials or user npm config are required.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const repo = path.resolve(__dirname, "..");
const pkg = require(path.join(repo, "package.json"));
const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(process.platform === "linux" ? "/tmp" : os.tmpdir(), "capsule cli smoke ")));
const prefix = path.join(dir, "consumer"), npm = process.env.npm_execpath;
const env = {
  PATH: process.env.PATH, HOME: dir, USERPROFILE: dir, APPDATA: dir, LOCALAPPDATA: dir,
  TMPDIR: dir, TMP: dir, TEMP: dir, npm_config_cache: path.join(dir, "cache"),
  npm_config_userconfig: path.join(dir, "user.npmrc"), npm_config_globalconfig: path.join(dir, "global.npmrc"),
  npm_config_update_notifier: "false", npm_config_audit: "false", npm_config_fund: "false",
  npm_config_offline: "true", npm_config_ignore_scripts: "true"
};
for (const k of ["SystemRoot", "ComSpec", "PATHEXT"]) if (process.env[k]) env[k] = process.env[k];

function call(exe, args, {cwd = prefix, status = 0} = {}) {
  const p = spawnSync(exe, args, {cwd, env, timeout: 90000, windowsHide: true, maxBuffer: 8 * 1024 * 1024});
  if (p.error) throw p.error;
  assert.strictEqual(p.status, status, "unexpected status: " + p.status + ": " + p.stderr.toString());
  return p;
}

function sha(file) {
  const h=createHash("sha256"), fd=fs.openSync(file,"r"), buf=Buffer.alloc(1024*1024);
  try { let n; while((n=fs.readSync(fd,buf,0,buf.length,null))) h.update(buf.subarray(0,n)); }
  finally { fs.closeSync(fd); }
  return h.digest("hex");
}

try {
  if (!npm || !fs.existsSync(npm)) throw new Error("Run npm run smoke:hookless-cli from the candidate source tree.");
  fs.mkdirSync(prefix);
  for (const k of ["npm_config_userconfig", "npm_config_globalconfig"]) fs.writeFileSync(env[k], "");
  const [packed] = JSON.parse(call(process.execPath, [npm, "pack", "--offline", "--json", "--ignore-scripts",
    "--pack-destination", dir], {cwd: repo}).stdout);
  const packedFiles = new Set(packed.files.map(f => f.path));
  const required = ["bin/capsule-cli.cjs", "cli/lib/capture-store.cjs", "cli/lib/file-view.cjs", "cli/lib/receipt-find.cjs", "cli/lib/setup.cjs", "scripts/capsule-setup-hook.cjs", "docs/hosts/hookless-cli.md", "mcp/portable-server.cjs"];
  required.forEach(f => assert.ok(packedFiles.has(f), "Missing package file: " + f));
  assert.ok(!packedFiles.has("cli/lib/blocking-pipes.cjs"), "Lab runtime must not be distributed");
  const archive = path.join(dir, packed.filename);
  call(process.execPath, [npm, "install", "--offline", "--ignore-scripts", "--no-package-lock", "--no-audit",
    "--no-fund", "--prefix", prefix, archive]);
  const installed = path.join(prefix, "node_modules", ...pkg.name.split("/"));
  const manifest = JSON.parse(fs.readFileSync(path.join(installed, "package.json"), "utf8"));
  assert.strictEqual(manifest.bin["capsule-run"], "bin/capsule-cli.cjs");
  const cli = path.join(installed, manifest.bin["capsule-run"]);
  const binDir = path.join(prefix, "node_modules", ".bin");
  const shim = path.join(binDir, "capsule-run");
  let via, version;
  if (process.platform === "win32") {
    // Only this fixed smoke command uses npm's .cmd shim. Never interpolate
    // arguments into cmd.exe; invoke the installed Node script for other cases.
    assert.ok(fs.existsSync(shim + ".cmd"));
    version = call(env.ComSpec || "cmd.exe", ["/d","/c","capsule-run.cmd run -- node --version"], {cwd: binDir});
    via = (args, opts) => call(process.execPath, [cli, ...args], opts);
  } else {
    assert.strictEqual(fs.realpathSync(shim), fs.realpathSync(cli));
    fs.accessSync(shim, fs.constants.X_OK);
    via = (args, opts) => call(shim, args, opts);
    version = via(["run", "--", process.execPath, "--version"]);
  }
  assert.strictEqual(version.stdout.toString().trim(), process.version);
  const sample = "process.stdout.write(Buffer.from([65,0,255,66]));process.stderr.write('separate');process.exitCode=19";
  const raw = via(["run", "--", process.execPath, "-e", sample], {status: 19});
  assert.deepStrictEqual(raw.stdout, Buffer.from([65,0,255,66]));
  assert.strictEqual(raw.stderr.toString(), "separate");
  let restored = null, foundOld = null, startupSetup = null;
  if (process.platform === "linux") {
    const state = fs.mkdtempSync(path.join(dir, "private-receipts-"));
    const inputs = fs.mkdtempSync(path.join(dir, "private-inputs-"));
    const fixture = path.join(inputs, "report.txt");
    const errors = path.join(inputs, "err.txt");
    const report = Buffer.from("PASS sample\n".repeat(180) + "RESULT: 180 passed\n");
    fs.writeFileSync(fixture, report);
    fs.writeFileSync(errors, "notice");
    const preview = via(["view", "--state", state, "--code", "17", "--match", "RESULT", "--", fixture, errors]);
    assert.strictEqual(preview.stderr.toString(), "notice");
    assert.ok(preview.stdout.length < report.length);
    assert.ok(preview.stdout.includes("RESULT: 180 passed"));
    const marker = preview.stdout.toString().match(/capsule:[a-f0-9]{32}\b/);
    assert.ok(marker, "Expected an actual receipt from the packed executable");
    fs.writeFileSync(fixture, "changed\n");
    fs.writeFileSync(errors, "different");
    const expand = stream => via(["expand", "--state", state, marker[0], "--stream", stream]);
    assert.deepStrictEqual(expand("stdout").stdout, report);
    assert.strictEqual(expand("stderr").stdout.toString(), "notice");
    assert.deepStrictEqual(JSON.parse(expand("status").stdout.toString()), {code:17, signal:null});
    restored = true;
    const found = JSON.parse(via(["find", "--state", state, marker[0], "--literal", "RESULT", "--stream", "stdout"]).stdout);
    assert.strictEqual(found.receipt, marker[0]);
    assert.deepStrictEqual(found.declared_status, {code:17, signal:null});
    assert.strictEqual(found.matching_lines, 1);
    assert.strictEqual(found.omitted_lines, 0);
    assert.deepStrictEqual(found.hits, [{stream:"stdout", line:181, offset:report.indexOf("RESULT"),
      bytes:Buffer.byteLength("RESULT: 180 passed"), match_offset:report.indexOf("RESULT"),
      excerpt_offset:report.indexOf("RESULT"), excerpt_bytes:Buffer.byteLength("RESULT: 180 passed"),
      text:"RESULT: 180 passed"}]);
    const absent = JSON.parse(via(["find", "--state", state, marker[0], "--literal", "changed"]).stdout);
    assert.strictEqual(absent.matching_lines, 0);
    const denied = via(["find", "--state", state, "0".repeat(32), "--literal", "RESULT"], {status:1});
    assert.strictEqual(denied.stdout.length, 0);
    foundOld = true;

    const cfg = fs.mkdtempSync(path.join(dir, "isolated-config-"));
    const hooksPath = path.join(cfg, "hooks.json");
    const userHooks = {hooks:{SessionStart:[{hooks:[{type:"command",command:"user-startup",timeout:4}]}]}};
    const original = JSON.stringify(userHooks) + "\n";
    const otherPath = path.join(cfg, "settings-sentinel.txt");
    fs.writeFileSync(hooksPath, original, {mode:0o600});
    fs.writeFileSync(otherPath, "untouched");
    // The installed package is already private. Shared runner Node caches may
    // be writable by other users; registration correctly refuses those.
    // For this fixture copy the actual executable with matching bytes/version
    // into our private directory, then exercise the real installed setup entry.
    const safeNode=path.join(dir,"node");
    fs.copyFileSync(process.execPath,safeNode,fs.constants.COPYFILE_EXCL);fs.chmodSync(safeNode,0o700);
    assert.strictEqual(sha(safeNode),sha(process.execPath));
    assert.strictEqual(call(safeNode,["--version"]).stdout.toString().trim(),process.version);
    const setup = (...args) => JSON.parse(call(safeNode,[cli,"setup","--hooks","codex","--config-dir",cfg,"--standalone",...args]).stdout.toString());
    let rs=setup("--dry-run");
    assert.strictEqual(rs.operation,"install");
    assert.strictEqual(rs.dry_run,true);
    assert.strictEqual(fs.readFileSync(hooksPath,"utf8"),original);
    rs=setup();
    assert.strictEqual(rs.changed,true);
    const installedHooks=JSON.parse(fs.readFileSync(hooksPath,"utf8"));
    assert.deepEqual(installedHooks.hooks.SessionStart[0],userHooks.hooks.SessionStart[0]);
    assert.strictEqual(installedHooks.hooks.SessionStart.length,2);
    assert.strictEqual(setup().changed,false);
    const beforeRemove=fs.readFileSync(hooksPath,"utf8");
    assert.strictEqual(setup("--remove","--dry-run").dry_run,true);
    assert.strictEqual(fs.readFileSync(hooksPath,"utf8"),beforeRemove);
    assert.strictEqual(setup("--remove").changed,true);
    assert.deepEqual(JSON.parse(fs.readFileSync(hooksPath,"utf8")),userHooks);
    assert.strictEqual(fs.readFileSync(otherPath,"utf8"),"untouched");
    const hookScript=path.join(installed,"scripts","capsule-setup-hook.cjs");
    const reminder=JSON.parse(call(safeNode,[hookScript]).stdout.toString());
    assert.strictEqual(reminder.hookSpecificOutput.hookEventName,"SessionStart");
    assert.ok(reminder.hookSpecificOutput.additionalContext.length>0);
    assert.deepEqual(Object.keys(reminder),["hookSpecificOutput"]);
    startupSetup=true;

  }
  console.log(JSON.stringify({platform:process.platform, node:process.version, package:packed.id, files:packedFiles.size,
    offline_tar_install:true, installed_shortcut:true, raw_bytes_stderr_status:true,
    view_exact_recovery_after_input_change:restored, find_old_receipt_after_input_change:foundOld, standalone_startup_setup_in_temp_directory:startupSetup, lab_runtime_excluded:true, published:false}, null, 2));
} finally {
  fs.rmSync(dir, {recursive:true, force:true, maxRetries:3, retryDelay:50});
}
