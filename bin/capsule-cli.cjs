#!/usr/bin/env node
'use strict';
// A direct argv entry point. No plugin, MCP connection, auto-install or global config.
const { spawn } = require('node:child_process');
const { constants } = require('node:os');

const HELP = `capsule-run: hookless terminal helper by default. No MCP server is required.
  capsule-run run -- PROGRAM [ARG ...]
  capsule-run view --state DIR --code N [--match TEXT] -- STDOUT_FILE STDERR_FILE
  capsule-run expand --state DIR ID [--stream stdout|stderr|status]
  capsule-run find --state DIR ID --literal TEXT [--stream stdout|stderr|both] [--limit 1..5]
  capsule-run setup --hooks codex --config-dir DIR --standalone [--dry-run] [--remove]
Run inherits raw streams and stores nothing. The program receives separate arguments.
View reads ONLY two explicitly named completed files in private 0700 folders (Linux,
procfs, 64KiB combined). N is the caller's declared source status, not an observed exit.
Find searches an existing receipt only: exact UTF-8 literals, bounded excerpts, byte offsets.
No command is run by view, expand or find. Keep original files; receipts are plaintext.
There is no live interception or run-time compression in this package.
Explicit setup optionally registers a static SessionStart advisory in an existing
trusted Linux Codex config directory. Native Capsule plugin must be disabled first.
Setup does not grant trust or approvals; remove only its own exact records.
`;
const STORE = '../cli/lib/capture-store.cjs';
const ID = /^(?:capsule:)?([0-9a-f]{32})$/;
const rawId = '0'.repeat(32);
class Usage extends Error {}
function parse(args) {
  if (!args.length || (args.length === 1 && ['--help','-h','help'].includes(args[0]))) return { action:'help' };
  const action = args[0];
  if (action !== 'run' && action !== 'expand') throw new Usage('expected run or expand');
  if(action==='run') {
    if(args[1]!=='--' || !args[2]) throw new Usage('run takes a raw command only: run -- PROGRAM [ARG ...]; for completed output use view');
    return {action,compact:false,command:args[2],argv:args.slice(3)};
  }
  const sep=-1;
  if(args.includes('--')) throw new Usage('expand does not take a command');
  const opt = args.slice(1, sep === -1 ? undefined : sep);
  const out = { action, compact:false, stream:'stdout' };
  const seen = new Set();
  for (let i=0; i<opt.length; ++i) {
    const key = opt[i];
    if (seen.has(key) && key.startsWith('--')) throw new Usage('duplicate option');
    seen.add(key);
    if (key === '--state' || (key === '--stream' && action === 'expand')) {
      const v = opt[++i];
      if (!v) throw new Usage('missing option value');
      if (key === '--state') out.state = v;
      if (key === '--stream') {
        if (!['stdout','stderr','status'].includes(v)) throw new Usage('expected stdout, stderr or status');
        out.stream = v;
      }
      continue;
    }
    const m = action === 'expand' && !out.id && ID.exec(key);
    if (m) { out.id = m[1]; continue; }
    throw new Usage('unexpected argument before the command delimiter/signature');
  }
  if (!out.state || !out.id) throw new Usage('expand requires --state DIR and a valid receipt');
  return out;
}
function plain(buf) {
  const s = buf.toString('utf8');
  if (!Buffer.from(s,'utf8').equals(buf) || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]|\r(?!\n)/u.test(s)) return null;
  return s;
}
function rows(s) {
  if (!s) return [];
  const a=s.split(/\r?\n/u);
  if (!a[a.length-1]) a.pop();
  return a;
}
function isJsonStream(s, lines) {
  const t = s.trimStart();
  if (!/^[\[{]/u.test(t)) return false;
  function valid(value) { try { JSON.parse(value); return true; } catch { return false; } }
  if (valid(t)) return true;
  const records = lines.filter(l => l.trim().length);
  return records.length > 1 && records.every(l => /^[\s]*[\[{]/u.test(l) && valid(l));
}
// Return preview only. No stdout/stderr is persisted until the view passes a
// conservative byte-size gate; it is not a guarantee of model-token savings.
function preview(stdout,stderr,match) {
  const s = plain(stdout);
  if (s === null || plain(stderr) === null || stdout.length < 96) return null;
  const lines = rows(s);
  if (isJsonStream(s,lines)) return null;
  let shown;
  if (match !== undefined) {
    const hits = lines.filter(row => row.includes(match));
    if (hits.length === lines.length) return null;
    shown = [...hits, `[matched ${hits.length} of ${lines.length} stdout lines]`];
  } else {
    if (lines.length <= 5) return null;
    shown = [...lines.slice(0,3), `[... ${lines.length-5} stdout lines omitted ...]`, ...lines.slice(-2)];
  }
  const prefix = shown.join('\n')+'\n';
  const n = Buffer.byteLength(prefix+'capsule:'+rawId+'\n');
  return n+64 <= stdout.length && n*5 <= stdout.length*4 ? prefix : null;
}
function write(stream,data) {
  if (!data.length) return Promise.resolve();
  return new Promise((resolve,reject) => stream.write(data, err => err ? reject(err) : resolve()));
}
function childExit(code,signal) {
  if (!signal) { process.exitCode = Number.isInteger(code) ? code : 1; return; }
  const n = constants.signals[signal] || 1;
  process.exitCode = 128+n; // fallback when a native wait signal isn't available
  if (process.platform !== 'win32') {
    try { process.kill(process.pid,signal); } catch { /* keep numeric fallback */ }
  }
}
function relaySignals(child) {
  const entries = [];
  for (const sig of process.platform === 'win32' ? ['SIGINT','SIGTERM'] : ['SIGHUP','SIGINT','SIGTERM','SIGQUIT']) {
    // Forward wrapper-directed cancellation, too. Normal terminal groups can receive
    // the same signal themselves; do not assume job control over descendants.
    const fn = () => { try { child.kill(sig); } catch {} };
    process.on(sig,fn); entries.push([sig,fn]);
  }
  return () => { for(const [s,h] of entries) process.off(s,h); };
}
async function launch(o) {
  process.exitCode=1;
  if (process.platform==='win32' && /\.(?:bat|cmd)$/i.test(o.command)) throw new Usage('use a native executable or node script; batch-file launching is not supported');
  const child=spawn(o.command,o.argv,{stdio:'inherit',shell:false});
  const stopRelay=relaySignals(child);
  let error;
  child.once('error',e=>{error=e;});
  const [code,signal]=await new Promise(resolve=>child.once('close',(c,s)=>resolve([c,s])));
  stopRelay();
  if(error) {
    const c=error.code;
    await write(process.stderr,'capsule-run: command could not start ('+(typeof c==='string'?c:'error')+')\n');
    process.exitCode=c==='ENOENT'?127:c==='EACCES'||c==='EPERM'||c==='ENOEXEC'?126:1;
  } else childExit(code,signal);
}
async function main(argv) {
  if(argv[0]==='setup') return require('../cli/lib/setup.cjs').setup(argv.slice(1));
  if(argv[0]==='view') return require('../cli/lib/file-view.cjs').view(argv.slice(1),preview);
  if(argv[0]==='find') return require('../cli/lib/receipt-find.cjs').find(argv.slice(1));
  const o=parse(argv);
  if (o.action==='help') return write(process.stdout,HELP);
  if (o.action==='run') return launch(o);
  const item=require(STORE).readCapture(o.state,o.id);
  return write(process.stdout,o.stream==='status' ? JSON.stringify({code:item.code,signal:item.signal})+'\n' : item[o.stream]);
}
if(require.main===module) {
  // Stream write callbacks handle errors; don't let a closed downstream pipe print
  // an unhandled Node stack or leave the direct child running.
  if(process.argv[2]!=='run') for(const s of [process.stdout,process.stderr]) s.on('error',e=>{process.exitCode=e.code==='EPIPE'?141:1;});
  main(process.argv.slice(2)).catch(e=>{
    if(e.code==='EPIPE'){process.exitCode=141;return;}
    process.exitCode=e instanceof Usage?2:1;
    const msg=e instanceof Usage||e.code==='ERR_CAPSULE_VIEW'||e.code==='ERR_CAPSULE_FIND'||e.code==='ERR_CAPSULE_SETUP'?e.message:'state or I/O unavailable; use a supported, private dedicated directory and a valid receipt';
    process.stderr.write('capsule-run: '+msg+'\n');
  });
}
module.exports={parse,preview};
