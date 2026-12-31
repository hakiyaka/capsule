"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { digest } = require("./host-bundle.cjs");
const source = require("./release-source.cjs");
const { schedule, HOURS } = require("./update-schedule.cjs");
const interval = HOURS * 3600000;
const repo = path.resolve(__dirname, "..");
const defaultRoot = path.join(os.homedir(), ".capsule", "updates");
const hosts = ["t3", "claude", "antigravity", "codex"];
const profiles = { t3: "T3CODE_HOME", claude: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME" };
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));

function atomic(file, value) {
  const tmp = file + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, value, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function environment() {
  const dirs = [path.dirname(process.execPath), path.join(os.homedir(), ".local", "bin")];
  if (process.platform !== "win32") dirs.push("/opt/homebrew/bin", "/usr/local/bin");
  return { ...process.env, PATH: [...dirs, process.env.PATH].join(path.delimiter), CAPSULE_AUTO_UPDATE: "0" };
}

function health(dir) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-health-"));
  try {
    const input = [
      { method: "initialize", id: 1, params: { protocolVersion: "2025-06-18", capabilities: {},
        clientInfo: { name: "capsule-updater", version: "1" } } },
      { method: "notifications/initialized" },
      { method: "tools/call", id: 2, params: { name: "capsule", arguments: { action: "doctor", payload: {} } } },
    ].map(record => JSON.stringify({ jsonrpc: "2.0", ...record })).join("\n") + "\n";
    const output = execFileSync(process.execPath, ["--no-warnings", "mcp/server.cjs"], {
      cwd: dir, input, timeout: 30000, encoding: "utf8", windowsHide: true, stdio: "pipe",
      env: { ...environment(), CAPSULE_STATE: scratch, CODEX_HOME: path.join(scratch, "codex") },
    });
    const results = output.trim().split(/\r?\n/).map(line => JSON.parse(line));
    const result = results.find(r => r.id === 2)?.result;
    if (!results.find(r => r.id === 1)?.result?.serverInfo || !result || result.isError ||
        JSON.parse(result.content[0].text).ok !== true) throw new Error("Capsule doctor failed");
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
}

function activate(host, dir, profile) {
  const env = environment();
  if (profiles[host]) {
    if (profile) env[profiles[host]] = profile;
    else delete env[profiles[host]];
  }
  const output = execFileSync(process.execPath, ["scripts/install-hosts.cjs", host], {
    cwd: dir, env, encoding: "utf8", timeout: 240000, windowsHide: true, stdio: "pipe",
  });
  const result = output.trim().split(/\r?\n/).filter(s => s.startsWith("{"))
    .map(s => JSON.parse(s)).find(r => r.host === host);
  if (!result || !["configured", "enabled", "trusted"].includes(result.status) ||
      !path.isAbsolute(result.directory)) throw new Error("Host did not confirm Capsule: " + host);
  health(result.directory);
}

function controller(root = defaultRoot, deps = {}) {
  const stateFile = path.join(root, "state.json");
  const releases = path.join(root, "releases");
  const runHost = (...args) => (deps.activate || activate)(...args);
  const scheduler = deps.schedule || schedule;
  const now = () => (deps.now || Date.now)();
  const load = () => fs.existsSync(stateFile) ? read(stateFile) : { hosts: {}, enabled: true };
  const save = data => atomic(stateFile, JSON.stringify(data, null, 2) + "\n");

  function lock() {
    fs.mkdirSync(releases, { recursive: true, mode: 0o700 });
    const file = path.join(root, "update.lock");
    if (fs.existsSync(file)) {
      const pid = Number(fs.readFileSync(file, "utf8"));
      try {
        if (Number.isSafeInteger(pid) && pid > 0) process.kill(pid, 0);
        else if (Date.now() - fs.statSync(file).mtimeMs > 3600000) fs.unlinkSync(file);
      } catch (error) {
        if (error.code === "ESRCH") fs.unlinkSync(file);
      }
    }
    fs.writeFileSync(file, String(process.pid), { flag: "wx", mode: 0o600 });
    return () => fs.unlinkSync(file);
  }

  function directory(id) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("Invalid Capsule snapshot identifier");
    return path.join(releases, id);
  }

  function snapshot(from) {
    const tmp = fs.mkdtempSync(path.join(root, "snapshot-"));
    try {
      for (const item of [".codex-plugin", ".mcp.json", "hooks", "mcp", "scripts", "skills", "package.json", "LICENSE"]) {
        fs.cpSync(path.join(from, item), path.join(tmp, item), { recursive: true });
      }
      const version = source.version(read(path.join(tmp, "package.json")).version);
      const id = digest(tmp);
      const target = directory(id);
      if (!fs.existsSync(target)) fs.renameSync(tmp, target);
      else if (digest(target) !== id) throw new Error("Local Capsule snapshot was modified");
      return { version, id };
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  function register(selected, from = repo) {
    const unlock = lock();
    try {
      const state = load();
      if (state.pending) throw new Error("Recover the incomplete update with npm run updates:check first");
      const current = snapshot(from);
      for (const host of selected) {
        if (!hosts.includes(host)) throw new Error("Unknown Capsule host");
        const profile = profiles[host] && process.env[profiles[host]];
        state.hosts[host] = { ...current, profile: profile && path.resolve(profile) };
      }
      if (!state.engine || !source.newer(read(path.join(directory(state.engine), "package.json")).version, current.version)) {
        state.engine = current.id;
      }
      atomic(path.join(root, "run.cjs"), fs.readFileSync(path.join(directory(state.engine), "scripts", "run-updates.cjs")));
      save(state);
      if (state.enabled) configure(state, true);
      return summary(state);
    } finally { unlock(); }
  }

  function configure(state, enabled) {
    if (!state.engine) throw new Error("Run npm run hosts:install first");
    state.enabled = false;
    save(state);
    try {
      const name = scheduler(root, enabled);
      state.scheduler = enabled ? name : null;
      state.enabled = enabled;
      delete state.scheduleError;
    } catch (error) {
      state.scheduleError = "Scheduler unavailable. After fixing it run npm run updates:enable";
      throw new Error(state.scheduleError + " (" + (error.code || "setup failed") + ")");
    } finally { save(state); }
  }

  function summary(state) {
    return { enabled: Boolean(state.engine && state.enabled), intervalHours: HOURS,
      hosts: Object.fromEntries(Object.entries(state.hosts).map(([key, entry]) => [key, entry.version])),
      scheduler: state.scheduler, scheduleError: state.scheduleError, lastCheck: state.lastCheck,
      lastResult: state.lastResult, recoveryPending: state.pending?.attempted };
  }

  // The on-disk host map always points to the last good versions until all
  // installations and doctor calls pass. Record an attempt before starting it.
  async function recover(state) {
    const failed = [];
    for (const host of [...state.pending.attempted].reverse()) {
      const prior = state.hosts[host];
      try {
        const dir = directory(prior.id);
        if (digest(dir) !== prior.id) throw new Error("Modified recovery snapshot");
        await runHost(host, dir, prior.profile);
        state.pending.attempted = state.pending.attempted.filter(name => name !== host);
        save(state);
      } catch { failed.push(host); }
    }
    if (failed.length) throw new Error("Recovery pending for " + failed.join(", "));
    delete state.pending;
    state.lastResult = "rolled-back";
    save(state);
  }

  async function check(manual = false) {
    const unlock = lock();
    let state, tmp, installing = false;
    try {
      state = load();
      if (!state.enabled || !state.engine) return { status: "disabled" };
      if (state.pending) {
        await recover(state);
        return { status: "recovered" };
      }
      const time = now();
      if (!manual && Math.floor(time / interval) === state.slot) return { status: "already-checked" };
      state.slot = Math.floor(time / interval);
      state.lastCheck = new Date(time).toISOString();
      state.lastResult = "checking";
      save(state);
      const release = await (deps.latest || source.readLatest)();
      const version = source.releaseVersion(release);
      const targets = hosts.filter(host => state.hosts[host] && source.newer(version, state.hosts[host].version));
      if (!targets.length) {
        state.lastResult = "current";
        save(state);
        return { status: "current", version };
      }
      tmp = fs.mkdtempSync(path.join(root, "download-"));
      const from = await (deps.stage || source.stageRelease)(release, tmp);
      const next = snapshot(from);
      if (next.version !== version) throw new Error("Unexpected snapshot version");
      const dir = directory(next.id);
      await (deps.health || health)(dir);
      state.pending = { version, attempted: [] };
      installing = true;
      for (const host of targets) {
        state.pending.attempted.push(host);
        save(state);
        await runHost(host, dir, state.hosts[host].profile);
      }
      const updated = { ...state, hosts: { ...state.hosts }, previous: state.hosts,
        engine: next.id, lastResult: "updated" };
      delete updated.pending;
      for (const host of targets) updated.hosts[host] = { ...state.hosts[host], ...next };
      save(updated);
      return { status: "updated", version, hosts: targets };
    } catch (error) {
      if (installing) {
        await recover(state);
        throw new Error("Update rolled back: " + error.message.split("\n")[0]);
      }
      if (state && !state.pending) {
        state.lastResult = "failed: " + error.message.split("\n")[0].slice(0, 250);
        save(state);
      }
      throw error;
    } finally {
      unlock();
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  function setEnabled(enabled) {
    const unlock = lock();
    try {
      const state = load();
      configure(state, enabled);
      return summary(state);
    } finally { unlock(); }
  }
  return { register, check, setEnabled, status: () => summary(load()) };
}

async function main(action) {
  const manager = controller();
  if (action === "check" || action === "tick") return console.log(JSON.stringify(await manager.check(action === "check")));
  if (action === "enable" || action === "disable") return console.log(JSON.stringify(manager.setEnabled(action === "enable")));
  if (action === "status") return console.log(JSON.stringify(manager.status(), null, 2));
  throw new Error("Choose check, status, enable or disable");
}

if (require.main === module) main(process.argv[2]).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
module.exports = { controller, register: controller().register, main, health, activate };
