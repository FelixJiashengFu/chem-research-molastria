#!/usr/bin/env node
// Deterministic generator for precomputed full-size (1600x1000, detail=1) backdrop SVG assets.
// Usage:
//   node tools/build-backdrops.mjs          # write public/assets/backdrops/{contour,orbital}.svg
//   node tools/build-backdrops.mjs --check  # exit non-zero if committed assets are out of date
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const BACKDROP_JS = path.join(ROOT, 'public', 'backdrop.js');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'backdrops');
export const STATIC_BACKDROPS = ['contour', 'orbital'];

export function generateBackdropSvgs() {
  const src = fs.readFileSync(BACKDROP_JS, 'utf8');
  let rendered = '';
  const layer = {
    dataset: {},
    setAttribute() {},
    set innerHTML(v) { rendered = v; },
    get innerHTML() { return rendered; },
  };
  const doc = {
    documentElement: { lang: 'en', dataset: {}, style: { setProperty() {} } },
    createElement: () => layer,
    body: { prepend() {} },
    currentScript: null,
  };
  const ctx = {
    window: null,
    document: doc,
    localStorage: { getItem: (k) => (k === 'chemhub-bg' ? 'paper' : null), setItem() {} },
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
    dispatchEvent() {},
    CustomEvent: class CustomEvent {
      constructor(type, opts) {
        this.type = type;
        this.detail = opts?.detail;
      }
    },
    // Leave fetch undefined so backdrop.js runs the deterministic procedural generators directly.
    fetch: undefined,
  };
  ctx.window = ctx;
  vm.runInNewContext(src, ctx, { filename: 'public/backdrop.js' });

  const results = {};
  for (const id of STATIC_BACKDROPS) {
    rendered = '';
    ctx.window.ChemBackdrop.apply(id, false);
    if (!rendered || !rendered.startsWith('<svg')) {
      throw new Error(`Failed to generate SVG for backdrop "${id}"`);
    }
    results[id] = rendered;
  }
  return results;
}

export function sha256Hex(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function main() {
  const check = process.argv.includes('--check');
  const svgs = generateBackdropSvgs();
  let stale = false;

  if (!check) fs.mkdirSync(OUT_DIR, { recursive: true });

  for (const id of STATIC_BACKDROPS) {
    const outPath = path.join(OUT_DIR, `${id}.svg`);
    const content = svgs[id];
    const hash = sha256Hex(content).slice(0, 16);
    const bytes = Buffer.byteLength(content, 'utf8');

    if (check) {
      if (!fs.existsSync(outPath)) {
        console.error(`Missing precomputed backdrop: public/assets/backdrops/${id}.svg`);
        stale = true;
        continue;
      }
      const existing = fs.readFileSync(outPath, 'utf8');
      if (existing !== content) {
        console.error(
          `Out-of-date backdrop: public/assets/backdrops/${id}.svg ` +
          `(disk sha256:${sha256Hex(existing).slice(0, 16)}, expected sha256:${hash})`
        );
        stale = true;
      } else {
        console.log(`OK public/assets/backdrops/${id}.svg (${bytes} B, sha256:${hash})`);
      }
    } else {
      fs.writeFileSync(outPath, content, 'utf8');
      console.log(`Wrote public/assets/backdrops/${id}.svg (${bytes} B, sha256:${hash})`);
    }
  }

  if (stale) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
