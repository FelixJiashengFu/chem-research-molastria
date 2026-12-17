import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PUB = path.join(ROOT, 'public');

function readPub(relPath) {
  return fs.readFileSync(path.join(PUB, relPath), 'utf8');
}

function parseVars(block) {
  const vars = {};
  const re = /(--[a-z0-9-]+)\s*:\s*([^;}\n]+)/gi;
  let m;
  while ((m = re.exec(block))) {
    vars[m[1]] = m[2].trim();
  }
  return vars;
}

function hexToRgb(hex) {
  const clean = hex.trim().replace(/^#/, '');
  assert.match(clean, /^[0-9a-f]{3}([0-9a-f]{3})?$/i, `Expected hex color, got "${hex}"`);
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractThemeTokens() {
  const navCss = readPub('shared-nav.css');
  const heroCss = readPub('home-hero.css');

  const lightMatch = navCss.match(/:root\{([\s\S]*?)\n\}/);
  const darkMatch = navCss.match(/:root\[data-theme=dark\]\{([\s\S]*?)\n\}/);
  const mediaDarkMatch = navCss.match(/@media \(prefers-color-scheme:dark\)\{:root:not\(\[data-theme=light\]\)\{([\s\S]*?)\n\}\}/);

  assert.ok(lightMatch, 'Light :root token block not found in public/shared-nav.css');
  assert.ok(darkMatch, 'Dark :root[data-theme=dark] token block not found in public/shared-nav.css');
  assert.ok(mediaDarkMatch, 'Dark prefers-color-scheme token block not found in public/shared-nav.css');

  const light = parseVars(lightMatch[1]);
  const dark = parseVars(darkMatch[1]);
  const mediaDark = parseVars(mediaDarkMatch[1]);

  const stageLightMatch = heroCss.match(/\.stage\{([^}]*--st-bg:[^}]*)\}/);
  const stageDarkMatch = heroCss.match(/:root\[data-theme=dark\] \.stage\{([^}]*--st-bg:[^}]*)\}/);
  assert.ok(stageLightMatch && stageDarkMatch, 'Stage token blocks not found in public/home-hero.css');

  light['--st-bg'] = parseVars(stageLightMatch[1])['--st-bg'];
  dark['--st-bg'] = parseVars(stageDarkMatch[1])['--st-bg'];

  return { light, dark, mediaDark };
}

