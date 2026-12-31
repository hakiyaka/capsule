"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");

const HOURS = 6;
const label = "com.hakiyaka.capsule.updates";
const service = "hakiyaka-capsule-updates";
const comment = "Capsule GitHub Releases updater";
const xml = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const quote = text => JSON.stringify(text.replaceAll("%", "%%").replaceAll("$", "$$"));

// Run as the current user. No elevated principal, stored password or shell
// interpolation of a path supplied by the caller.
function definitions(root, node = process.execPath) {
  const runner = path.join(root, "run.cjs");
  const windows = `
$ErrorActionPreference = 'Stop'
$name = $env:CAPSULE_TASK_NAME
$description = '${comment}'
$old = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
if ($old -and $old.Description -ne $description) { throw 'Task name conflict' }
if ($env:CAPSULE_TASK_ACTION -eq 'disable') {
  if ($old) { Unregister-ScheduledTask -TaskName $name -Confirm:$false }
  exit
}
$action = New-ScheduledTaskAction -Execute $env:CAPSULE_TASK_NODE -Argument ('"' + $env:CAPSULE_TASK_RUNNER + '"') -WorkingDirectory $env:CAPSULE_TASK_ROOT
$trigger = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(2)) -RepetitionInterval (New-TimeSpan -Hours ${HOURS})
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 45)
$principal = New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$task = New-ScheduledTask -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description $description
if ($env:CAPSULE_TASK_ACTION -eq 'preview') { Export-ScheduledTask -InputObject $task; exit }
Register-ScheduledTask -TaskName $name -InputObject $task -Force | Out-Null`;
  return {
    windows,
    taskEnv: {
      CAPSULE_TASK_NAME: "Capsule Updates " + createHash("sha256").update(root).digest("hex").slice(0, 12),
      CAPSULE_TASK_NODE: node, CAPSULE_TASK_RUNNER: runner, CAPSULE_TASK_ROOT: root,
    },
    plist: `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(runner)}</string></array>
<key>StartInterval</key><integer>${HOURS * 3600}</integer>
<key>RunAtLoad</key><true/>
</dict></plist>\n`,
    service: `[Unit]
Description=${comment}
[Service]
Type=oneshot
ExecStart=${quote(node)} ${quote(runner)}
TimeoutStartSec=45min
`,
    timer: `[Unit]
Description=${comment}
[Timer]
OnCalendar=*-*-* 00/${HOURS}:00:00 UTC
Persistent=true
[Install]
WantedBy=timers.target
`,
  };
}

function schedule(root, enabled) {
  const d = definitions(root);
  const run = (bin, args, opts) => execFileSync(bin, args, {
    encoding: "utf8", timeout: 30000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], ...opts,
  });
  if (process.platform === "win32") {
    run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", d.windows], {
      env: { ...process.env, ...d.taskEnv, CAPSULE_TASK_ACTION: enabled ? "enable" : "disable" },
    });
    return d.taskEnv.CAPSULE_TASK_NAME;
  }
  function managed(file, data, marker) {
    if (fs.existsSync(file) && (!fs.lstatSync(file).isFile() || !fs.readFileSync(file, "utf8").includes(marker))) {
      throw new Error("Unrelated scheduler file: " + file);
    }
    if (enabled) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, data, { mode: 0o600 });
    } else fs.rmSync(file, { force: true });
  }
  if (process.platform === "darwin") {
    const file = path.join(os.homedir(), "Library/LaunchAgents", label + ".plist");
    const domain = "gui/" + process.getuid();
    if (fs.existsSync(file)) {
      try { run("launchctl", ["bootout", domain + "/" + label]); }
      catch (error) { if (!/not find|not found|no such process/i.test(error.message)) throw error; }
    }
    managed(file, d.plist, label);
    if (enabled) run("launchctl", ["bootstrap", domain, file]);
    return label;
  }
  if (process.platform !== "linux") throw new Error("Unsupported scheduler on " + process.platform);
  const folder = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "systemd/user");
  const timer = service + ".timer";
  const ctl = (...args) => run("systemctl", ["--user", ...args]);
  if (!enabled && fs.existsSync(path.join(folder, timer))) ctl("disable", "--now", timer);
  managed(path.join(folder, service + ".service"), d.service, comment);
  managed(path.join(folder, timer), d.timer, comment);
  ctl("daemon-reload");
  if (enabled) ctl("enable", "--now", timer);
  return timer;
}

module.exports = { HOURS, definitions, schedule };
