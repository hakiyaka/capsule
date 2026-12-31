#!/usr/bin/env node
"use strict";

// Pack, install and start *this source tree* without writing to the user's
// npm configuration or using a registry. A successful smoke does not publish.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const pkg = require("../package.json");
const repo = path.resolve(__dirname, "..");
const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "capsule pack smoke ")));
const prefix = path.join(dir, "consumer");
const npmCli = process.env.npm_execpath;
const env = {
  PATH: process.env.PATH, HOME: dir, USERPROFILE: dir, APPDATA: dir, LOCALAPPDATA:dir,
  TEMP: dir, TMP: dir, TMPDIR: dir, npm_config_cache:path.join(dir,"cache"),
  npm_config_userconfig:path.join(dir,"empty-user.npmrc"), npm_config_globalconfig:path.join(dir,"empty-global.npmrc"),
  npm_config_update_notifier:"false", npm_config_audit:"false", npm_config_fund:"false",
  npm_config_offline:"true", npm_config_ignore_scripts:"true",
};
if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
if (process.env.ComSpec) env.ComSpec = process.env.ComSpec;

function run(file, argv, cwd, input) {
  const r = spawnSync(file, argv, { cwd, env, input, encoding:"utf8", timeout:120000,
    windowsHide:true, maxBuffer:8*1024*1024 });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error("Package smoke subprocess failed: " + (r.stderr || r.stdout || r.status));
  return r.stdout;
}
try {
  if (!npmCli || !fs.existsSync(npmCli)) throw new Error("Use npm run smoke:portable-package from the repository.");
  fs.mkdirSync(prefix);
  for (const key of ["npm_config_userconfig","npm_config_globalconfig"]) fs.writeFileSync(env[key],"");
  const [packed] = JSON.parse(run(process.execPath, [npmCli, "pack", "--json", "--pack-destination", dir, "--ignore-scripts"], repo));
  const tar = path.join(dir, packed.filename);
  const paths = new Set(packed.files.map(f => f.path));
  const required = ["mcp/portable-server.cjs","mcp/portable-source-server.cjs","mcp/source-snapshots.cjs",
    "scripts/print-claude-desktop-config.cjs","docs/hosts/index.md","docs/hosts/named-sources.md",
    "docs/hosts/claude-code.md","docs/hosts/claude-desktop.md","docs/hosts/gemini-cli.md",
    "mcp/search-passage.cjs","mcp/adaptive-output.cjs","mcp/project-index.cjs","mcp/portable-project-server.cjs",
    "mcp/checkpoint-store.cjs","mcp/portable-checkpoint-server.cjs","client/agent-route.cjs",
    "docs/hosts/search-passages.md","docs/hosts/adaptive-output.md","docs/hosts/project-search.md",
    "docs/hosts/recipient-routing.md","docs/hosts/checkpoints.md",
    "mcp/exact-page.cjs","mcp/observation-receipts.cjs","mcp/log-evidence.cjs","mcp/signed-metrics.cjs",
    "client/exact-delta.cjs","bin/capsule-observe.cjs","cli/lib/receipt-find.cjs",
    "docs/hosts/exact-recovery.md","docs/hosts/observations.md","docs/hosts/signed-metrics.md","docs/hosts/exact-delta-client.md"];
  for (const name of required) assert.ok(paths.has(name), "Missing from packed distribution: " + name);
  for (const h of ["claude-code","claude-desktop","gemini-cli"]) {
    assert.ok([...paths].some(x => x.startsWith("examples/" + h + "/")), "Missing examples for " + h);
  }
  run(process.execPath, [npmCli, "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund",
    "--no-package-lock","--prefix",prefix,tar], prefix);
  const installed = path.join(prefix, "node_modules", ...pkg.name.split("/"));
  const settings = JSON.parse(run(process.execPath, [path.join(installed,"scripts","print-claude-desktop-config.cjs")], prefix));
  const server = settings.mcpServers.capsule;
  assert.equal(fs.realpathSync.native(server.args[0]), fs.realpathSync.native(path.join(installed,"mcp","portable-server.cjs")));
  const request = [
    {jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"smoke",version:"1"}}},
    {jsonrpc:"2.0",method:"notifications/initialized"},
    {jsonrpc:"2.0",id:2,method:"tools/list",params:{}},
    {jsonrpc:"2.0",id:3,method:"tools/call",params:{name:"capsule",arguments:{action:"doctor",payload:{}}}},
  ].map(x=>JSON.stringify(x)+"\n").join("");
  const replies = run(server.command,server.args,prefix,request).trim().split("\n").map(x=>JSON.parse(x));
  assert.deepEqual(replies.map(m=>m.id), [1,2,3]);
  assert.equal(replies[0].result.serverInfo.version, pkg.version);
  assert.deepEqual(replies[1].result.tools.map(t=>t.name), ["capsule"]);
  assert.equal(JSON.parse(replies[2].result.content[0].text).profile,"portable");
  // Verify the new optional artifacts actually run from the installed tarball.
  // Use only an explicitly private temporary capture/state; the packaged
  // portable entry is still the four-action text-only connection above.
  const text="\uFEFFreviewed UTF-8 text 🌘\r\n".repeat(100);
  const textBytes=Buffer.from(text,"utf8");
  env.CAPSULE_STATE=path.join(dir,"full-private-state");
  const corePath=path.join(installed,"mcp","core.cjs");
  const seed=JSON.parse(run(process.execPath,["-e",`const c=require(${JSON.stringify(corePath)});const r=c.saveCapsule({kind:"file",source:"smoke-fixture",text:${JSON.stringify(text)},maxChars:1500});console.log(JSON.stringify(r.response));`],prefix));
  const fullRequests=[
    {jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-03-26",capabilities:{}}},
    ...["exact","exact-auto","exact-utf8"].map((mode,i)=>({jsonrpc:"2.0",id:i+2,method:"tools/call",params:{name:"capsule",arguments:{action:"expand",payload:{capsule_id:seed.capsule_id,mode,offset_bytes:0,max_bytes:8192}}}})),
  ].map(x=>JSON.stringify(x)+"\n").join("");
  const fullReplies=run(process.execPath,[path.join(installed,"mcp","server.cjs")],prefix,fullRequests).trim().split("\n").map(x=>JSON.parse(x));
  for(let i=2;i<=4;i++){
    const response=fullReplies.find(x=>x.id===i).result;
    assert.equal(response.isError,false);const page=JSON.parse(response.content[0].text);
    assert.deepEqual(page.encoding==="base64" ? Buffer.from(page.data_base64,"base64") : Buffer.from(page.text,"utf8"),textBytes);
    assert.equal(page.sha256,require("node:crypto").createHash("sha256").update(textBytes).digest("hex"));
  }
  const deltaPath=path.join(installed,"client","exact-delta.cjs");
  const deltaCheck=`const a=require(${JSON.stringify(deltaPath)});const scope=Object.freeze({session:"pack-smoke"});const enabled=true,sources=["report"],allow=()=>true;const receiver=a.createExactDeltaReceiver({enabled,scope,sources,allow});const sender=a.createExactDeltaSender({enabled,scope,sources,receiver,allow});try{const text=${JSON.stringify(text)};const first=sender.prepare("report",text);const base=sender.acknowledge(receiver.receive(first.wire));if(receiver.recover(base)!==text)throw Error("exact delta base mismatch");const changed=text+${JSON.stringify("last\n")};const next=sender.prepare("report",changed,base);if(receiver.recover(sender.acknowledge(receiver.receive(next.wire)))!==changed)throw Error("exact delta changed mismatch");}finally{sender.close();}console.log("verified");`;
  assert.equal(run(process.execPath,["-e",deltaCheck],prefix).trim(),"verified");
  let ownerReceipt=null;
  if(process.platform==="linux"){
    const ownDir=fs.mkdtempSync(path.join(dir,"owner-observation-"));
    const observePath=path.join(installed,"bin","capsule-observe.cjs");
    const args=["--state",ownDir,"--scope","smoke-task"];
    assert.equal(JSON.parse(run(process.execPath,[observePath,"init",...args],prefix)).initialized,true);
    const save=code=>JSON.parse(run(process.execPath,[observePath,"save",...args,"--kind","command","--source","owner-log","--cwd","project","--run","observed","--query","fixture","--status",String(code)],prefix,text));
    const x=save(0), y=save(23);assert.notEqual(x.id,y.id);assert.equal(x.sha256,y.sha256);
    for(const [r,code] of [[x,0],[y,23]]){
      const meta=JSON.parse(run(process.execPath,[observePath,"inspect",...args,"--id",r.id],prefix));
      assert.equal(meta.exit_code,code);assert.equal(meta.status_origin,"caller-declared");
      assert.equal(run(process.execPath,[observePath,"expand",...args,"--id",r.id],prefix),text);
    }ownerReceipt=true;
  }
  console.log(JSON.stringify({package:packed.id, files:paths.size, required_artifacts:required.length,
    hosts_with_examples:3, offline_tar_install:true, stdio_doctor:"portable", full_exact_modes:true,
    custom_delta_exact:true, owner_observation_exact:ownerReceipt,published:false},null,2));
} finally {
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
}
