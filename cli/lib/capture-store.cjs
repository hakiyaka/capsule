'use strict';
// Explicit, local Linux state. This module never uses HOME, looks at a shell
// history, follows an input symlink or invokes a command. It is not an ACL
// between processes running as the same OS user. See the preparation notes.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomBytes, createHash } = require('node:crypto');
const C = fs.constants;
const MAX_BYTES = 64 * 1024;
const MAX_ENTRIES = 16;
const MARK = '.capsule-cli-format-v1'; // atomic zero-length format marker
const MAGIC = Buffer.from('CPSCAP1\0', 'ascii');
const MAX_HEADER = 256;
const HEX = '0123456789abcdef';
const proc = fd => `/proc/self/fd/${fd}`;
const child = (fd, fixed) => `${proc(fd)}/${fixed}`;
const OWNER = () => process.getuid();
class StateError extends Error {
  constructor(code, message) { super(message); this.name = 'CapsuleStateError'; this.code = code; }
}
const refuse = (code, message) => { throw new StateError(code, message); };
const unsafe = () => refuse('ERR_CAPSULE_STATE_UNSAFE', 'Use a dedicated, user-owned 0700 state directory under trusted non-symlink ancestors.');
const unavailable = () => refuse('ERR_CAPSULE_STATE_UNAVAILABLE', 'Receipt state is unavailable; Linux with a readable procfs and a private directory is required.');
const badData = () => refuse('ERR_CAPSULE_CAPTURE_INVALID', 'Capture is invalid or exceeds the byte limit.');
const missing = () => refuse('ERR_CAPSULE_CAPTURE_MISSING', 'Receipt is unavailable in this state directory.');
function host() {
  if (process.platform !== 'linux' || typeof process.getuid !== 'function' ||
      !C.O_DIRECTORY || !C.O_NOFOLLOW || !C.O_NONBLOCK) unavailable();
}
function checked(fn) {
  try { host(); return fn(); } catch (e) { if (e instanceof StateError) throw e; unavailable(); }
}
function trustDir(st, leaf) {
  if (!st.isDirectory()) unsafe();
  if (leaf) {
    if (st.uid !== OWNER() || (st.mode & 0o7777) !== 0o700) unsafe();
  } else {
    // A sticky root/user-owned public parent (e.g. /tmp) protects the name of a
    // child that we own. Every opened component is separately ownership checked.
    if (st.uid !== 0 && st.uid !== OWNER()) unsafe();
    if ((st.mode & 0o022) !== 0 && (st.mode & 0o1000) === 0) unsafe();
  }
}
function openDir(name, leaf) {
  const fd = fs.openSync(name, C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW);
  try { trustDir(fs.fstatSync(fd), leaf); return fd; } catch (e) { fs.closeSync(fd); throw e; }
}
function openRoot(stateDir, create) {
  if (typeof stateDir !== 'string' || !stateDir || stateDir.includes('\0') || stateDir.split('/').includes('..') || !path.basename(stateDir).replace(/^\.+$/, '')) unsafe();
  const parts = path.resolve(stateDir).split('/').filter(Boolean);
  if (!parts.length) unsafe();
  let fd = openDir('/', false);
  try {
    const actual = fs.fstatSync(fd), byProc = fs.statSync(proc(fd));
    if (actual.dev !== byProc.dev || actual.ino !== byProc.ino) unavailable();
    for (let i = 0; i < parts.length; i++) {
      const leaf = i === parts.length - 1;
      const name = child(fd, parts[i]);
      if (leaf && create === true) try { fs.mkdirSync(name, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
      let next;
      try { next = openDir(name, leaf); }
      catch (e) {
        if (leaf && create === 'preflight' && e.code === 'ENOENT') {
          fs.accessSync(proc(fd), C.W_OK | C.X_OK); fs.closeSync(fd); return null;
        }
        throw e;
      }
      fs.closeSync(fd); fd = next;
    }
    return fd;
  } catch (e) { fs.closeSync(fd); throw e; }
}
function ownedFile(fd, maxSize) {
  const s = fs.fstatSync(fd);
  if (!s.isFile() || s.uid !== OWNER() || s.nlink !== 1 || (s.mode & 0o7777) !== 0o600 || s.size > maxSize) unsafe();
  return s;
}
function verifyMarker(root, create) {
  let hasMarker = false, haveOther = false, seen = 0;
  const dir = fs.opendirSync(proc(root));
  try { let e;
    while ((e = dir.readSync()) !== null) {
      if (++seen > MAX_ENTRIES + 1) unsafe();
      if (e.name === MARK) { if (!e.isFile()) unsafe(); hasMarker = true; }
      else if (/^s[0-9a-f]$/.test(e.name) && e.isDirectory()) { haveOther = true; trustDir(fs.lstatSync(child(root, e.name)), true); }
      else unsafe();
    }
  } finally { dir.closeSync(); }
  if (!hasMarker && create === false) missing();
  if (!hasMarker && !haveOther && create === 'preflight') {
    fs.accessSync(proc(root), C.W_OK | C.X_OK); return; // do not initialize empty state
  }
  const marker = child(root, MARK);
  if (!hasMarker && create === true && !haveOther) {
    try {
      const fd = fs.openSync(marker, C.O_WRONLY | C.O_NOFOLLOW | C.O_CREAT | C.O_EXCL, 0o600);
      fs.closeSync(fd);
    } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  // If another writer initialized during enumeration, its marker already exists.
  let markFd;
  try { markFd = fs.openSync(marker, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK); }
  catch (e) { if (e.code === 'ENOENT') unsafe(); throw e; }
  try { ownedFile(markFd, 0); } finally { fs.closeSync(markFd); }
}
function withState(stateDir, create, action) {
  return checked(() => {
    let root;
    try { root = openRoot(stateDir, create); }
    catch (e) { if (create === false && e.code === 'ENOENT') missing(); throw e; }
    if (root === null) return true; // validated parent of a not-yet-created leaf
    try { verifyMarker(root, create); return action(root); } finally { fs.closeSync(root); }
  });
}
function validateStateDir(stateDir) { return withState(stateDir, 'preflight', () => true); }
function goodStatus(code, sig) {
  return (Number.isInteger(code) && code >= 0 && code <= 0x7fffffff && sig === null) ||
    (code === null && typeof sig === 'string' && Object.prototype.hasOwnProperty.call(os.constants.signals, sig));
}
function digest(body) { return createHash('sha256').update(body).digest(); }
function pack(id, { stdout, stderr, code, signal }) {
  const meta = Buffer.from(JSON.stringify([id, stdout.length, stderr.length, code, signal]), 'ascii');
  const len = Buffer.alloc(2); len.writeUInt16BE(meta.length);
  const body = Buffer.concat([MAGIC, len, meta, stdout, stderr]);
  return Buffer.concat([body, digest(body)]);
}
function saveCapture(stateDir, capture) {
  if (!capture || !Buffer.isBuffer(capture.stdout) || !Buffer.isBuffer(capture.stderr) ||
      capture.stdout.length + capture.stderr.length > MAX_BYTES || !goodStatus(capture.code, capture.signal)) badData();
  return withState(stateDir, true, root => {
    const buf = randomBytes(16).toString('hex'), start = parseInt(buf[0], 16);
    for (let i = 0; i < MAX_ENTRIES; i++) {
      const nibble = HEX[(start + i) % MAX_ENTRIES], id = nibble + buf.slice(1);
      const slotName = child(root, 's' + nibble);
      try { fs.mkdirSync(slotName, { mode: 0o700 }); }
      catch (e) { if (e.code === 'EEXIST') continue; throw e; }
      const slot = openDir(slotName, true);
      try {
        const tmp = child(slot, 'pending');
        const fd = fs.openSync(tmp, C.O_WRONLY | C.O_NOFOLLOW | C.O_CREAT | C.O_EXCL, 0o600);
        try { fs.writeFileSync(fd, pack(id, capture)); fs.fsyncSync(fd); }
        finally { fs.closeSync(fd); }
        // slot mkdir is the exclusive reservation. Never recycle/evict it; reads
        // see either no 'capture' or the completely written stable file.
        fs.renameSync(tmp, child(slot, 'capture'));
        fs.fsyncSync(slot); fs.fsyncSync(root);
        return id;
      } finally { fs.closeSync(slot); }
    }
    refuse('ERR_CAPSULE_STATE_FULL', 'Receipt state is full; use a fresh private directory.');
  });
}
function readRecord(fd, id) {
  const max = MAGIC.length + 2 + MAX_HEADER + MAX_BYTES + 32;
  const stat = ownedFile(fd, max);
  if (stat.size < MAGIC.length + 2 + 32) missing();
  const b = Buffer.alloc(stat.size);
  for (let n = 0; n < b.length;) { const k = fs.readSync(fd, b, n, b.length - n, n); if (!k) missing(); n += k; }
  const h = MAGIC.length + 2, end = b.length - 32, metaN = b.readUInt16BE(MAGIC.length);
  if (fs.fstatSync(fd).size !== b.length || !MAGIC.equals(b.subarray(0, MAGIC.length)) ||
      metaN > MAX_HEADER || h + metaN > end || !digest(b.subarray(0, end)).equals(b.subarray(end))) missing();
  let rec; try { rec = JSON.parse(b.subarray(h, h + metaN).toString('utf8')); } catch { missing(); }
  if (!Array.isArray(rec) || rec.length !== 5 || rec[0] !== id) missing();
  const [, a, s, code, signal] = rec;
  if (!Number.isInteger(a) || !Number.isInteger(s) || a < 0 || s < 0 || a+s > MAX_BYTES || h+metaN+a+s !== end || !goodStatus(code, signal)) missing();
  return { stdout: Buffer.from(b.subarray(h + metaN, h + metaN + a)), stderr: Buffer.from(b.subarray(h + metaN + a, end)), code, signal };
}
function readCapture(stateDir, receipt) {
  if (typeof receipt !== 'string' || !/^[0-9a-f]{32}$/.test(receipt)) missing();
  return withState(stateDir, false, root => {
    let slot, record;
    try {
      slot = openDir(child(root, 's' + receipt[0]), true);
      record = fs.openSync(child(slot, 'capture'), C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK);
      return readRecord(record, receipt);
    } catch (e) { if (e.code === 'ENOENT') missing(); throw e; }
    finally { if (record !== undefined) fs.closeSync(record); if (slot !== undefined) fs.closeSync(slot); }
  });
}
module.exports = { validateStateDir, saveCapture, readCapture, MAX_BYTES, MAX_ENTRIES };
