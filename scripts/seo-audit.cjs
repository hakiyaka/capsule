"use strict";

// Offline contract audit for the public GitHub Pages surface. This validates
// the signals we control without pretending to measure Google's index/rank.

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const site = path.join(root, "docs");
const canonical = "https://hakiyaka.github.io/capsule/";
const socialImage = `${canonical}social-card.png`;
const failures = [];
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const releaseVersion = String(packageJson.version || "").trim();
const releaseTag = `v${releaseVersion}`;
const releaseAsset = `capsule-${releaseVersion}-source.zip`;

function read(name) {
  const file = path.join(site, name);
  if (!fs.existsSync(file)) {
    failures.push(`missing ${name}`);
    return "";
  }
  return fs.readFileSync(file, "utf8");
}

function readRoot(name) {
  const file = path.join(root, name);
  if (!fs.existsSync(file)) {
    failures.push(`missing root ${name}`);
    return "";
  }
  return fs.readFileSync(file, "utf8");
}

function readBinary(name) {
  const file = path.join(site, name);
  if (!fs.existsSync(file)) {
    failures.push(`missing ${name}`);
    return null;
  }
  return fs.readFileSync(file);
}

function requireMatch(text, expression, label) {
  if (!expression.test(text)) failures.push(label);
}

const html = read("index.html");
const robots = read("robots.txt");
const sitemap = read("sitemap.xml");
const socialCard = read("social-card.svg");
const socialCardPng = readBinary("social-card.png");
const quickDemo = read("quick-demo.svg");
const feed = read("feed.xml");
const llms = read("llms.txt");
const notFound = read("404.html");
const readme = readRoot("README.md");
const installGuide = read("guide/install-capsule.html");
const shareGuide = read("guide/share-and-cite.html");
const mcpGuide = read("guide/mcp-context-compression.html");
const guides = [
  "guide/index.html",
  "guide/codex-token-efficiency.html",
  "guide/mcp-context-compression.html",
  "guide/get-content-token-savings.html",
  "guide/install-capsule.html",
  "guide/portable-mcp-hosts.html",
  "guide/codex-plugin-skills.html",
  "guide/share-and-cite.html",
  "guide/benchmarks-and-methodology.html",
  "guide/github-discoverability.html",
  "guide/web-search-token-savings.html",
  "guide/terminal-output-token-savings.html",
  "guide/faq.html",
];
requireMatch(socialCard, /^\s*<svg\b[^>]*width="1200"[^>]*height="630"/i, "social card asset");
if (socialCardPng) {
  const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (socialCardPng.length < 24 || !socialCardPng.subarray(0, 8).equals(pngSignature)) {
    failures.push("social card PNG signature");
  } else if (socialCardPng.readUInt32BE(16) !== 1200 || socialCardPng.readUInt32BE(20) !== 630) {
    failures.push("social card PNG dimensions");
  }
}
requireMatch(quickDemo, /^\s*<svg\b[^>]*width="1200"[^>]*height="560"/i, "quick demo asset");
requireMatch(feed, /<rss\b[^>]*version="2\.0"/i, "RSS version");
requireMatch(feed, new RegExp(`<link>${escapeRegExp(canonical)}</link>`, "i"), "RSS canonical link");
requireMatch(feed, new RegExp(`<atom:link\\s+href="${escapeRegExp(canonical)}feed\\.xml"\\s+rel="self"`, "i"), "RSS self link");
requireMatch(feed, /<item>[\s\S]*<guid\s+isPermaLink="true">https:\/\/hakiyaka\.github\.io\/capsule\/guide\//i, "RSS item");
const feedItems = [...feed.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map((match) => match[1]);
const feedDates = feedItems.map((item) => Date.parse((item.match(/<pubDate>([^<]+)<\/pubDate>/i) || [])[1] || ""));
if (!feedDates.length || feedDates.some((date) => !Number.isFinite(date))) {
  failures.push("RSS publication dates");
} else if (feedDates.some((date, index) => index > 0 && date > feedDates[index - 1])) {
  failures.push("RSS items are not newest-first");
}
const lastBuildDate = Date.parse((feed.match(/<lastBuildDate>([^<]+)<\/lastBuildDate>/i) || [])[1] || "");
if (!Number.isFinite(lastBuildDate) || (feedDates.length && lastBuildDate < Math.max(...feedDates))) {
  failures.push("RSS lastBuildDate is older than an item");
}
requireMatch(llms, /^# Capsule\b/m, "machine-readable summary heading");
requireMatch(llms, new RegExp(escapeRegExp("https://github.com/hakiyaka/capsule"), "i"), "machine-readable repository link");
requireMatch(llms, new RegExp(escapeRegExp("https://hakiyaka.github.io/capsule/"), "i"), "machine-readable site link");
requireMatch(llms, /https:\/\/github\.com\/hakiyaka\/capsule\/discussions\/1/i, "machine-readable measurement discussion");
requireMatch(llms, /https:\/\/github\.com\/hakiyaka\/capsule\/blob\/main\/PRIVACY\.md/i, "machine-readable privacy policy");
requireMatch(llms, new RegExp(`releases/download/${escapeRegExp(releaseTag)}/${escapeRegExp(releaseAsset)}`, "i"), "machine-readable release archive");
requireMatch(llms, new RegExp(`releases/download/${escapeRegExp(releaseTag)}/${escapeRegExp(releaseAsset)}\\.sha256`, "i"), "machine-readable release checksum");
requireMatch(readme, new RegExp(`releases/tag/${escapeRegExp(releaseTag)}`, "i"), "README active release tag");
requireMatch(readme, new RegExp(`releases/download/${escapeRegExp(releaseTag)}/${escapeRegExp(releaseAsset)}\\.sha256`, "i"), "README active release checksum");
requireMatch(installGuide, new RegExp(`releases/tag/${escapeRegExp(releaseTag)}`, "i"), "install guide active release tag");
requireMatch(installGuide, new RegExp(`releases/download/${escapeRegExp(releaseTag)}/${escapeRegExp(releaseAsset)}\\.sha256`, "i"), "install guide active release checksum");
requireMatch(shareGuide, new RegExp(`releases/tag/${escapeRegExp(releaseTag)}`, "i"), "share guide active release tag");
requireMatch(mcpGuide, new RegExp(`\\"version\\":\\"${escapeRegExp(releaseVersion)}\\+codex\\.BUILD\\"`, "i"), "MCP guide active plugin version");
requireMatch(feed, new RegExp(`<title>Capsule ${escapeRegExp(releaseVersion)} released</title>[\\s\\S]*?<link>https://github\\.com/hakiyaka/capsule/releases/tag/${escapeRegExp(releaseTag)}</link>`, "i"), "RSS active release item");
requireMatch(html, /<title>[^<]{20,160}<\/title>/i, "descriptive title");
requireMatch(html, /<meta\s+name=["']description["'][^>]+content="[^"]{80,220}"/i, "meta description");
requireMatch(html, new RegExp(`<link\\s+rel=["']canonical["'][^>]+href=["']${canonical.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} ["']`, "i"), "canonical URL");
requireMatch(html, /property=["']og:title["']/i, "Open Graph title");
// Keep the canonical check independent of attribute ordering/whitespace.
if (html.includes(`href="${canonical}"`)) {
  const canonicalFailure = failures.indexOf("canonical URL");
  if (canonicalFailure >= 0) failures.splice(canonicalFailure, 1);
}
requireMatch(html, /property=["']og:description["']/i, "Open Graph description");
requireMatch(html, new RegExp(`<meta\\s+property=["']og:image["'][^>]+content=["']${escapeRegExp(socialImage)}["']`, "i"), "Open Graph image");
requireMatch(html, /property=["']og:image:type["'][^>]+content=["']image\/png["']/i, "Open Graph image type");
requireMatch(html, new RegExp(`<meta\\s+name=["']twitter:image["'][^>]+content=["']${escapeRegExp(socialImage)}["']`, "i"), "Twitter image");
requireMatch(html, /name=["']twitter:card["'][^>]+content=["']summary_large_image["']/i, "Twitter card");
requireMatch(html, /name=["']twitter:image:alt["']/i, "Twitter image alt");
requireMatch(html, /<h1\b[^>]*>[^<]+<\/h1>/i, "visible H1");
requireMatch(html, /href=["']https:\/\/github\.com\/hakiyaka\/capsule(?:\/|["'])/i, "repository link");
requireMatch(html, /application\/ld\+json/i, "JSON-LD block");
requireMatch(html, /"url"\s*:\s*"https:\/\/github\.com\/hakiyaka\/capsule"/i, "SoftwareSourceCode URL");
requireMatch(html, new RegExp(`"version"\\s*:\\s*"${escapeRegExp(releaseVersion)}"`, "i"), "SoftwareSourceCode version");
requireMatch(html, /"keywords"\s*:\s*\[[^\]]*context-compression[^\]]*\]/i, "SoftwareSourceCode keywords");
requireMatch(html, /"sameAs"\s*:\s*\[[^\]]*github\.com\/hakiyaka\/capsule[^\]]*\]/i, "SoftwareSourceCode sameAs");
requireMatch(robots, /User-agent:\s*\*/i, "robots user agent");
requireMatch(robots, /Allow:\s*\//i, "robots allow");
requireMatch(robots, new RegExp(`Sitemap:\\s*${canonical}sitemap\\.xml`, "i"), "robots sitemap");
requireMatch(notFound, /<meta\s+name=["']robots["'][^>]+content=["'][^"']*noindex/i, "404 noindex");
requireMatch(sitemap, new RegExp(`<loc>${canonical.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}<\\/loc>`, "i"), "sitemap canonical URL");
requireMatch(sitemap, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/i, "sitemap lastmod");
if (/localhost|127\.0\.0\.1|example\.com/i.test(`${html}\n${robots}\n${sitemap}`)) failures.push("placeholder host");

let jsonLdBlocks = 0;
for (const block of html.matchAll(/<script\s+type=["']application\/ld\+json["']>([\s\S]*?)<\/script>/gi)) {
  try {
    const parsed = JSON.parse(block[1]);
    const graph = parsed?.["@graph"] || parsed;
    const types = Array.isArray(graph) ? graph.map((item) => item?.["@type"]) : [graph?.["@type"]];
    if (!types.flat().some((type) => ["WebSite", "SoftwareSourceCode"].includes(type))) failures.push("JSON-LD type");
    jsonLdBlocks += 1;
  } catch {
    failures.push("invalid JSON-LD");
  }
}
if (jsonLdBlocks === 0) failures.push("missing parseable JSON-LD");

function hasBreadcrumbList(page, expected) {
  for (const block of page.matchAll(/<script\s+type=["']application\/ld\+json["']>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(block[1]);
      if (parsed?.["@type"] !== "BreadcrumbList" || !Array.isArray(parsed.itemListElement)) continue;
      const items = parsed.itemListElement;
      const home = items.find((item) => item?.position === 1);
      const leaf = items.find((item) => item?.position === 2);
      if (home?.["@type"] === "ListItem" && home.item === canonical &&
          leaf?.["@type"] === "ListItem" && leaf.item === expected) return true;
    } catch {
      // The page-level JSON-LD checks below report malformed structured data.
    }
  }
  return false;
}

for (const relative of guides) {
  const page = read(relative);
  const expected = canonical + relative;
  requireMatch(page, /<title>[^<]{20,180}<\/title>/i, `${relative}: title`);
  requireMatch(page, /<meta\s+name=["']description["'][^>]+content="[^"]{80,240}"/i, `${relative}: meta description`);
  if (!page.includes(`href="${expected}"`)) failures.push(`${relative}: canonical URL`);
  requireMatch(page, /property=["']og:title["']/i, `${relative}: Open Graph title`);
  requireMatch(page, /property=["']og:description["']/i, `${relative}: Open Graph description`);
  requireMatch(page, new RegExp(`<meta\\s+property=["']og:image["'][^>]+content=["']${escapeRegExp(socialImage)}["']`, "i"), `${relative}: Open Graph image`);
  requireMatch(page, /property=["']og:image:type["'][^>]+content=["']image\/png["']/i, `${relative}: Open Graph image type`);
  requireMatch(page, new RegExp(`<meta\\s+name=["']twitter:image["'][^>]+content=["']${escapeRegExp(socialImage)}["']`, "i"), `${relative}: Twitter image`);
  requireMatch(page, /name=["']twitter:card["'][^>]+content=["']summary_large_image["']/i, `${relative}: Twitter card`);
  requireMatch(page, /name=["']twitter:title["']/i, `${relative}: Twitter title`);
  requireMatch(page, /name=["']twitter:description["']/i, `${relative}: Twitter description`);
  requireMatch(page, /name=["']twitter:url["']/i, `${relative}: Twitter URL`);
  requireMatch(page, /name=["']twitter:image:alt["']/i, `${relative}: Twitter image alt`);
  requireMatch(page, /rel=["']alternate["'][^>]+type=["']application\/rss\+xml["'][^>]+href=["']\.\.\/feed\.xml["']/i, `${relative}: RSS alternate`);
  requireMatch(page, /<h1\b[^>]*>[^<]+<\/h1>/i, `${relative}: visible H1`);
  requireMatch(page, /application\/ld\+json/i, `${relative}: JSON-LD block`);
  if (!/"@type"\s*:\s*"(?:CollectionPage|WebPage|HowTo|FAQPage)"/i.test(page)) failures.push(`${relative}: JSON-LD type`);
  if (!hasBreadcrumbList(page, expected)) failures.push(`${relative}: BreadcrumbList`);
  if (!sitemap.includes(`<loc>${expected}</loc>`)) failures.push(`${relative}: sitemap URL`);
  if (!feed.includes(`<guid isPermaLink="true">${expected}</guid>`)) failures.push(`${relative}: RSS URL`);
  if (!llms.includes(expected)) failures.push(`${relative}: machine-readable URL`);
  const sitemapBlock = new RegExp(`<url>[\\s\\S]*?<loc>${escapeRegExp(expected)}</loc>[\\s\\S]*?<lastmod>\\d{4}-\\d{2}-\\d{2}</lastmod>[\\s\\S]*?</url>`, "i");
  if (!sitemapBlock.test(sitemap)) failures.push(`${relative}: sitemap lastmod`);
}

const report = {
  audit: "seo",
  canonical,
  files: ["docs/index.html", ...guides.map((file) => `docs/${file}`), "docs/robots.txt", "docs/sitemap.xml", "docs/feed.xml", "docs/llms.txt", "docs/404.html", "docs/social-card.svg", "docs/social-card.png", "docs/quick-demo.svg"],
  json_ld_blocks: jsonLdBlocks,
  failures,
  passed: failures.length === 0,
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (failures.length) process.exitCode = 1;
