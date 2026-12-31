"use strict";

// macOS's stock root-owned /var and /tmp spellings are special: its public
// temp APIs can return paths under those system aliases. Do NOT canonicalize
// caller-provided links generally. Normalize only an independently verified
// stock alias prefix, before the edit pipeline checks lexical containment and
// the complete remainder of the path for unexpected links.
const fs = require("node:fs");
const path = require("node:path");

function normalizeDarwinEditPath(value, platform = process.platform, io = fs) {
  if (platform !== "darwin") return value;
  const prefix = ["/var", "/tmp"].find(p => value === p || value.startsWith(p + "/"));
  if (!prefix) return value;
  const canonical = "/private" + prefix;
  try {
    const root = io.lstatSync("/");
    const privateDir = io.lstatSync("/private");
    const link = io.lstatSync(prefix);
    const destination = io.lstatSync(canonical);
    const followed = io.statSync(prefix);
    const trustedDirectory = (st, stickyAllowed = false) =>
      st.isDirectory() && !st.isSymbolicLink() && st.uid === 0 &&
      ((st.mode & 0o022) === 0 || (stickyAllowed && (st.mode & 0o1000) !== 0));
    const spelling = path.posix.resolve("/", io.readlinkSync(prefix));
    if (!trustedDirectory(root) || !trustedDirectory(privateDir) ||
        !link.isSymbolicLink() || link.uid !== 0 ||
        spelling !== canonical || io.realpathSync(prefix) !== canonical ||
        io.realpathSync(canonical) !== canonical ||
        !trustedDirectory(destination, prefix === "/tmp") ||
        !followed.isDirectory() || followed.dev !== destination.dev || followed.ino !== destination.ino) {
      return value;
    }
    return canonical + value.slice(prefix.length);
  } catch {
    // Alias absent or unverified. The existing strict canonical check remains
    // authoritative and refuses an actual alternate parent spelling.
    return value;
  }
}
module.exports = { normalizeDarwinEditPath };
