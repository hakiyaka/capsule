"use strict";

// Optional, local fixture only: pass the installed Google CLI's bundle/gemini.js.
// No installation, shell, model prompt, or real Gemini user settings.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");

function main() {
  if (process.argv.length !== 3 || !path.isAbsolute(process.argv[2])) {
    throw new Error("Pass the absolute path to a reviewed, installed Gemini CLI bundle/gemini.js");
  }
  const cli = fs.realpathSync(process.argv[2]);
  const bin = JSON.parse(fs.readFileSync(path.join(path.dirname(cli),"..","package.json"),"utf8"));
  if (bin.name !== "@google/gemini-cli" || bin.version !== "0.74.1" ||
      bin.bin?.gemini !== "bundle/gemini.js" || path.basename(cli) !== "gemini.js") {
    throw new Error("This reproducibility check is pinned to @google/gemini-cli@0.74.1");
  }
  const base = fs.mkdtempSync(path.join(os.tmpdir(),"capsule-gemini-check-"));
  const home = path.join(base,"fixture home"), project = path.join(base,"fixture project");
  const user = path.join(home,".gemini"), local = path.join(project,".gemini");
  const env = {HOME:home, USERPROFILE:home, APPDATA:path.join(home,"AppData","Roaming"),
    LOCALAPPDATA:path.join(home,"AppData","Local"), XDG_CONFIG_HOME:path.join(home,".config"),
    XDG_CACHE_HOME:path.join(home,".cache"), CI:"1", NO_COLOR:"1", TERM:"dumb",
    GEMINI_CLI_SYSTEM_SETTINGS_PATH:path.join(base,"unused-system.json"),
    GEMINI_CLI_SYSTEM_DEFAULTS_PATH:path.join(base,"unused-defaults.json")};
  for (const k of ["PATH","SystemRoot","SYSTEMROOT","TMP","TEMP","TMPDIR"]) {
    if (process.env[k]) env[k] = process.env[k];
  }
  const json = (file, val) => fs.writeFileSync(file, JSON.stringify(val), "utf8");
  function run(...args) {
    const p = spawnSync(process.execPath,[cli,...args],{cwd:project,env,encoding:"utf8",
      timeout:45000,windowsHide:true,shell:false,maxBuffer:512*1024});
    if (p.error) throw p.error;
    if (p.status !== 0) throw new Error("Gemini CLI command failed (exit " + p.status + ")");
    return (p.stdout||"")+"\n"+(p.stderr||"");
  }
  try {
    fs.mkdirSync(user,{recursive:true}); fs.mkdirSync(local,{recursive:true});
    json(path.join(user,"settings.json"),{security:{folderTrust:{enabled:true}},telemetry:{enabled:false}});
    const trustFile=path.join(user,"trustedFolders.json");
    const settings=JSON.parse(fs.readFileSync(path.join(__dirname,"settings.json"),"utf8"));
    const spec=settings.mcpServers.capsule;
    spec.command=process.execPath; spec.args=[fs.realpathSync(path.join(__dirname,"..","..","mcp","portable-server.cjs"))];
    const settingsFile=path.join(local,"settings.json");
    json(settingsFile,settings);
    json(trustFile,{[fs.realpathSync(project)]:"TRUST_FOLDER"});
    assert.match(run("--version"),/\b0\.74\.1\b/);
    assert.match(run("mcp","list"),/capsule:.* - Connected\b/);
    json(trustFile,{[fs.realpathSync(project)]:"DO_NOT_TRUST"});
    assert.doesNotMatch(run("mcp","list"),/capsule:.* - Connected\b/);
    json(trustFile,{[fs.realpathSync(project)]:"TRUST_FOLDER"});
    spec.args=[path.join(project,"nonexistent.cjs")];json(settingsFile,settings);
    assert.match(run("mcp","list"),/capsule:.* - Disconnected\b/);
    process.stdout.write("Gemini CLI 0.74.1: connected via stdio; untrusted folder not connected; missing entry disconnected. No prompt submitted.\n");
  } finally {
    fs.rmSync(base,{recursive:true,force:true});
  }
}
try { main(); } catch (err) { process.stderr.write(err.message+"\n"); process.exitCode=1; }
