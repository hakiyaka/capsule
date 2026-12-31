"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setup } = require("../scripts/codex-trust.cjs");

const hash = n => "sha256:" + n.repeat(64);
function fixture() {
  const hooks = ["sessionStart", "stop"].map(eventName => ({
    eventName, source: "plugin", pluginId: "capsule@personal",
    sourcePath: path.resolve("hooks/hooks.json"), enabled: true, handlerType: "command",
    command: `node --no-warnings "${process.cwd()}/scripts/hook.cjs" ${eventName.toLowerCase()}`,
    key: `capsule@personal:hooks/hooks.json:${eventName.replace("Start", "_start")}:0:0`,
    currentHash: hash("a") + "/" + hash("b"), trustStatus: "untrusted",
  }));
  hooks.push({ ...hooks[0], pluginId: "other@personal", key: "other" });
  const writes = [];
  async function rpc(method, params) {
    if (method === "hooks/list") return { data: [{ errors: [], hooks: structuredClone(hooks) }] };
    assert.equal(method, "config/batchWrite");
    writes.push(params.edits);
    for (const edit of params.edits) {
      const hook = hooks.find(h => edit.keyPath === "hooks.state." + JSON.stringify(h.key));
      assert.equal(hook.currentHash, edit.value.trusted_hash + "/" + edit.value.trusted_content_hash);
      hook.trustStatus = "trusted";
    }
  }
  return { hooks, writes, rpc };
}

test("automatic install, no repeat, then update only the modified hook", async () => {
  const { hooks, writes, rpc } = fixture();
  assert.equal((await setup(rpc)).updated, 2);
  assert.equal((await setup(rpc)).updated, 0);
  hooks[1].currentHash = hash("a") + "/" + hash("c");
  hooks[1].trustStatus = "modified";
  assert.equal((await setup(rpc)).updated, 1);
  assert.deepEqual(writes.map(w => w.length), [2, 1]);
  assert.equal(hooks[2].trustStatus, "untrusted");
});

test("wrong plugin, changed review, unexpected commands and disabled hooks never grant trust", async () => {
  const { hooks, writes, rpc } = fixture();
  await assert.rejects(setup(rpc, "capsule@hakiyaka"), /Unexpected/);
  await assert.rejects(setup(async (...args) => {
    const result = await rpc(...args);
    hooks[0].currentHash = hash("e");
    return result;
  }), /changed/);
  hooks[0].command += " && other";
  await assert.rejects(setup(rpc), /Unexpected/);
  hooks[0].enabled = false;
  hooks[1].isManaged = true;
  assert.equal((await setup(rpc)).status, "no-enabled-plugin-hooks");
  assert.deepEqual(writes, []);
});

test("failure to persist is detected by reading back", async () => {
  const { rpc } = fixture();
  await assert.rejects(setup(method => method === "hooks/list" ? rpc(method) : {}), /did not confirm/);
});

test("modified cached hook definitions cannot be auto-approved", async () => {
  const { hooks, writes, rpc } = fixture();
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "capsule-mismatch-"));
  try {
    for (const name of [".codex-plugin", ".mcp.json", "package.json", "hooks"]) {
      fs.cpSync(path.resolve(name), path.join(dir, name), { recursive: true });
    }
    const file = path.join(dir, "hooks", "hooks.json");
    fs.appendFileSync(file, " ");
    for (const h of hooks) h.sourcePath = file;
    await assert.rejects(setup(rpc), /bundle mismatch/);
    assert.deepEqual(writes, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("native install leaves unrelated global hooks intact", () => {
  const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "capsule-native-"));
  const file = path.join(home, "hooks.json");
  const before = JSON.stringify({ hooks: { Stop: [{ hooks: [{ command: "node other/scripts/hook.cjs" }] }] } });
  try {
    fs.writeFileSync(file, before);
    require("node:child_process").execFileSync(process.execPath, ["-e", "require(process.argv[1]).install()", require.resolve("../scripts/install-hooks.cjs")],
      { env: { ...process.env, CODEX_HOME: home, CAPSULE_HOOKS_FEATURE: "1" } });
    assert.equal(fs.readFileSync(file, "utf8"), before);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
