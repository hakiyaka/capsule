"use strict";

// Auth-free smoke audit for the public discovery surface. This is intentionally
// separate from the offline SEO contract so a local pass cannot masquerade as
// proof that GitHub Pages served the latest files.

const fs = require("node:fs");
const path = require("node:path");

const base = (process.env.CAPSULE_SITE_URL || "https://hakiyaka.github.io/capsule/").replace(/\/$/, "");
const timeoutMs = Math.max(1000, Number(process.env.CAPSULE_LIVE_TIMEOUT_MS) || 15000);
const attempts = Math.max(1, Number(process.env.CAPSULE_LIVE_ATTEMPTS) || 3);
const root = path.resolve(__dirname, "..");
const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const releaseVersion = String(packageJson.version || "").trim();
const releaseTag = `v${releaseVersion}`;
const releaseAsset = `capsule-${releaseVersion}-source.zip`;
const releaseArchiveUrl = `https://github.com/hakiyaka/capsule/releases/download/${releaseTag}/${releaseAsset}`;
const releaseChecksumUrl = `${releaseArchiveUrl}.sha256`;
const paths = [
  "/",
  "/guide/index.html",
  "/guide/codex-token-efficiency.html",
  "/guide/mcp-context-compression.html",
  "/guide/get-content-token-savings.html",
  "/guide/install-capsule.html",
  "/guide/portable-mcp-hosts.html",
  "/guide/codex-plugin-skills.html",
  "/guide/share-and-cite.html",
  "/guide/faq.html",
  "/guide/benchmarks-and-methodology.html",
  "/guide/github-discoverability.html",
  "/guide/web-search-token-savings.html",
  "/guide/terminal-output-token-savings.html",
  "/feed.xml",
  "/llms.txt",
  "/robots.txt",
  "/sitemap.xml",
  "/social-card.png",
  "/__capsule_live_missing__.html",
  releaseArchiveUrl,
  releaseChecksumUrl,
];
const headOnlyPaths = new Set(paths.filter((pathname) => /^https:\/\/github\.com\/hakiyaka\/capsule\/releases\/download\//i.test(pathname)));
const guidePaths = [
  "index.html",
  "codex-token-efficiency.html",
  "mcp-context-compression.html",
  "get-content-token-savings.html",
  "install-capsule.html",
  "portable-mcp-hosts.html",
  "codex-plugin-skills.html",
  "share-and-cite.html",
  "benchmarks-and-methodology.html",
  "github-discoverability.html",
  "web-search-token-savings.html",
  "terminal-output-token-savings.html",
  "faq.html",
].map((name) => `/guide/${name}`);
const failures = [];

async function get(pathname, method = "GET") {
  const url = /^https?:\/\//i.test(pathname) ? pathname : `${base}${pathname}`;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { method, redirect: "follow", signal: controller.signal, headers: { "user-agent": "capsule-live-surface-audit/1.0" } });
      const bytes = method === "HEAD"
        ? Buffer.alloc(Number(response.headers.get("content-length")) || 0)
        : Buffer.from(await response.arrayBuffer());
      return { pathname, url, method, status: response.status, content_type: response.headers.get("content-type") || "", bytes };
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * attempt, 3000)));
    } finally {
      clearTimeout(timer);
    }
  }
  return { pathname, url, error: String(lastError?.message || lastError || "request failed") };
}

function text(result) {
  return result?.bytes?.toString("utf8") || "";
}

function check(result, predicate, label) {
  if (!predicate(result)) failures.push(`${result.pathname}: ${label}`);
}

function checkPng(result) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  check(result, (value) => value.status === 200, "HTTP 200");
  check(result, (value) => /^image\/png\b/i.test(value.content_type), "PNG content type");
  check(result, (value) => value.bytes?.subarray(0, 8).equals(signature), "PNG signature");
  check(result, (value) => value.bytes?.length >= 24 && value.bytes.readUInt32BE(16) === 1200 && value.bytes.readUInt32BE(20) === 630, "1200x630 dimensions");
}

