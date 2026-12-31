"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { controller } = require("../scripts/auto-update.cjs");
const { newer, releaseVersion, stageRelease, verifyProvenance } = require("../scripts/release-source.cjs");
const { definitions, HOURS } = require("../scripts/update-schedule.cjs");

const release = { tag_name: "v1.10.0", draft: false, prerelease: false };
const names = ["t3", "claude", "antigravity", "codex"];
function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "capsule update "));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function mock(t) {
  const root = scratch(t);
  function make(version) {
    const dir = path.join(root, version);
    for (const folder of [".codex-plugin", "mcp", "scripts", "hooks", "skills"]) {
      fs.mkdirSync(path.join(dir, folder), { recursive: true });
    }
    for (const file of [".mcp.json", "LICENSE", "scripts/run-updates.cjs"]) fs.writeFileSync(path.join(dir, file), "");
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "capsule", version }));
    return dir;
  }
  const old = make("1.9.9"), next = make("1.10.0");
  const calls = [];
  const deps = {
    now: () => 0,
    latest: () => { calls.push("latest"); return release; },
    stage: () => next,
    schedule: (_, enabled) => enabled ? "test" : null,
    health: () => calls.push("doctor"),
    activate: (host, dir) => calls.push(host + ":" + JSON.parse(fs.readFileSync(path.join(dir, "package.json"))).version),
  };
  return { root, calls, old, next, deps, manager: controller(root, deps) };
}

test("one shared six-hour check, explicit disable and re-enable, no downgrades", async t => {
  const { manager, old, deps, calls } = mock(t);
  manager.register(["t3", "antigravity"], old);
  assert.equal(manager.status().intervalHours, 6);
  assert.deepEqual((await manager.check()).hosts, ["t3", "antigravity"]);
  assert.deepEqual(calls, ["latest", "doctor", "t3:1.10.0", "antigravity:1.10.0"]);
  deps.now = () => HOURS * 3600000 - 1;
  assert.equal((await manager.check()).status, "already-checked");
  deps.now = () => HOURS * 3600000;
  assert.equal((await manager.check()).status, "current");
  manager.setEnabled(false);
  assert.equal(manager.register(["t3"], old).enabled, false);
  assert.equal((await manager.check(true)).status, "disabled");
  manager.setEnabled(true);
  deps.latest = () => ({ ...release, tag_name: "v1.0.0" });
  assert.equal((await manager.check(true)).status, "current");
  assert.equal(manager.status().hosts.antigravity, "1.10.0");
});

test("a failed last host rolls all attempted hosts back, then retry succeeds", async t => {
  const { manager, old, calls, deps } = mock(t);
  manager.register(names, old);
  const run = deps.activate;
  let fail = true;
  deps.activate = (host, dir) => {
    run(host, dir);
    if (fail && host === "codex") { fail = false; throw new Error("broken activation"); }
  };
  await assert.rejects(manager.check(), /rolled back/);
  assert.deepEqual(calls.slice(-4), [...names].reverse().map(n => n + ":1.9.9"));
  assert.equal(manager.status().lastResult, "rolled-back");
  assert.ok(Object.values(manager.status().hosts).every(v => v === "1.9.9"));
  assert.equal((await manager.check(true)).status, "updated");
});

test("interrupted recovery resumes before network access", async t => {
  const { root, manager, old, deps, calls } = mock(t);
  manager.register(names, old);
  const file = path.join(root, "state.json");
  const state = JSON.parse(fs.readFileSync(file));
  state.pending = { version: "1.10.0", attempted: ["t3", "claude"] };
  fs.writeFileSync(file, JSON.stringify(state));
  assert.equal((await controller(root, deps).check()).status, "recovered");
  assert.deepEqual(calls, ["claude:1.9.9", "t3:1.9.9"]);
});

