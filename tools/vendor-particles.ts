// Copies the WebGPU build of Particle HIVE (https://github.com/0ffz/particle-hive, MIT License)
// into public/particles/app/, where public/particles/index.html embeds it under the MolAstria header.
// Usage:
//   deno run --allow-read --allow-write tools/vendor-particles.ts [dist-dir] [repo-dir]
//   node tools/vendor-particles.ts --in-place
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const inPlace = args.includes("--in-place");
const distDir = inPlace ? `${repo}public/particles/app` : (args[0] ?? "/tmp/particle-hive-web");
const srcRepo = args[1] ?? "/tmp/particle-hive";
const out = `${repo}public/particles/app`;

function exists(path: string): boolean {
  return existsSync(path);
}

if (!exists(`${distDir}/index.html`) || !exists(`${distDir}/particles-demo.js`)) {
  throw new Error(`${distDir}: missing built index.html or particles-demo.js`);
}
const licenseSrc = inPlace ? `${out}/LICENSE` : `${srcRepo}/LICENSE`;
if (!exists(licenseSrc)) {
  throw new Error(`${licenseSrc}: missing MIT LICENSE in source repo`);
}

function readGitCommit(repoDir: string): string {
  try {
    const head = readFileSync(`${repoDir}/.git/HEAD`, "utf8").trim();
    if (!head.startsWith("ref: ")) return head.slice(0, 7);
    const ref = head.slice(5).trim();
    const refPath = `${repoDir}/.git/${ref}`;
    if (exists(refPath)) return readFileSync(refPath, "utf8").trim().slice(0, 7);
    const packed = `${repoDir}/.git/packed-refs`;
    if (exists(packed)) {
      for (const line of readFileSync(packed, "utf8").split("\n")) {
        if (!line || line.startsWith("#") || line.startsWith("^")) continue;
        const [sha, name] = line.trim().split(/\s+/);
        if (name === ref && sha) return sha.slice(0, 7);
      }
    }
  } catch {
    // Source directory may not be a git checkout.
  }
  return "";
}

function copyFiltered(srcDir: string, dstDir: string) {
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name.startsWith("._") || entry.name.endsWith(".map")) continue;
    const src = `${srcDir}/${entry.name}`;
    const dst = `${dstDir}/${entry.name}`;
    if (entry.isDirectory()) copyFiltered(src, dst);
    else if (entry.isFile()) copyFileSync(src, dst);
  }
}

if (!inPlace) {
  if (exists(out)) rmSync(out, { recursive: true, force: true });
  copyFiltered(distDir, out);
}

const commit = inPlace
  ? ((/commit ([0-9a-f]{7,})/i.exec(readFileSync(`${out}/index.html`, "utf8")) || [])[1] ?? "")
  : readGitCommit(srcRepo);
const indexPath = `${out}/index.html`;
let html = readFileSync(indexPath, "utf8");
if (!html.includes('name="robots"')) {
  html = html.replace(
    "<head>",
    `<head>\n    <meta name="robots" content="noindex">\n    <!-- Particle HIVE (https://github.com/0ffz/particle-hive, MIT License, commit ${commit || "unknown"}), vendored by tools/vendor-particles.ts -->`,
  );
}
// WCAG 2.2 SC 1.1.1 (Non-text Content) & SC 2.4.11 (Focus Not Obscured):
// expose accessible role/label and keep #glCanvas inert & unfocusable while #status-overlay is visible.
html = html.replace(
  /<canvas\s+id="glCanvas"(?![^>]*\brole=)([^>]*)>/i,
  '<canvas id="glCanvas" role="img" aria-label="Particle HIVE WebGPU particle force-field simulation canvas"$1>',
);
html = html.replace(
  /<canvas\s+id="glCanvas"([^>]*)>/i,
  (_match, attrs: string) => {
    let next = attrs.replace(/\btabindex="[^"]*"/i, 'tabindex="-1"');
    if (!/\btabindex=/i.test(next)) next += ' tabindex="-1"';
    if (!/\binert\b/i.test(next)) next += " inert";
    return `<canvas id="glCanvas"${next}>`;
  },
);
if (!/<canvas\s+[^>]*id="glCanvas"[^>]*role="img"[^>]*aria-label="[^"]+"/i.test(html)) {
  throw new Error(`${indexPath}: missing required role="img" and aria-label on #glCanvas`);
}
if (!/<canvas\s+[^>]*id="glCanvas"[^>]*\btabindex="-1"[^>]*\binert\b/i.test(html)) {
  throw new Error(`${indexPath}: missing required tabindex="-1" and inert on #glCanvas`);
}
// WCAG 2.2 SC 2.4.1 (Bypass Blocks): install bilingual skip link targeting <main id="main" tabindex="-1">.
if (!html.includes("shared-widgets.js")) {
  html = html.replace("</head>", '    <script src="../../shared-widgets.js" defer data-skip-link></script>\n</head>');
}
if (!html.includes('shared-widgets.js" defer data-skip-link')) {
  throw new Error(`${indexPath}: missing required shared-widgets.js skip link script`);
}
writeFileSync(indexPath, html);

if (!inPlace) {
  copyFileSync(licenseSrc, `${out}/LICENSE`);
  writeFileSync(
    `${out}/VERSION.txt`,
    `Particle HIVE https://github.com/0ffz/particle-hive ${commit || "unknown"}\ncopied by tools/vendor-particles.ts (source map omitted)\n`,
  );
  writeFileSync(
    `${out}/NOTICE.txt`,
    [
      "Particle HIVE (WebGPU particle simulation)",
      "Upstream: https://github.com/0ffz/particle-hive",
      "License: MIT License (see LICENSE in this directory)",
      "Copyright (c) 2025 Danielle Voznyy",
      "",
      `Vendored build commit: ${commit || "unknown"} (includes upstream PR #11 fixes & WebGPU pre-check UI)`,
      "Excluded build artifact: particles-demo.js.map",
    ].join("\n") + "\n",
  );
}

function dirSize(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith("._")) continue;
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) total += dirSize(path);
    else if (entry.isFile()) total += statSync(path).size;
  }
  return total;
}

console.log(`particle-hive ${commit || "(no git)"} -> public/particles/app/ (${(dirSize(out) / 1048576).toFixed(2)} MB)`);