async function main() {
  const results = await Promise.all(paths.map((pathname) => get(pathname, headOnlyPaths.has(pathname) ? "HEAD" : "GET")));
  for (const result of results) {
    if (result.error) {
      failures.push(`${result.pathname}: ${result.error}`);
      continue;
    }
    if (result.pathname === "/social-card.png") {
      checkPng(result);
      continue;
    }
    if (result.pathname === "/__capsule_live_missing__.html") {
      check(result, (value) => value.status === 404, "HTTP 404");
      check(result, (value) => /name=["']robots["'][^>]+noindex/i.test(text(value)), "noindex metadata");
      continue;
    }
    check(result, (value) => value.status === 200, "HTTP 200");
    if (result.method !== "HEAD") check(result, (value) => value.bytes.length > 0, "non-empty body");
  }
  const byPath = Object.fromEntries(results.map((result) => [result.pathname, result]));
  const home = text(byPath["/"]); const guideIndex = text(byPath["/guide/index.html"]); const faq = text(byPath["/guide/faq.html"]); const discoverability = text(byPath["/guide/github-discoverability.html"]); const pluginSkills = text(byPath["/guide/codex-plugin-skills.html"]);
  const sitemap = text(byPath["/sitemap.xml"]); const robots = text(byPath["/robots.txt"]);
  const feed = text(byPath["/feed.xml"]); const llms = text(byPath["/llms.txt"]);
  check(byPath["/"], (value) => /<link\s+rel=["']canonical["']\s+href=["']https:\/\/hakiyaka\.github\.io\/capsule\/["']/i.test(text(value)), "canonical home");
  check(byPath["/"], () => /social-card\.png/i.test(home) && /summary_large_image/i.test(home), "PNG social metadata");
  check(byPath["/guide/index.html"], () => /CollectionPage/i.test(guideIndex) && /Capsule Guides/i.test(guideIndex) && /social-card\.png/i.test(guideIndex), "guide index metadata");
  check(byPath["/guide/faq.html"], () => /FAQPage/i.test(faq) && /social-card\.png/i.test(faq), "FAQ structured metadata");
  check(byPath["/guide/github-discoverability.html"], () => /GitHub Discoverability/i.test(discoverability) && /social-card\.png/i.test(discoverability), "discoverability guide metadata");
  check(byPath["/guide/codex-plugin-skills.html"], () => /Codex Plugin Skills/i.test(pluginSkills) && /social-card\.png/i.test(pluginSkills), "plugin skills guide metadata");
  check(byPath["/sitemap.xml"], () => /guide\/faq\.html/i.test(sitemap) && /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/i.test(sitemap), "FAQ and lastmod");
  check(byPath["/robots.txt"], () => /Sitemap:\s*https:\/\/hakiyaka\.github\.io\/capsule\/sitemap\.xml/i.test(robots), "sitemap directive");
  check(byPath["/feed.xml"], () => /guide\/faq\.html/i.test(feed), "FAQ RSS item");
  check(byPath["/feed.xml"], () => /<atom:link\s+href="https:\/\/hakiyaka\.github\.io\/capsule\/feed\.xml"\s+rel="self"/i.test(feed), "RSS self link");
  check(byPath["/feed.xml"], () => feed.includes(`releases/tag/${releaseTag}`), "release RSS item");
  check(byPath["/llms.txt"], () => /guide\/faq\.html/i.test(llms), "FAQ machine-readable link");
  check(byPath["/llms.txt"], () => /https:\/\/github\.com\/hakiyaka\/capsule\/discussions\/1/i.test(llms), "measurement discussion machine-readable link");
  check(byPath["/llms.txt"], () => /https:\/\/github\.com\/hakiyaka\/capsule\/blob\/main\/PRIVACY\.md/i.test(llms), "privacy policy machine-readable link");
  check(byPath["/llms.txt"], () => llms.includes(releaseArchiveUrl), "release archive machine-readable link");
  check(byPath["/llms.txt"], () => llms.includes(releaseChecksumUrl), "release checksum machine-readable link");
  for (const guidePath of guidePaths) {
    const escaped = guidePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    check(byPath["/sitemap.xml"], () => new RegExp(`<loc>https:\/\/hakiyaka\\.github\\.io\/capsule${escaped}<\\/loc>`, "i").test(sitemap), `${guidePath}: live sitemap URL`);
    check(byPath["/feed.xml"], () => new RegExp(`<guid\\s+isPermaLink="true">https:\/\/hakiyaka\\.github\\.io\/capsule${escaped}<\\/guid>`, "i").test(feed), `${guidePath}: live RSS URL`);
    check(byPath["/llms.txt"], () => llms.includes(`https://hakiyaka.github.io/capsule${guidePath}`), `${guidePath}: live machine-readable URL`);
  }
  if (/example\.com|localhost|127\.0\.0\.1/i.test(results.map(text).join("\n"))) failures.push("placeholder host");
  const report = {
    audit: "live-surface-smoke",
    base,
    measured_at: new Date().toISOString(),
    attempts,
    timeout_ms: timeoutMs,
    results: results.map((result) => ({ pathname: result.pathname, method: result.method ?? "GET", status: result.status ?? null, content_type: result.content_type ?? null, bytes: result.bytes?.length ?? 0, error: result.error ?? null })),
    failures,
    passed: failures.length === 0,
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (failures.length) process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`live surface smoke failed: ${error.message}\n`);
  process.exitCode = 1;
});