test("concurrent and unhealthy checks never change the installation", async t => {
  const { manager, old, deps, calls } = mock(t);
  manager.register(["codex"], old);
  deps.health = () => { throw new Error("broken doctor"); };
  const first = manager.check();
  await assert.rejects(manager.check(), /EEXIST/);
  await assert.rejects(first, /broken doctor/);
  assert.equal(manager.status().hosts.codex, "1.9.9");
  assert.deepEqual(calls, ["latest"]);
  deps.latest = () => { throw new Error("offline"); };
  await assert.rejects(manager.check(true), /offline/);
  assert.equal(manager.status().hosts.codex, "1.9.9");
});

test("strict version ordering and stable tags", () => {
  assert.ok(newer("1.10.0", "1.9.9"));
  assert.ok(!newer("1.0.0", "2.0.0"));
  for (const entry of [{ draft: true }, { prerelease: true }, { tag_name: "v1.0.0-rc" },
    { tag_name: "v1.2.0/../x" }, { tag_name: "main" }, { tag_name: "v1.02.3" }]) {
    assert.throws(() => releaseVersion({ ...release, ...entry }));
  }
});

test("verify the exact repository, workflow and release tag with GitHub CLI", () => {
  verifyProvenance("release.zip", release.tag_name, (bin, args) => {
    assert.equal(bin, "gh");
    assert.deepEqual(args, ["attestation", "verify", "release.zip", "--bundle", "release.zip.sigstore.json",
      "--repo", "hakiyaka/capsule", "--signer-workflow", "hakiyaka/capsule/.github/workflows/release.yml",
      "--source-ref", "refs/tags/v1.10.0", "--deny-self-hosted-runners"]);
  });
});

function fixture(bytes) {
  const name = "capsule-1.10.0-source.zip";
  const sum = crypto.createHash("sha256").update(bytes).digest("hex");
  const files = { [name]: bytes, [name + ".sha256"]: Buffer.from(sum + "  " + name + "\n"),
    [name + ".sigstore.json"]: Buffer.from("{}") };
  const url = "https://github.com/hakiyaka/capsule/releases/download/v1.10.0/";
  const assets = Object.entries(files).map(([name, data]) =>
    ({ name, browser_download_url: url + name, size: data.length, state: "uploaded" }));
  return { data: { ...release, assets }, get: address => files[address.slice(url.length)], files };
}

test("reject missing signatures, off-site URLs, corruption and invalid provenance before extraction", async t => {
  const { data, get, files } = fixture(Buffer.from("ZIP"));
  const opts = { get, attest: assert.fail, unpack: assert.fail };
  await assert.rejects(stageRelease(release, scratch(t), opts), /invalid release asset/);
  const bad = structuredClone(data);
  bad.assets[0].browser_download_url = "https://example.org/not-github";
  await assert.rejects(stageRelease(bad, scratch(t), opts), /invalid release asset/);
  await assert.rejects(stageRelease(data, scratch(t), { ...opts, attest() { throw new Error("untrusted"); } }), /untrusted/);
  files[data.assets[0].name][0] ^= 1;
  await assert.rejects(stageRelease(data, scratch(t), opts), /SHA-256 mismatch/);
});

test("extract a local GitHub-style source ZIP only after the verifier succeeds", async t => {
  const dir = scratch(t);
  const git = (...args) => execFileSync("git", args, { cwd: dir, windowsHide: true });
  git("init", "-q");
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "capsule", version: "1.10.0" }));
  git("add", "package.json");
  const tree = git("write-tree").toString().trim();
  const { data, get } = fixture(git("archive", "--format=zip", "--prefix=capsule-1.10.0/", tree));
  let checked = false;
  const dest = await stageRelease(data, scratch(t), { get, attest() { checked = true; } });
  assert.ok(checked && fs.existsSync(path.join(dest, "package.json")));
});

test("Windows, macOS and Linux definitions share the same cadence and escape paths", () => {
  const d = definitions("/Home/Test & User", "/bin/node");
  assert.match(d.windows, /New-TimeSpan -Hours 6/);
  assert.match(d.windows, /RunLevel Limited/);
  assert.match(d.plist, /21600/);
  assert.match(d.plist, /Test &amp; User/);
  assert.match(d.timer, /00\/6:00:00 UTC/);
  assert.match(d.service, /"\/bin\/node"/);
});
