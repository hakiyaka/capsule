"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");

const repository = "hakiyaka/capsule";
const latest = "https://api.github.com/repos/" + repository + "/releases/latest";
const MB = 1024 * 1024;

function version(value) {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(value)) {
    throw new Error("Expected a stable MAJOR.MINOR.PATCH version");
  }
  return value;
}

function newer(candidate, installed) {
  const a = version(candidate).split(".").map(Number);
  const b = version(installed).split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

async function download(url, limit) {
  const signal = AbortSignal.timeout(90000);
  for (let redirects = 0; redirects <= 4; redirects++) {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port ||
        !["github.com", "api.github.com", "release-assets.githubusercontent.com",
          "objects.githubusercontent.com", "github-releases.githubusercontent.com"].includes(parsed.hostname)) {
      throw new Error("Unexpected release URL");
    }
    const res = await fetch(parsed, {
      signal, redirect: "manual", headers: { "User-Agent": "Capsule-Release-Updater" },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.has("location")) {
      await res.body?.cancel();
      url = new URL(res.headers.get("location"), parsed).href;
      continue;
    }
    if (!res.ok || !res.body || Number(res.headers.get("content-length")) > limit) {
      await res.body?.cancel();
      throw new Error("Release download failed or too large (HTTP " + res.status + ")");
    }
    const chunks = [];
    let size = 0;
    for await (const bytes of res.body) {
      size += bytes.length;
      if (size > limit) throw new Error("Release download exceeds size limit");
      chunks.push(bytes);
    }
    return Buffer.concat(chunks);
  }
  throw new Error("Too many release redirects");
}

async function readLatest() {
  return JSON.parse((await download(latest, 2 * MB)).toString("utf8"));
}

function releaseVersion(release) {
  if (release?.draft !== false || release.prerelease !== false || !release.tag_name?.startsWith("v")) {
    throw new Error("Ignoring non-stable GitHub release");
  }
  return version(release.tag_name.slice(1));
}

function verifyProvenance(archive, tag, execute = execFileSync) {
  execute("gh", ["attestation", "verify", archive, "--bundle", archive + ".sigstore.json",
    "--repo", repository, "--signer-workflow", repository + "/.github/workflows/release.yml",
    "--source-ref", "refs/tags/" + tag, "--deny-self-hosted-runners"],
  { timeout: 90000, windowsHide: true, stdio: "pipe", env: { ...process.env, GH_HOST: "github.com", GH_PROMPT_DISABLED: "1" } });
}

function extract(archive, dir, prefix) {
  const win = process.platform === "win32";
  const options = { cwd: dir, encoding: "utf8", windowsHide: true, stdio: "pipe", timeout: 60000 };
  const bin = win ? "tar.exe" : "unzip";
  const listing = execFileSync(bin, win ? ["-tf", archive] : ["-Z1", archive], options);
  const files = listing.trimEnd().split(/\r?\n/);
  if (!files.length || files.length > 20000 || files.some(name =>
    !name.startsWith(prefix + "/") || /[\\:\x00-\x1f]/.test(name) || name.split("/").includes(".."))) {
    throw new Error("Invalid archive paths");
  }
  execFileSync(bin, win ? ["-xf", archive] : ["-q", archive], options);
  return path.join(dir, prefix);
}

async function stageRelease(release, dir, { get = download, attest = verifyProvenance, unpack = extract } = {}) {
  const v = releaseVersion(release);
  const prefix = "capsule-" + v;
  const name = prefix + "-source.zip";
  const archive = path.join(dir, name);
  const url = "https://github.com/" + repository + "/releases/download/v" + v + "/";
  for (const [suffix, limit] of [[".sigstore.json", 2 * MB], [".sha256", 1024], ["", 32 * MB]]) {
    const file = name + suffix;
    const assets = release.assets?.filter(a => a.name === file);
    if (assets?.length !== 1 || assets[0].browser_download_url !== url + file ||
        assets[0].state !== "uploaded" || !(assets[0].size > 0 && assets[0].size <= limit)) {
      throw new Error("Missing or invalid release asset: " + file);
    }
    const bytes = await get(url + file, limit);
    if (bytes.length !== assets[0].size) throw new Error("Incomplete download: " + file);
    fs.writeFileSync(archive + suffix, bytes, { flag: "wx", mode: 0o600 });
  }
  const sum = createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
  if (fs.readFileSync(archive + ".sha256", "utf8").trim() !== sum + "  " + name) {
    throw new Error("Release SHA-256 mismatch");
  }
  // The checksum alone is insufficient. Never extract before provenance verification.
  await attest(archive, release.tag_name);
  const source = unpack(archive, dir, prefix);
  const pkg = JSON.parse(fs.readFileSync(path.join(source, "package.json"), "utf8"));
  if (pkg.name !== "capsule" || pkg.version !== v) throw new Error("Release package and tag differ");
  return source;
}

module.exports = { readLatest, newer, releaseVersion, stageRelease, verifyProvenance, version };
