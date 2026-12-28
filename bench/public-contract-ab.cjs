"use strict";

// Public, local-only benchmark for opt-in file-pair and final-view client APIs.
// No model, account, user history, network, timing claim, or provider billing.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ROOT = path.resolve(__dirname, "..");
const { createFinalView } = require("../client/final-view.cjs");
const CAP = "capsule.filePairV1";
const pairSupported = Number.isInteger(fs.constants.O_NOFOLLOW) && fs.constants.O_NOFOLLOW > 0 && Number.isInteger(fs.constants.O_NONBLOCK) && fs.constants.O_NONBLOCK > 0;
const size = value => Buffer.byteLength(value, "utf8");
const json = value => JSON.stringify(value);
const sha = value => createHash("sha256").update(value, "utf8").digest("hex");
const files = {
  "short.txt": "color=blue\n",
  "unicode.txt": "Çınar\r\n静岡\r\nlast Ω",
  "empty.txt": "",
  "repeated.txt": Array.from({ length: 96 }, (_, i) => `record ${i}: ordinary deterministic fixture content\n`).join(""),
};
const finalFiles = { "preview.txt": "sample status: ready\n", "detail.txt": "detail: green\r\ncomplete" };
const initParams = capabilities => ({ protocolVersion: "2025-03-26", capabilities, clientInfo: { name: "capsule-public-benchmark", version: "1" } });
const fileCall = name => ({ name: "capsule", arguments: { action: "file", payload: { path: name, mode: "full" } } });
const pairCall = name => ({ name: "capsule", arguments: { action: "file", payload: { path: name, read_count: 2 } } });
function scopedEnvironment(dir, pair) {
  const env = {};
  for (const k of ["PATH", "Path", "SYSTEMROOT", "SystemRoot", "WINDIR", "COMSPEC", "TMP", "TEMP", "TMPDIR"]) if (process.env[k]) env[k] = process.env[k];
  env.HOME = env.USERPROFILE = dir;
  env.CODEX_HOME = path.join(dir, "codex-home");
  env.CAPSULE_STATE = path.join(dir, "state");
  if (pair) {
    env.CAPSULE_FILE_PAIR_ROOT = dir;
    env.CAPSULE_FILE_PAIR_FILES = JSON.stringify(Object.keys(files));
  }
  return env;
}
class Server {
  constructor(dir, pair = false) {
    this.dir = dir;
    this.proc = spawn(process.execPath, ["--no-warnings", path.join(ROOT, "mcp/server.cjs")], { cwd: dir, env: scopedEnvironment(dir, pair), stdio: ["pipe", "pipe", "pipe"] });
    this.rows = []; this.pending = new Map(); this.id = 0; this.buffer = Buffer.alloc(0); this.stderr = [];
    this.exit = new Promise(resolve => this.proc.once("close", (code, signal) => resolve({ code, signal })));
    this.proc.stderr.on("data", b => this.stderr.push(b));
    this.proc.stdout.on("data", b => {
      this.buffer = Buffer.concat([this.buffer, b]);
      let nl;
      while ((nl = this.buffer.indexOf(10)) !== -1) {
        const frame = this.buffer.subarray(0, nl + 1); this.buffer = this.buffer.subarray(nl + 1);
        const message = JSON.parse(frame.toString("utf8")); const p = this.pending.get(message.id);
        if (p) { this.pending.delete(message.id); clearTimeout(p.timer); p.row.response_bytes = frame.length; p.resolve(message); }
        else this.rows.push({ method: "server-notification", request_bytes: 0, response_bytes: frame.length });
      }
    });
    this.proc.on("error", e => { for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(e); } this.pending.clear(); });
  }
  async rpc(method, params = {}) {
    const id = ++this.id; const frame = Buffer.from(json({ jsonrpc: "2.0", id, method, params }) + "\n");
    const row = { method, request_bytes: frame.length, response_bytes: 0 }; this.rows.push(row);
    const out = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Timed out: ${method}`)); }, 15000);
      this.pending.set(id, { resolve, reject, timer, row }); this.proc.stdin.write(frame);
    });
    assert.equal(out.jsonrpc, "2.0"); assert(!out.error, `MCP protocol error: ${method}`); return out.result;
  }
  notify(method) {
    const frame = Buffer.from(json({ jsonrpc: "2.0", method }) + "\n");
    this.rows.push({ method, request_bytes: frame.length, response_bytes: 0 }); this.proc.stdin.write(frame);
  }
  async start(pair) {
    const init = await this.rpc("initialize", initParams(pair ? { experimental: { [CAP]: true } } : {}));
    assert.equal(init.serverInfo.name, "capsule");
    if (pair) assert.equal(init.capabilities.experimental?.[CAP], true, "File-pair capability was not acknowledged");
    this.notify("notifications/initialized"); const listed = await this.rpc("tools/list"); assert(Array.isArray(listed.tools));
    this.instructions = init.instructions; this.catalog = listed; this.tools = listed.tools; return tally(this.rows);
  }
  async listTools() { return this.rpc("tools/list"); }
  async work(call) { return this.rpc("tools/call", call); }
  async close() { this.proc.stdin.end(); const exit = await this.exit; assert.equal(exit.code, 0, "MCP server did not exit normally"); assert.equal(this.buffer.length, 0, "Incomplete MCP stdout frame"); }
}
function tally(rows) { return { requests: rows.filter(r => r.request_bytes > 0).length, request_bytes: rows.reduce((s, r) => s + r.request_bytes, 0), response_bytes: rows.reduce((s, r) => s + r.response_bytes, 0) }; }
function total(x) { return x.request_bytes + x.response_bytes; }
function textResult(result) {
  assert.equal(result.isError, false); assert.equal(result.content.length, 1); assert.equal(result.content[0].type, "text"); return result.content[0].text;
}
function ordinaryPair(first, second) {
  const identical = first === second;
  return { format: "capsule-file-pair-v1", identical, observations: [ {bytes:size(first),sha256:sha(first),text_index:0}, {bytes:size(second),sha256:sha(second),text_index:identical ? 0 : 1} ], texts: identical ? [first] : [first, second] };
}
function verifyBoth(value, expected) {
  assert.equal(value.format, "capsule-file-pair-v1"); assert.equal(value.observations.length, 2);
  for (const r of value.observations) { const text = value.texts[r.text_index]; assert.equal(text, expected); assert.equal(r.bytes, size(text)); assert.equal(r.sha256, sha(text)); }
  assert.equal(value.identical, true); assert.equal(value.texts.length, 1);
}
function tempFixture(base, label) {
  const dir = fs.mkdtempSync(path.join(base, `${label}-`));
  for (const [name, body] of Object.entries({ ...files, ...finalFiles })) fs.writeFileSync(path.join(dir, name), body, "utf8");
  return fs.realpathSync(dir);
}
async function pairedFiles(base, thermal, viaPair) {
  const result = { profile: thermal, route: viaPair ? "negotiated-pair" : "ordinary-two-rpcs", initializations: 0, startup_frame_bytes: 0, owner_allowlist_json_bytes_per_start: viaPair ? size(json(Object.keys(files))) : 0, cases: [] };
  let s;
  try {
    for (const [name, body] of Object.entries(files)) {
      if (!s) { s = new Server(tempFixture(base, "pair"), viaPair); result.initializations++; result.startup_frame_bytes += total(await s.start(viaPair)); }
      const before = s.rows.length;
      let value, actualResponseTextBytes;
      if (viaPair) { const raw = textResult(await s.work(pairCall(name))); value = JSON.parse(raw); actualResponseTextBytes = size(raw); }
      else { const a = textResult(await s.work(fileCall(name))); const b = textResult(await s.work(fileCall(name))); value = ordinaryPair(a,b); actualResponseTextBytes = size(a)+size(b); }
      verifyBoth(value,body);
      // Separate strong ordinary local file path, not an MCP-wire comparison: physically read twice and pack identical proof/result.
      const a = fs.readFileSync(path.join(s.dir,name), "utf8"), b = fs.readFileSync(path.join(s.dir,name), "utf8"); const local = ordinaryPair(a,b); assert.deepEqual(local,value);
      const work = tally(s.rows.slice(before));
      result.cases.push({ case:name, source_bytes:size(body), actual_observations:2, mcp_work_requests:work.requests, mcp_work_frame_bytes:total(work), actual_tool_response_text_bytes:actualResponseTextBytes, equal_two_observation_packet_bytes:size(json(value)), strongest_ordinary_local_packet_bytes:size(json(local)), exact_two_observations:true });
      if (thermal === "cold") { await s.close(); s = null; }
    }
  } finally { if (s) await s.close(); }
  return result;
}
const shortDescriptor = mode => mode === "guided" ? { name:"restore_tools", description:"Restore the original authorized tools if more work is needed.", inputSchema:{ type:"object", properties:{}, additionalProperties:false } } : { name:"restore_tools", inputSchema:{ type:"object", properties:{}, additionalProperties:false } };
function strongestOrdinaryView({catalog, allowFinal, allowRestore, listTools, mode}) {
  const tools=catalog.tools;
  const eligible = allowFinal && allowRestore && Object.keys(catalog).length===1 && tools.length === 1 && tools[0].name === "capsule";
  let pending = eligible;
  return { tools: eligible ? [shortDescriptor(mode)] : tools, shortened:eligible,
    restore: async request => { assert(pending); pending=false; assert.deepEqual(request,{name:"restore_tools",arguments:{}}); const r=await listTools(); assert.deepEqual(r,catalog); return r.tools; }, close: () => {pending=false;} };
}
const prefix = (s, tools, user, history=[]) => [{ role:"system", content:s.instructions }, { tools }, { role:"user", content:user }, ...history];
async function finalViewCase(base, arm, restoreNeeded) {
  const s = new Server(tempFixture(base,"final")); const startup = total(await s.start(false)); const from = s.rows.length;
  try {
    const user = restoreNeeded ? "Read the complete preview, then use the separately authorized detail if needed. Return the detail exactly." : "Return the complete preview exactly.";
    const planBytes = size(json(prefix(s,s.tools,user)));
    const c1=fileCall("preview.txt"), first=await s.work(c1); assert.equal(textResult(first),finalFiles["preview.txt"]);
    const hist=[{role:"assistant",tool_call:c1},{role:"tool",content:first.content}]; const mode=arm.includes("guided")?"guided":"ready";
    const args={catalog:s.catalog,allowFinal:arm!=="full",allowRestore:arm!=="full",listTools:()=>s.listTools(),mode};
    const view=arm.startsWith("ordinary")?strongestOrdinaryView(args):createFinalView(args);
    if (arm==="full") assert.equal(view.shortened,false);else {assert.equal(view.shortened,true);assert.deepEqual(view.tools,[shortDescriptor(mode)]);}
    const firstFinalBytes=size(json(prefix(s,view.tools,user,hist)));
    let restoredPlanBytes=0, secondFinalBytes=0, actualRelistBytes=0, restoreCalls=0;
    let literal=textResult(first);
    if(restoreNeeded){
      let actualTools=s.tools, h=[...hist];
      if(view.shortened){
        const beforeList=s.rows.length;const request={name:"restore_tools",arguments:{}};const out=await view.restore(request);actualTools=Array.isArray(out)?out:out.tools;assert.deepEqual(actualTools,s.tools);const restoreRows=s.rows.slice(beforeList);assert.equal(restoreRows.length,1);assert.equal(restoreRows[0].method,"tools/list");actualRelistBytes=total(tally(restoreRows));restoreCalls=1;
        h.push({role:"assistant",tool_call:request},{role:"tool",content:{tools:actualTools}});
        restoredPlanBytes=size(json(prefix(s,actualTools,user,h)));
      }
      // Full inventory can author the second already-authorized call directly; no redundant normal planner.
      const c2=fileCall("detail.txt"), second=await s.work(c2);literal=textResult(second);assert.equal(literal,finalFiles["detail.txt"]);h.push({role:"assistant",tool_call:c2},{role:"tool",content:second.content});secondFinalBytes=size(json(prefix(s,actualTools,user,h)));
    }
    view.close();
    const dataRows=s.rows.slice(from).filter(r=>r.method==="tools/call");assert.equal(dataRows.length,restoreNeeded?2:1);
    return { route:arm, case:restoreNeeded?"authorized-additional-read":"sufficient-first-result", startup_frame_bytes:startup, actual_data_calls:dataRows.length, actual_data_rpc_frame_bytes:total(tally(dataRows)), actual_tools_relist_calls:restoreCalls, actual_tools_relist_frame_bytes:actualRelistBytes, canonical_first_plan_bytes:planBytes, canonical_first_final_bytes:firstFinalBytes, canonical_restored_plan_bytes:restoredPlanBytes, canonical_second_final_bytes:secondFinalBytes, canonical_total_input_bytes:planBytes+firstFinalBytes+restoredPlanBytes+secondFinalBytes, required_literal_utf8_bytes:size(literal), exact_literal:true };
  } finally {await s.close();}
}
async function pairDeniedControl(base) {
  const s=new Server(tempFixture(base,"denied"),true);const startup=total(await s.start(true));try{const b=s.rows.length;const result=await s.work(pairCall("detail.txt"));assert.equal(result.isError,true);assert(!result.content[0].text.includes(finalFiles["detail.txt"]));return {case:"out-of-allowlist",actual_rejected_work_frame_bytes:total(tally(s.rows.slice(b))),startup_frame_bytes:startup,returned_denial:true,other_file_body_not_exposed:true};}finally{await s.close();}
}
async function declinedRestore(base) {
  const s=new Server(tempFixture(base,"decline")); const setup=total(await s.start(false));const before=s.rows.length;
  try {
    const view=createFinalView({catalog:s.catalog,allowFinal:false,allowRestore:false,listTools:()=>s.listTools(),mode:"ready"});assert.equal(view.shortened,false);assert.deepEqual(view.tools,s.tools);await assert.rejects(async()=>view.restore({name:"restore_tools",arguments:{}}));view.close();assert.equal(s.rows.length,before);
    return {case:"declined-final-view",startup_frame_bytes:setup,additional_list_calls:0,additional_data_calls:0,full_catalog_preserved:true,restore_denied:true};
  } finally { await s.close(); }
}
async function main(){
  const base=fs.mkdtempSync(path.join(os.tmpdir(),"capsule-public-contract-"));
  try {
    const pair=[];if(pairSupported){for(const profile of ["warm","cold"])for(const active of [false,true])pair.push(await pairedFiles(base,profile,active));
    for(const profile of ["warm","cold"]){const a=pair.find(r=>r.profile===profile&&r.route==="ordinary-two-rpcs"),b=pair.find(r=>r.profile===profile&&r.route==="negotiated-pair");assert.deepEqual(a.cases.map(c=>c.equal_two_observation_packet_bytes),b.cases.map(c=>c.equal_two_observation_packet_bytes));}}
    const final=[];for(const arm of ["full","ready","guided","ordinary-ready","ordinary-guided"])for(const more of [false,true])final.push(await finalViewCase(base,arm,more));
    for(const mode of ["ready","guided"])for(const kind of ["sufficient-first-result","authorized-additional-read"]){const a=final.find(r=>r.route===mode&&r.case===kind),b=final.find(r=>r.route===`ordinary-${mode}`&&r.case===kind);assert.equal(a.canonical_total_input_bytes,b.canonical_total_input_bytes);assert.equal(a.required_literal_utf8_bytes,b.required_literal_utf8_bytes);}
    const negative=await declinedRestore(base);const pairNegative=pairSupported?await pairDeniedControl(base):null;
    console.log(JSON.stringify({benchmark:"public-contract-ab",scope:"Deterministic synthetic UTF-8 fixtures on real local stdio MCP; actual framed transport bytes including newline. Canonical JSON input surfaces constructed locally, no model invoked, no token/billing claim. Strong ordinary two physical reads packs the same pair; ordinary final-view parity, real re-list and second authorized work separately. Neither feature is enabled by default or a claim of universal savings.",runtime:process.version,platform:process.platform,release_scope:"Unreleased checkout; package_version is metadata, not a published-release claim.",package_version:require("../package.json").version,file_pair_supported:pairSupported,file_pair:pair,file_pair_denied_control:pairNegative,final_view:final,negative_control:negative},null,2));
  } finally { fs.rmSync(base,{recursive:true,force:true}); }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