function findRuleBodies(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|[}\\n;])\\s*${escaped}\\s*\\{([^}]*)\\}`, 'g');
  const bodies = [];
  let m;
  while ((m = re.exec(css))) {
    bodies.push(m[1]);
  }
  return bodies;
}

function walkCssFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'app' && full.includes(`${path.sep}nmrium${path.sep}`)) continue;
      files.push(...walkCssFiles(full));
    } else if (entry.name.endsWith('.css')) {
      files.push(full);
    }
  }
  return files;
}

test('--control-border meets >= 3.20:1 contrast against all surfaces in light and dark themes', () => {
  const { light, dark, mediaDark } = extractThemeTokens();

  assert.equal(
    mediaDark['--control-border'],
    dark['--control-border'],
    'prefers-color-scheme:dark --control-border should match :root[data-theme=dark]'
  );

  for (const [themeName, tokens] of [['light', light], ['dark', dark]]) {
    const border = tokens['--control-border'];
    assert.ok(border, `Missing --control-border in ${themeName} theme`);
    for (const surfaceToken of ['--paper', '--surface', '--surface-2', '--surface-3', '--st-bg']) {
      const ratio = contrastRatio(border, tokens[surfaceToken]);
      const rounded = Number(ratio.toFixed(2));
      assert.ok(
        ratio >= 3.0 && rounded >= 3.2,
        `${themeName} --control-border (${border}) vs ${surfaceToken} (${tokens[surfaceToken]}) is ${ratio.toFixed(2)}:1, expected >= 3.20:1`
      );
    }
  }
});

test('active tab fill (--accent) and label (--accent-ink) meet WCAG 2.2 contrast in light and dark themes', () => {
  const { light, dark } = extractThemeTokens();

  // Light .acct-tabs tray is --surface-2; dark .acct-tabs tray is --paper; .wb-tabs/.pr-tabs sit on --surface / --paper.
  const checks = [
    ['light', light['--accent'], light['--surface-2'], '--accent vs --surface-2 (light tab tray)', 3.0],
    ['light', light['--accent'], light['--surface'], '--accent vs --surface (light workbench/hero tabs)', 3.0],
    ['light', light['--accent-ink'], light['--accent'], '--accent-ink vs --accent (light active tab label)', 4.5],
    ['dark', dark['--accent'], dark['--paper'], '--accent vs --paper (dark tab tray)', 3.0],
    ['dark', dark['--accent'], dark['--surface'], '--accent vs --surface (dark workbench/hero tabs)', 3.0],
    ['dark', dark['--accent-ink'], dark['--accent'], '--accent-ink vs --accent (dark active tab label)', 4.5],
  ];

  for (const [theme, fg, bg, label, minRatio] of checks) {
    const ratio = contrastRatio(fg, bg);
    assert.ok(
      ratio >= minRatio,
      `${theme} ${label} (${fg} vs ${bg}) is ${ratio.toFixed(2)}:1, expected >= ${minRatio.toFixed(2)}:1`
    );
  }
});

test('focus ring (--gold) meets >= 3.0:1 non-text contrast in light and dark themes', () => {
  const { light, dark } = extractThemeTokens();
  for (const [themeName, tokens] of [['light', light], ['dark', dark]]) {
    for (const bgToken of ['--paper', '--surface']) {
      const ratio = contrastRatio(tokens['--gold'], tokens[bgToken]);
      assert.ok(
        ratio >= 3.0,
        `${themeName} --gold (${tokens['--gold']}) vs ${bgToken} (${tokens[bgToken]}) is ${ratio.toFixed(2)}:1, expected >= 3.00:1`
      );
    }
  }
});

test('migrated outline button and active tab selectors use --control-border and --accent tokens', () => {
  const forbiddenRe = /border(?:-color)?\s*:[^;]*(?:var\(--line\)|var\(--line-strong\)|var\(--glass-rim\)|var\(--st-frame\)|var\(--t-[0-9a-f]+\))/i;

  const outlineChecks = [
    ['shared-nav.css', '.cr-icon-btn,.cr-ai-btn'],
    ['shared-nav.css', '.cr-acct'],
    ['shared-nav.css', '.cr-update button'],
    ['shared-nav.css', '.cr-dl-card'],
    ['shared-nav.css', '.cr-dl-fab'],
    ['shared-nav.css', '.cr-menu-btn'],
    ['pro/pro.css', '.btn'],
    ['pro/pro.css', '.dl'],
    ['pro/pro.css', '.acct-copy'],
    ['pro/pro.css', '.acct-tabs'],
    ['workbench/workbench.css', '.wb-btn'],
    ['workbench/workbench.css', '.wb-seg'],
    ['shared-widgets.css', '.mw-btn'],
    ['shared-widgets.css', '.mw-canvas-btn'],
    ['home-hero.css', '.hero-try button'],
    ['home-hero.css', '.pr-tab'],
    ['home-hero.css', '.hcb-prompt'],
    ['home-hero.css', '.st-nav button'],
    ['home-hero.css', '.st-chip'],
    ['styles.css', '.button'],
    ['atlas/styles.css', '.secondary-button'],
  ];

  for (const [relPath, selector] of outlineChecks) {
    const css = readPub(relPath);
    const bodies = findRuleBodies(css, selector);
    assert.ok(bodies.length > 0, `Selector "${selector}" not found in public/${relPath}`);
    const joined = bodies.join(';');
    assert.ok(
      /var\(--control-border\b/.test(joined),
      `public/${relPath} selector "${selector}" should use var(--control-border), got: ${joined}`
    );
    assert.ok(
      !forbiddenRe.test(joined),
      `public/${relPath} selector "${selector}" reverted to low-contrast border token: ${joined}`
    );
  }

  // Active tab selectors must use --accent background and --accent-ink text
  const activeTabChecks = [
    ['pro/pro.css', '.acct-tab[aria-selected=true]'],
    ['pro/pro.css', ':root[data-theme=dark] .acct-tab[aria-selected=true]'],
    ['workbench/workbench.css', '.wb-tab[aria-selected=true]'],
    ['home-hero.css', '.pr-tab[aria-selected=true]'],
  ];
  for (const [relPath, selector] of activeTabChecks) {
    const css = readPub(relPath);
    const bodies = findRuleBodies(css, selector);
    assert.ok(bodies.length > 0, `Active tab selector "${selector}" not found in public/${relPath}`);
    const joined = bodies.join(';');
    assert.ok(
      /background\s*:\s*var\(--accent\)/.test(joined) && /color\s*:\s*var\(--accent-ink\)/.test(joined),
      `public/${relPath} selector "${selector}" should use --accent fill and --accent-ink text, got: ${joined}`
    );
    assert.ok(
      !forbiddenRe.test(joined),
      `public/${relPath} active tab "${selector}" uses low-contrast border token: ${joined}`
    );
  }
});

test('no .button rule across public/**/*.css uses --line, --line-strong, or legacy --t-* borders', () => {
  const offenders = [];
  const ruleRe = /([^{}@]+)\{([^{}]+)\}/g;
  const badBorderRe = /border(?:-color)?\s*:[^;]*(?:var\(--line\)|var\(--line-strong\)|var\(--t-[0-9a-f]+\))/i;

  for (const file of walkCssFiles(PUB)) {
    const rel = path.relative(ROOT, file);
    const css = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    let m;
    while ((m = ruleRe.exec(css))) {
      const selector = m[1].trim();
      const body = m[2];
      if (!/\.button\b/.test(selector)) continue;
      if (badBorderRe.test(body)) {
        offenders.push(`${rel}: ${selector} { ${body.trim()} }`);
      }
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `Found .button rules using low-contrast border tokens:\n${offenders.join('\n')}`
  );
});

test('existing 3px --gold :focus-visible indicators remain intact across core stylesheets', () => {
  const focusFiles = [
    'shared-nav.css',
    'pro/pro.css',
    'workbench/workbench.css',
    'shared-widgets.css',
    'home-hero.css',
    'styles.css',
    'atlas/styles.css',
  ];

  for (const relPath of focusFiles) {
    const css = readPub(relPath);
    assert.ok(
      /:focus-visible[^{]*\{[^}]*outline\s*:\s*3px\s+solid\s+var\(--(?:focus-ring,)?var\(--gold\)|:focus-visible[^{]*\{[^}]*outline\s*:\s*3px\s+solid\s+var\(--gold/.test(css),
      `Expected 3px solid var(--gold) :focus-visible rule in public/${relPath}`
    );
  }
});
