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

function extractRadarThemeTokens() {
  const radarCss = readPub('radar/app/style.css');

  const lightMatch = radarCss.match(/:root\s*\{([\s\S]*?)\n\}/);
  const darkMatch = radarCss.match(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\s*\}/);
  const mediaDarkMatch = radarCss.match(
    /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root:not\(\[data-theme="light"\]\)\s*\{([\s\S]*?)\n\s*\}\s*\n\}/
  );

  assert.ok(lightMatch, 'Light :root token block not found in public/radar/app/style.css');
  assert.ok(darkMatch, 'Dark :root[data-theme="dark"] token block not found in public/radar/app/style.css');
  assert.ok(mediaDarkMatch, 'Dark prefers-color-scheme token block not found in public/radar/app/style.css');

  return {
    light: parseVars(lightMatch[1]),
    dark: parseVars(darkMatch[1]),
    mediaDark: parseVars(mediaDarkMatch[1]),
  };
}

function findRuleBodies(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // The selector may stand alone or anywhere in a list (.cd-btn,.cd .m3-open{…}); .row .cd-btn is a different selector.
  const re = new RegExp(`(?:^|[}\\n;])\\s*(?:[^{};]*,)?\\s*${escaped}\\s*(?:,[^{};]*)?\\{([^}]*)\\}`, 'g');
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
  const forbiddenRe = /border(?:-color)?\s*:\s*(?:[^;]*?\s)?(?:var\(--line\)|var\(--line-strong\)|var\(--glass-rim\)|var\(--glass-edge\)|var\(--edge\b|var\(--st-frame\)|var\(--t-[0-9a-f]+\)|\btransparent\b)/i;

  const outlineChecks = [
    ['shared-nav.css', '.cr-icon-btn,.cr-ai-btn'],
    ['shared-nav.css', '.cr-acct'],
    ['shared-nav.css', '.cr-update button'],
    ['shared-nav.css', '.cr-dl-card'],
    ['shared-nav.css', '.cr-dl-fab'],
    ['shared-nav.css', '.cr-menu-btn'],
    ['shared-reader.css', '.rd-chain a'],
    ['shared-reader.css', '.rd-next a'],
    ['pro/pro.css', '.btn'],
    ['pro/pro.css', '.dl'],
    ['pro/pro.css', '.acct-copy'],
    ['pro/pro.css', '.acct-tabs'],
    ['workbench/workbench.css', '.wb-btn'],
    ['workbench/workbench.css', '.wb-seg'],
    ['shared-widgets.css', '.mw-btn'],
    ['shared-widgets.css', '.mw-canvas-btn'],
    ['shared-widgets.css', '.mw-canvas-ctl.mw-canvas-float .mw-canvas-btn'],
    ['home-hero.css', '.hero-try button'],
    ['home-hero.css', '.pr-tab'],
    ['home-hero.css', '.hcb-prompt'],
    ['home-hero.css', '.st-nav button'],
    ['home-hero.css', '.st-chip'],
    ['styles.css', '.button'],
    ['atlas/styles.css', '.secondary-button'],
    ['hub/network.css', '.net-combo'],
    ['hub/network.css', '.net-suggest'],
    ['hub/network.css', '.net-chip'],
    ['hub/network.css', '.breakdown .bd'],
    ['hub/styles.css', '.btn'],
    ['paper/po.css', '.po-btn'],
    ['chat/chat.css', '.ch-btn'],
    ['chat/chat.css', '.ch-new-room'],
    ['code/code.css', '.cd-btn'],
    ['code/code.css', '.cd-tabs button'],
    ['code/code.css', '.cd-samples button'],
    ['code/code.css', '.cd-progs button'],
    ['code/code.css', '.ir-actions button,.ir-file'],
    ['code/code.css', '.qc-recipe'],
    ['code/code.css', '.ph-preset'],
    ['code/thermo.css', '.th-actions button'],
    ['fundamental-science/fundamental.css', '.fs-tab[aria-selected=true]'],
    ['open-chem-index/index.css', '#oci button'],
    ['models/models.css', '.md-tabs button'],
    ['models/dbcata.css', '.md-db-ads label'],
    ['viewer/mol3d.css', '.m3-box .m3-open'],
    ['viewer/mol3d.css', '.sk-open'],
    ['viewer/mol3d.css', '.sk-actions button'],
    ['chat/chat.css', '.ch-starter-chip'],
    ['fundamental-science/fundamental.css', '.fs-chip'],
    ['journals/journals.css', '.jr-toggle'],
    ['scimodels/scimodels.css', '.sm-toggle'],
    ['hub/styles.css', '.chip'],
    ['programming/pl.css', '.pl-chip'],
    ['programming/pl.css', '.pl-filter button'],
    ['spectra/spectra.css', '.sp-chip'],
    ['toronto/to.css', '.to-chip'],
    ['ai-labs/al.css', '.al-seg button,.al-way-go,.al-more button,#al-clear'],
    ['ai-labs/al.css', '.al-names a'],
    ['dft/dft.css', '.dft-chip'],
    ['molecule/molecule.css', '.mo-chip'],
    ['molecule/molecule.css', '.mo-pick'],
    ['molecule/molecule.css', '.mo-gchip'],
    ['molecule/molecule.css', '.mo-step>*'],
    ['clinic/clinic.css', '.cl-try button'],
    ['clinic/clinic.css', '.cl-code button'],
    ['glossary/glossary.css', '.gy-act'],
    ['particles/particles.css', '.pt-preset'],
    ['particles/particles.css', '.pt-btn'],
    ['physics-realms/pr.css', '.pr-bchip,.pr-echip'],
    ['physics-realms/pr.css', '.pr-zbtn'],
    ['review/review.css', '.rv-rate button'],
    ['review/review.css', '.rv-btn'],
    ['me/me.css', '.me-goal button'],
    ['research-atlas/app/canada/canada.css', '.zoom'],
    ['research-atlas/app/canada/canada.css', '.searchbox'],
    ['research-atlas/app/canada/canada.css', '.atlas select'],
    ['research-atlas/app/canada/canada.css', '.atlas .pager button'],
    ['research-atlas/app/canada/canada.css', '.atlas .index-context button'],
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

test('repo-wide CSS scanner blocks interactive control borders bound to --line, --line-strong, --glass-edge, or --edge', () => {
  const ruleRe = /([^{}@]+)\{([^{}]+)\}/g;
  const badBorderRe = /border(?:-color)?\s*:\s*(?:[^;]*?\s)?var\((--line|--line-strong|--glass-edge|--edge)\b/i;
  const interactiveControlRe =
    /(?:^|[\s,>+~:(])(?:button|input|select|textarea)\b|\.(?:[a-z0-9_-]*-(?:btn|button|chip|gchip|bchip|echip|zbtn|pick|preset|toggle|act)|button|btn|chip|zoom|searchbox)\b|\.rd-chain\s+a\b|\.rd-next\s+a\b|\.mo-step>\*/i;

  // Explicit allowlist: non-interactive decorative badges/pills matching control class patterns,
  // plus untouched pre-existing legacy module selectors outside the migrated set.
  // None of the migrated stylesheets belong in this list.
  const scannerAllowlist = new Set([
    // Decorative / non-interactive elements matching control naming patterns
    'public/group-theory/gt.css :: .gt-chip',
    'public/meta/meta.css :: .chip',
    'public/models/models.css :: .chip',
    'public/nav/nav-panels.css :: .cr-arr-chip',
    'public/paper/po.css :: .po-chip',
    // Pre-existing legacy controls not yet migrated (do not add new entries here)
    'public/api/api.css :: .api-chips button',
    'public/api/api.css :: .api-tries button',
    'public/cite/cite.css :: .cite-bar button',
    'public/digest/digest.css :: .dg-btn',
    'public/extract/extract.css :: .ex-btn',
    'public/group-theory/gt.css :: .gt-steps button:hover',
    'public/group-theory/gt.css :: .gt-steps button:focus-visible',
    'public/learn/learn-graph.css :: .lg-zbtn',
    'public/learn/learn.css :: .ln-pick',
    'public/manual/styles.css :: .guide-toc-toggle',
    'public/meta/meta.css :: .mx-filter button',
    'public/nav/nav-panels.css :: .cr-disp-step button',
    'public/nav/nav-panels.css :: .cr-disp-fonts button',
    'public/nav/nav-panels.css :: .cr-disp-fonts button:hover',
    'public/pet/pet.css :: .pt-btn',
    'public/pet/pet.css :: .pt-act',
    'public/programming/pl.css :: .pl-tabs button',
    'public/qchem/play.css :: .tun-missions button',
    'public/qchem/play.css :: .tun-particle button',
    'public/qchem/play.css :: .ln-pick button',
    'public/qchem/play.css :: .bell-row button',
    'public/qchem/play.css :: .cube-switches button',
    'public/quantum/biology/qb.css :: .qb-struct-btn',
    'public/quantum/biology/qb.css :: .qb-struct-btn:hover',
    'public/shared-nav.css :: .cr-bgpick-grid button',
    'public/shared-nav.css :: .cr-bgpick-grid button:hover',
    'public/shelf/shelf.css :: .sh-chips button',
    'public/shelf/shelf.css :: .sh-btn.ghost',
    'public/toronto/to.css :: .fs-btns button',
    'public/train/train.css :: .filters button',
    'public/train/train.css :: .code-bar button',
    'public/train/train.css :: button.more',
    'public/viewer/pyrun.css :: .py-box .py-btn',
  ]);

  const offenders = [];
  for (const file of walkCssFiles(PUB)) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    // qchem/world/world.css defines its own verified >= 3.20:1 --edge token (tested separately below).
    if (rel === 'public/qchem/world/world.css') continue;
    const css = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    let m;
    while ((m = ruleRe.exec(css))) {
      const body = m[2];
      if (!badBorderRe.test(body)) continue;
      const parts = m[1].trim().replace(/\s+/g, ' ').split(',').map((s) => s.trim());
      for (const sel of parts) {
        if (!interactiveControlRe.test(sel)) continue;
        if (/:disabled\b|::(?:before|after)\b/.test(sel)) continue;
        const key = `${rel} :: ${sel}`;
        if (scannerAllowlist.has(key)) continue;
        offenders.push(`${key} { ${body.trim()} }`);
      }
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `Found interactive control rules using low-contrast border tokens (--line, --line-strong, --glass-edge, or --edge):\n${offenders.join('\n')}`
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
    'hub/network.css',
    'paper/po.css',
    'chat/chat.css',
    'code/code.css',
    'fundamental-science/fundamental.css',
    'journals/journals.css',
    'scimodels/scimodels.css',
  ];

  for (const relPath of focusFiles) {
    const css = readPub(relPath);
    assert.ok(
      /:focus-visible[^{]*\{[^}]*outline\s*:\s*3px\s+solid\s+var\(--(?:focus-ring,)?var\(--gold\)|:focus-visible[^{]*\{[^}]*outline\s*:\s*3px\s+solid\s+var\(--gold/.test(css),
      `Expected 3px solid var(--gold) :focus-visible rule in public/${relPath}`
    );
  }
});

test('--radar-control-border meets >= 3.20:1 contrast against all Radar surfaces in light and dark themes', () => {
  const { light, dark, mediaDark } = extractRadarThemeTokens();

  assert.equal(
    mediaDark['--radar-control-border'],
    dark['--radar-control-border'],
    'prefers-color-scheme: dark --radar-control-border should match :root[data-theme="dark"]'
  );

  for (const [themeName, tokens] of [['light', light], ['dark', dark]]) {
    const border = tokens['--radar-control-border'];
    assert.ok(border, `Missing --radar-control-border in Radar ${themeName} theme`);
    for (const surfaceToken of ['--panel', '--bg', '--side']) {
      const ratio = contrastRatio(border, tokens[surfaceToken]);
      const rounded = Number(ratio.toFixed(2));
      assert.ok(
        ratio >= 3.0 && rounded >= 3.2,
        `Radar ${themeName} --radar-control-border (${border}) vs ${surfaceToken} (${tokens[surfaceToken]}) is ${ratio.toFixed(2)}:1, expected >= 3.20:1`
      );
    }

    // Focus ring (--focus-ring resolves to --accent) must keep >= 3.0:1 against Radar surfaces.
    for (const surfaceToken of ['--panel', '--bg', '--side']) {
      const focusRatio = contrastRatio(tokens['--accent'], tokens[surfaceToken]);
      assert.ok(
        focusRatio >= 3.0,
        `Radar ${themeName} --focus-ring/--accent (${tokens['--accent']}) vs ${surfaceToken} (${tokens[surfaceToken]}) is ${focusRatio.toFixed(2)}:1, expected >= 3.00:1`
      );
    }
  }
});

test('PreprintRadar migrated control selectors use --radar-control-border and preserve 2px --focus-ring outlines', () => {
  const radarCss = readPub('radar/app/style.css');
  const forbiddenBorderRe = /border(?:-color)?\s*:[^;]*(?:var\(--line\)|var\(--line-strong\))/i;
  const forbiddenBgRe = /background(?:-color)?\s*:[^;]*(?:var\(--line\)|var\(--line-strong\))/i;

  const borderSelectors = [
    '.btn',
    'input[type="text"], input[type="number"], input[type="time"], select, textarea',
    '.chip',
    '.tpl',
  ];

  for (const selector of borderSelectors) {
    const bodies = findRuleBodies(radarCss, selector);
    assert.ok(bodies.length > 0, `Radar selector "${selector}" not found in public/radar/app/style.css`);
    const joined = bodies.join(';');
    assert.ok(
      /var\(--radar-control-border\b/.test(joined),
      `public/radar/app/style.css selector "${selector}" should use var(--radar-control-border), got: ${joined}`
    );
    assert.ok(
      !forbiddenBorderRe.test(joined),
      `public/radar/app/style.css selector "${selector}" reverted to low-contrast border token: ${joined}`
    );
  }

  const switchBodies = findRuleBodies(radarCss, '.switch span');
  assert.ok(switchBodies.length > 0, 'Radar selector ".switch span" not found in public/radar/app/style.css');
  const switchJoined = switchBodies.join(';');
  assert.ok(
    /background\s*:\s*var\(--radar-control-border\)/.test(switchJoined),
    `public/radar/app/style.css ".switch span" should use var(--radar-control-border) background, got: ${switchJoined}`
  );
  assert.ok(
    !forbiddenBgRe.test(switchJoined),
    `public/radar/app/style.css ".switch span" reverted to low-contrast background token: ${switchJoined}`
  );

  assert.ok(
    /:focus-visible\s*\{\s*outline\s*:\s*2px\s+solid\s+var\(--focus-ring\)/.test(radarCss),
    'Expected 2px solid var(--focus-ring) :focus-visible rule in public/radar/app/style.css'
  );
  assert.ok(
    /\.switch\s+input:focus-visible\s*\+\s*span\s*\{\s*outline\s*:\s*2px\s+solid\s+var\(--focus-ring\)/.test(radarCss),
    'Expected 2px solid var(--focus-ring) .switch focus-visible rule in public/radar/app/style.css'
  );
});

test('PreprintRadar --faint, dark --accent, and .pill.gone meet >= 4.5:1 WCAG 2.2 AA contrast in light and dark themes', () => {
  const { light, dark, mediaDark } = extractRadarThemeTokens();
  const radarCss = readPub('radar/app/style.css');

  for (const token of ['--faint', '--accent', '--accent-hover']) {
    assert.equal(
      mediaDark[token],
      dark[token],
      `prefers-color-scheme: dark ${token} should match :root[data-theme="dark"]`
    );
  }

  // Light --faint against --panel, --bg, and --side
  for (const surfaceToken of ['--panel', '--bg', '--side']) {
    const ratio = contrastRatio(light['--faint'], light[surfaceToken]);
    assert.ok(
      ratio >= 4.5,
      `Radar light --faint (${light['--faint']}) vs ${surfaceToken} (${light[surfaceToken]}) is ${ratio.toFixed(2)}:1, expected >= 4.50:1`
    );
  }

  // Dark --faint against --panel, --bg, --side, and --line
  for (const surfaceToken of ['--panel', '--bg', '--side', '--line']) {
    const ratio = contrastRatio(dark['--faint'], dark[surfaceToken]);
    assert.ok(
      ratio >= 4.5,
      `Radar dark --faint (${dark['--faint']}) vs ${surfaceToken} (${dark[surfaceToken]}) is ${ratio.toFixed(2)}:1, expected >= 4.50:1`
    );
  }

  // Dark --accent against --accent-soft (.chip.on / .tag / .pill), --panel, and --accent-ink (.btn.primary)
  for (const surfaceToken of ['--accent-soft', '--panel', '--accent-ink']) {
    const ratio = contrastRatio(dark['--accent'], dark[surfaceToken]);
    assert.ok(
      ratio >= 4.5,
      `Radar dark --accent (${dark['--accent']}) vs ${surfaceToken} (${dark[surfaceToken]}) is ${ratio.toFixed(2)}:1, expected >= 4.50:1`
    );
  }

  // Dark --accent-hover against --accent-ink (.btn.primary:hover)
  const darkHoverRatio = contrastRatio(dark['--accent-hover'], dark['--accent-ink']);
  assert.ok(
    darkHoverRatio >= 4.5,
    `Radar dark --accent-hover (${dark['--accent-hover']}) vs --accent-ink (${dark['--accent-ink']}) is ${darkHoverRatio.toFixed(2)}:1, expected >= 4.50:1`
  );

  // .pill.gone uses --text on --line in both light and dark themes
  const pillGoneBodies = findRuleBodies(radarCss, '.pill.gone');
  assert.ok(pillGoneBodies.length > 0, 'Radar selector ".pill.gone" not found in public/radar/app/style.css');
  const pillGoneJoined = pillGoneBodies.join(';');
  assert.ok(
    /background\s*:\s*var\(--line\)/.test(pillGoneJoined) && /color\s*:\s*var\(--text\)/.test(pillGoneJoined),
    `public/radar/app/style.css ".pill.gone" should use background: var(--line) and color: var(--text), got: ${pillGoneJoined}`
  );
  assert.ok(
    !/color\s*:\s*var\(--faint\)/.test(pillGoneJoined),
    `public/radar/app/style.css ".pill.gone" must not use low-contrast var(--faint), got: ${pillGoneJoined}`
  );
  for (const [themeName, tokens] of [['light', light], ['dark', dark]]) {
    const pillRatio = contrastRatio(tokens['--text'], tokens['--line']);
    assert.ok(
      pillRatio >= 4.5,
      `Radar ${themeName} .pill.gone --text (${tokens['--text']}) vs --line (${tokens['--line']}) is ${pillRatio.toFixed(2)}:1, expected >= 4.50:1`
    );
  }
});

test('tools/vendor-radar.ts preserves --radar-control-border, contrast tokens, and selector patches', () => {
  const vendorScript = fs.readFileSync(path.join(ROOT, 'tools', 'vendor-radar.ts'), 'utf8');
  for (const snippet of [
    '--faint: #9a8d7a;',
    '--faint: #6f6250;',
    '--faint: #847965;',
    '--faint: #a29680;',
    '--accent: #d46a5b;',
    '--accent: #e07d6f;',
    '--accent-hover: #e07d6f;',
    '--accent-hover: #eb9385;',
    '.pill.gone { background: var(--line); color: var(--text); }',
    '--radar-control-border: #7d705c;',
    '--radar-control-border: #857865;',
    'border: 1px solid var(--radar-control-border); background: var(--panel);',
    'background: var(--panel); border: 1px solid var(--radar-control-border);',
    'background: var(--radar-control-border); border-radius: 99px;',
    'border: 1px solid var(--radar-control-border); border-radius: 3px;',
    'border: 1px dashed var(--radar-control-border);',
    'css.replaceAll(before, after)',
  ]) {
    assert.ok(
      vendorScript.includes(snippet),
      `tools/vendor-radar.ts should include "${snippet}" so future vendor syncs keep the contrast fix`
    );
  }
});

function extractAtlasThemeTokens() {
  const siteCss = readPub('research-atlas/app/assets/site.css');

  const lightMatch = siteCss.match(/:root\s*\{([\s\S]*?)\n\}/);
  const mediaDarkMatch = siteCss.match(
    /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root:not\(\[data-theme="light"\]\)\s*\{([\s\S]*?)\}\s*\}/
  );
  const darkMatch = siteCss.match(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\}/);

  assert.ok(lightMatch, 'Light :root token block not found in public/research-atlas/app/assets/site.css');
  assert.ok(mediaDarkMatch, 'Dark prefers-color-scheme token block not found in public/research-atlas/app/assets/site.css');
  assert.ok(darkMatch, 'Dark :root[data-theme="dark"] token block not found in public/research-atlas/app/assets/site.css');

  return {
    light: parseVars(lightMatch[1]),
    dark: parseVars(darkMatch[1]),
    mediaDark: parseVars(mediaDarkMatch[1]),
  };
}

test('Research Atlas country badges meet >= 4.5:1 contrast in light and dark themes across site.css and nav.js fallbacks', () => {
  const { light, dark, mediaDark } = extractAtlasThemeTokens();
  const siteCss = readPub('research-atlas/app/assets/site.css');
  const navJs = readPub('research-atlas/app/assets/nav.js');

  for (const legacyHex of ['#2a78d6', '#1baf7a', '#e0542a']) {
    assert.ok(
      !siteCss.includes(legacyHex),
      `public/research-atlas/app/assets/site.css should not contain low-contrast hex ${legacyHex}`
    );
    assert.ok(
      !navJs.includes(legacyHex),
      `public/research-atlas/app/assets/nav.js should not contain low-contrast fallback ${legacyHex}`
    );
  }

  for (const token of ['--us', '--ca', '--cn']) {
    assert.equal(
      mediaDark[token],
      dark[token],
      `site.css prefers-color-scheme: dark ${token} should match :root[data-theme="dark"]`
    );
  }

  const lightInkMatch = navJs.match(/\.ra-sch \.fl\{[^}]*color:(#[0-9a-f]{3,6})/i);
  const darkInkMatch = navJs.match(/:root\[data-theme="dark"\] \.ra-sch \.fl[^{]*\{[^}]*color:(#[0-9a-f]{3,6})/i);
  const mediaDarkInkMatch = navJs.match(
    /@media \(prefers-color-scheme:dark\)\{[^}]*:root:not\(\[data-theme="light"\]\) \.ra-sch \.fl[^{]*\{[^}]*color:(#[0-9a-f]{3,6})/i
  );

  assert.ok(lightInkMatch, 'Light .ra-sch .fl color not found in nav.js');
  assert.ok(darkInkMatch, 'Dark :root[data-theme="dark"] .ra-sch .fl color not found in nav.js');
  assert.ok(mediaDarkInkMatch, 'Dark prefers-color-scheme .ra-sch .fl color not found in nav.js');

  const lightInk = lightInkMatch[1];
  const darkInk = darkInkMatch[1];
  assert.equal(mediaDarkInkMatch[1].toLowerCase(), darkInk.toLowerCase(), 'Dark media query badge ink should match [data-theme="dark"]');

  // Verify site.css tokens against badge ink and --paper surface
  for (const token of ['--us', '--ca', '--cn']) {
    const lightRatio = contrastRatio(lightInk, light[token]);
    assert.ok(
      lightRatio >= 4.5,
      `Atlas light badge ${lightInk} on ${token} (${light[token]}) is ${lightRatio.toFixed(2)}:1, expected >= 4.50:1`
    );

    const lightPaperRatio = contrastRatio(light[token], light['--paper']);
    assert.ok(
      lightPaperRatio >= 4.5,
      `Atlas light ${token} (${light[token]}) on --paper (${light['--paper']}) is ${lightPaperRatio.toFixed(2)}:1, expected >= 4.50:1`
    );

    const darkRatio = contrastRatio(darkInk, dark[token]);
    assert.ok(
      darkRatio >= 4.5,
      `Atlas dark badge ${darkInk} on ${token} (${dark[token]}) is ${darkRatio.toFixed(2)}:1, expected >= 4.50:1`
    );

    const darkPaperRatio = contrastRatio(dark[token], dark['--paper']);
    assert.ok(
      darkPaperRatio >= 4.5,
      `Atlas dark ${token} (${dark[token]}) on --paper (${dark['--paper']}) is ${darkPaperRatio.toFixed(2)}:1, expected >= 4.50:1`
    );
  }

  // Verify nav.js light and dark fallbacks for standalone school pages that omit site.css
  for (const [country, token] of [['US', '--us'], ['CA', '--ca'], ['CN', '--cn']]) {
    const lightFb = navJs.match(new RegExp(`\\.ra-sch \\.fl\\.${country}\\{background:var\\(${token},(#[0-9a-f]{3,6})\\)\\}`, 'i'));
    const darkFb = navJs.match(
      new RegExp(`:root\\[data-theme="dark"\\] \\.ra-sch \\.fl\\.${country}\\{background:var\\(${token},(#[0-9a-f]{3,6})\\)\\}`, 'i')
    );
    const mediaDarkFb = navJs.match(
      new RegExp(`:root:not\\(\\[data-theme="light"\\]\\) \\.ra-sch \\.fl\\.${country}\\{background:var\\(${token},(#[0-9a-f]{3,6})\\)\\}`, 'i')
    );

    assert.ok(lightFb, `Missing light fallback for .ra-sch .fl.${country} in nav.js`);
    assert.ok(darkFb, `Missing dark [data-theme="dark"] fallback for .ra-sch .fl.${country} in nav.js`);
    assert.ok(mediaDarkFb, `Missing dark prefers-color-scheme fallback for .ra-sch .fl.${country} in nav.js`);
    assert.equal(mediaDarkFb[1].toLowerCase(), darkFb[1].toLowerCase(), `Dark media fallback for ${country} should match [data-theme="dark"]`);

    const lightFbRatio = contrastRatio(lightInk, lightFb[1]);
    assert.ok(
      lightFbRatio >= 4.5,
      `Atlas nav.js light fallback ${lightInk} on ${country} (${lightFb[1]}) is ${lightFbRatio.toFixed(2)}:1, expected >= 4.50:1`
    );

    const darkFbRatio = contrastRatio(darkInk, darkFb[1]);
    assert.ok(
      darkFbRatio >= 4.5,
      `Atlas nav.js dark fallback ${darkInk} on ${country} (${darkFb[1]}) is ${darkFbRatio.toFixed(2)}:1, expected >= 4.50:1`
    );
  }
});

test('Research Atlas --ra-control-border meets >= 3.20:1 contrast and styles nav controls in nav.js', () => {
  const { light: siteLight, dark: siteDark } = extractAtlasThemeTokens();
  const navJs = readPub('research-atlas/app/assets/nav.js');

  const lightMatch = navJs.match(/:root\{([^}]*--ra-control-border:[^}]*)\}/);
  const mediaDarkMatch = navJs.match(
    /@media \(prefers-color-scheme:dark\)\{:root:not\(\[data-theme="light"\]\)\{([^}]*--ra-control-border:[^}]*)\}\}/
  );
  const darkMatch = navJs.match(/:root\[data-theme="dark"\]\{([^}]*--ra-control-border:[^}]*)\}/);

  assert.ok(lightMatch, 'Light :root --ra-control-border block not found in public/research-atlas/app/assets/nav.js');
  assert.ok(mediaDarkMatch, 'Dark prefers-color-scheme --ra-control-border block not found in public/research-atlas/app/assets/nav.js');
  assert.ok(darkMatch, 'Dark :root[data-theme="dark"] --ra-control-border block not found in public/research-atlas/app/assets/nav.js');

  const lightBorder = parseVars(lightMatch[1])['--ra-control-border'];
  const mediaDarkBorder = parseVars(mediaDarkMatch[1])['--ra-control-border'];
  const darkBorder = parseVars(darkMatch[1])['--ra-control-border'];

  assert.equal(
    mediaDarkBorder,
    darkBorder,
    'prefers-color-scheme:dark --ra-control-border should match :root[data-theme="dark"]'
  );

  for (const [themeName, border, surfaces] of [
    ['light', lightBorder, siteLight],
    ['dark', darkBorder, siteDark],
  ]) {
    assert.ok(border, `Missing --ra-control-border in Research Atlas ${themeName} theme`);
    for (const surfaceToken of ['--paper', '--surface', '--raise']) {
      const ratio = contrastRatio(border, surfaces[surfaceToken]);
      const rounded = Number(ratio.toFixed(2));
      assert.ok(
        ratio >= 3.0 && rounded >= 3.2,
        `Research Atlas ${themeName} --ra-control-border (${border}) vs ${surfaceToken} (${surfaces[surfaceToken]}) is ${ratio.toFixed(2)}:1, expected >= 3.20:1`
      );
    }
  }

  const forbiddenRe = /border(?:-color)?\s*:[^;]*(?:var\(--glass-edge\)|var\(--line\b)/i;
  for (const selector of ['.ra-theme', '.ra-reorder-btn', '.ra-mv', '.ra-pill:hover', '.ra-pill[aria-current]']) {
    const bodies = findRuleBodies(navJs, selector);
    assert.ok(bodies.length > 0, `Research Atlas selector "${selector}" not found in public/research-atlas/app/assets/nav.js`);
    const joined = bodies.join(';');
    assert.ok(
      /var\(--ra-control-border\b/.test(joined),
      `public/research-atlas/app/assets/nav.js selector "${selector}" should use var(--ra-control-border), got: ${joined}`
    );
    assert.ok(
      !forbiddenRe.test(joined),
      `public/research-atlas/app/assets/nav.js selector "${selector}" reverted to low-contrast border token: ${joined}`
    );
  }

  assert.ok(
    /\.ra-reorder-btn\[aria-pressed="true"\]\{[^}]*border-color:var\(--accent/.test(navJs),
    'Expected active .ra-reorder-btn[aria-pressed="true"] to preserve var(--accent) border'
  );
  assert.ok(
    /\.ra-mv:focus-visible,\.ra-reorder-btn:focus-visible,\.ra-pill:focus-visible,\.ra-theme:focus-visible,\.ra-fab>button:focus-visible\{outline:2px solid var\(--accent/.test(navJs),
    'Expected 2px solid var(--accent) :focus-visible outline in public/research-atlas/app/assets/nav.js'
  );
});

test('tools/vendor-atlas.mjs patches --ca token and rejects legacy low-contrast badge tokens', () => {
  const vendorScript = fs.readFileSync(path.join(ROOT, 'tools', 'vendor-atlas.mjs'), 'utf8');
  for (const snippet of [
    "css.replace(/--ca:\\s*#1baf7a;/g, '--ca: #0f7550;')",
    "siteCss.includes('#1baf7a')",
    "navJs.includes('#2a78d6') || navJs.includes('#1baf7a') || navJs.includes('#e0542a')",
    ":root[data-theme=\"dark\"] .ra-sch .fl",
    "--ra-control-border:",
    "canada.css .zoom --control-border",
    "canada.css .searchbox --control-border",
    "canada.css .atlas select --control-border",
    "canada.css .atlas .pager button --control-border",
    "canada.css .atlas .index-context button --control-border",
    "schools/index.html #find-school --control-border",
    "schools/index.html #clear --control-border",
    "nav.js .ra-pill:hover --ra-control-border",
    "nav.js .ra-pill[aria-current] --ra-control-border",
    "missing --control-border on #find-school or #clear in schools/index.html",
  ]) {
    assert.ok(
      vendorScript.includes(snippet),
      `tools/vendor-atlas.mjs should include "${snippet}" so future vendor syncs keep the badge and control contrast fixes`
    );
  }
});

function parseColor(value) {
  const raw = value.trim();
  if (raw.startsWith('#')) {
    const [r, g, b] = hexToRgb(raw);
    return { r, g, b, a: 1 };
  }
  const m = raw.match(/^rgb\(\s*([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)(?:\s*\/\s*([0-9.]+%?))?\s*\)$/i);
  assert.ok(m, `Expected hex or space-separated rgb() color, got "${value}"`);
  let a = 1;
  if (m[4] !== undefined) {
    a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  }
  return { r: parseFloat(m[1]), g: parseFloat(m[2]), b: parseFloat(m[3]), a };
}

function compositeOver(fg, bg) {
  const a = fg.a;
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
}

function relativeLuminanceRgb({ r, g, b }) {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function contrastRatioRgb(a, b) {
  const l1 = relativeLuminanceRgb(a);
  const l2 = relativeLuminanceRgb(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractWorldThemeTokens() {
  const worldCss = readPub('qchem/world/world.css');

  const lightMatch = worldCss.match(/:root\{([\s\S]*?)\n\}/);
  const mediaDarkMatch = worldCss.match(
    /@media \(prefers-color-scheme:dark\)\{:root:not\(\[data-theme="light"\]\)\{([\s\S]*?)\n\}\}/
  );
  const darkMatch = worldCss.match(/:root\[data-theme="dark"\]\{([\s\S]*?)\n\}/);

  assert.ok(lightMatch, 'Light :root token block not found in public/qchem/world/world.css');
  assert.ok(mediaDarkMatch, 'Dark prefers-color-scheme token block not found in public/qchem/world/world.css');
  assert.ok(darkMatch, 'Dark :root[data-theme="dark"] token block not found in public/qchem/world/world.css');

  return {
    light: parseVars(lightMatch[1]),
    dark: parseVars(darkMatch[1]),
    mediaDark: parseVars(mediaDarkMatch[1]),
  };
}

test('Quantum world text (--faint, --gold) and border (--edge) tokens meet WCAG AA contrast in light and dark themes', () => {
  const { light, dark, mediaDark } = extractWorldThemeTokens();

  for (const token of ['--bg', '--faint', '--glass', '--edge', '--tile', '--gold']) {
    assert.equal(
      mediaDark[token],
      dark[token],
      `world.css prefers-color-scheme:dark ${token} should match :root[data-theme="dark"]`
    );
  }

  for (const [themeName, tokens] of [['light', light], ['dark', dark]]) {
    const bg = parseColor(tokens['--bg']);
    const glass = compositeOver(parseColor(tokens['--glass']), bg);
    const tile = compositeOver(parseColor(tokens['--tile']), glass);
    const faint = parseColor(tokens['--faint']);
    const gold = parseColor(tokens['--gold']);
    const edge = parseColor(tokens['--edge']);

    for (const [fgName, fgColor] of [['--faint', faint], ['--gold', gold]]) {
      for (const [surfaceName, surfaceColor] of [['--glass', glass], ['--bg', bg]]) {
        const compositedFg = compositeOver(fgColor, surfaceColor);
        const ratio = contrastRatioRgb(compositedFg, surfaceColor);
        assert.ok(
          ratio >= 4.5,
          `Quantum world ${themeName} ${fgName} (${tokens[fgName]}) on ${surfaceName} (${tokens[surfaceName]}) is ${ratio.toFixed(2)}:1, expected >= 4.50:1`
        );
      }
    }

    for (const [surfaceName, surfaceColor] of [['--glass', glass], ['--bg', bg], ['--tile', tile]]) {
      const compositedEdge = compositeOver(edge, surfaceColor);
      const ratio = contrastRatioRgb(compositedEdge, surfaceColor);
      const rounded = Number(ratio.toFixed(2));
      assert.ok(
        ratio >= 3.0 && rounded >= 3.2,
        `Quantum world ${themeName} --edge (${tokens['--edge']}) on ${surfaceName} (${tokens[surfaceName]}) is ${ratio.toFixed(2)}:1, expected >= 3.20:1`
      );
    }
  }
});

test('DeePMD #dp-chair buttons and canvasControls toolbar meet >= 3.0:1 border contrast and preserve focus outline', () => {
  const dpCss = readPub('md/md-deepmd.css');

  assert.ok(
    !dpCss.includes('#3a5872'),
    'public/md/md-deepmd.css should not use low-contrast #3a5872 button border'
  );

  const btnBodies = findRuleBodies(dpCss, '#dp-chair button');
  assert.ok(btnBodies.length > 0, '#dp-chair button rule not found in public/md/md-deepmd.css');
  const btnBorderMatch = btnBodies.join(';').match(/border\s*:\s*1px\s+solid\s+(#[0-9a-f]{3,6})/i);
  assert.ok(btnBorderMatch, '#dp-chair button border color not found');
  const btnBorder = btnBorderMatch[1];

  const ctlBodies = findRuleBodies(dpCss, '#dp-chair .mw-canvas-ctl.mw-canvas-compact .mw-canvas-btn,\n#dp-chair .mw-canvas-btn');
  assert.ok(ctlBodies.length > 0, '#dp-chair .mw-canvas-btn rule not found in public/md/md-deepmd.css');
  const ctlBorderMatch = ctlBodies.join(';').match(/border\s*:\s*1px\s+solid\s+(#[0-9a-f]{3,6})/i);
  assert.ok(ctlBorderMatch, '#dp-chair .mw-canvas-btn border color not found');
  const ctlBorder = ctlBorderMatch[1];

  const surfaces = [
    ['#0c1c30', '--dp-bg'],
    ['#091626', '.dp-record'],
    ['#12283f', '.dp-scene mid'],
    ['#18314a', 'button fill'],
  ];

  for (const [label, borderHex] of [['#dp-chair button', btnBorder], ['#dp-chair .mw-canvas-btn', ctlBorder]]) {
    for (const [bgHex, bgName] of surfaces) {
      const ratio = contrastRatio(borderHex, bgHex);
      assert.ok(
        ratio >= 3.0,
        `DeePMD ${label} border (${borderHex}) vs ${bgName} (${bgHex}) is ${ratio.toFixed(2)}:1, expected >= 3.00:1`
      );
    }
  }

  assert.match(
    dpCss,
    /#dp-chair :focus-visible\s*\{\s*outline\s*:\s*3px\s+solid\s+var\(--dp-gold\)/,
    'Expected 3px solid var(--dp-gold) :focus-visible rule in public/md/md-deepmd.css'
  );
  assert.match(
    dpCss,
    /#dp-chair \.mw-canvas-btn:focus-visible\s*\{\s*outline\s*:\s*3px\s+solid\s+var\(--dp-gold\)/,
    'Expected 3px solid var(--dp-gold) .mw-canvas-btn:focus-visible rule in public/md/md-deepmd.css'
  );
});

test('migrated chip/toggle hover, pressed, and variant states meet WCAG 2.2 SC 1.4.11 contrast in light and dark themes', () => {
  const { light, dark } = extractThemeTokens();
  const forbiddenBorderRe = /border(?:-color)?\s*:[^;]*(?:var\(--line\)|var\(--line-strong\)|\btransparent\b|color-mix\()/i;

  // --control-border vs --accent-soft (Hub .chip fill) must meet >= 3.0:1 in both themes
  for (const [themeName, tokens] of [['light', light], ['dark', dark]]) {
    const ratio = contrastRatio(tokens['--control-border'], tokens['--accent-soft']);
    assert.ok(
      ratio >= 3.0,
      `${themeName} --control-border (${tokens['--control-border']}) vs --accent-soft (${tokens['--accent-soft']}) is ${ratio.toFixed(2)}:1, expected >= 3.00:1`
    );
  }

  // Hub .chip:hover must use --accent-text and meet >= 3.0:1 against --surface and --accent-soft
  const hubCss = readPub('hub/styles.css');
  const chipHoverBodies = findRuleBodies(hubCss, '.chip:hover');
  assert.ok(chipHoverBodies.length > 0, 'Selector ".chip:hover" not found in public/hub/styles.css');
  const chipHoverJoined = chipHoverBodies.join(';');
  assert.ok(
    /border-color\s*:\s*var\(--accent-text\)/.test(chipHoverJoined),
    `public/hub/styles.css ".chip:hover" should use var(--accent-text) border-color, got: ${chipHoverJoined}`
  );
  assert.ok(
    !forbiddenBorderRe.test(chipHoverJoined),
    `public/hub/styles.css ".chip:hover" uses low-contrast border token: ${chipHoverJoined}`
  );
  for (const [themeName, tokens] of [['light', light], ['dark', dark]]) {
    for (const bgToken of ['--surface', '--accent-soft']) {
      const ratio = contrastRatio(tokens['--accent-text'], tokens[bgToken]);
      assert.ok(
        ratio >= 3.0,
        `${themeName} .chip:hover --accent-text (${tokens['--accent-text']}) vs ${bgToken} (${tokens[bgToken]}) is ${ratio.toFixed(2)}:1, expected >= 3.00:1`
      );
    }
  }

  // DFT .dft-chip.is-new must use var(--gold) border and meet >= 3.0:1 against --surface, --paper, and its tinted fill
  const dftCss = readPub('dft/dft.css');
  const dftNewBodies = findRuleBodies(dftCss, '.dft-chip.is-new');
  assert.ok(dftNewBodies.length > 0, 'Selector ".dft-chip.is-new" not found in public/dft/dft.css');
  const dftNewJoined = dftNewBodies.join(';');
  assert.ok(
    /border-color\s*:\s*var\(--gold\)/.test(dftNewJoined),
    `public/dft/dft.css ".dft-chip.is-new" should use var(--gold) border-color, got: ${dftNewJoined}`
  );
  assert.ok(
    !forbiddenBorderRe.test(dftNewJoined),
    `public/dft/dft.css ".dft-chip.is-new" uses low-contrast border token: ${dftNewJoined}`
  );
  for (const [themeName, tokens] of [['light', light], ['dark', dark]]) {
    const goldRgb = parseColor(tokens['--gold']);
    const paperRgb = parseColor(tokens['--paper']);
    const surfaceRgb = parseColor(tokens['--surface']);
    const isNewBg = compositeOver({ ...goldRgb, a: 0.1 }, paperRgb);
    for (const [bgName, bgRgb] of [['--surface', surfaceRgb], ['--paper', paperRgb], ['is-new fill', isNewBg]]) {
      const ratio = contrastRatioRgb(goldRgb, bgRgb);
      assert.ok(
        ratio >= 3.0,
        `${themeName} .dft-chip.is-new --gold (${tokens['--gold']}) vs ${bgName} is ${ratio.toFixed(2)}:1, expected >= 3.00:1`
      );
    }
  }

  // Fundamental Science .fs-chip[aria-pressed=true] must keep --accent fill and --accent-ink text
  const fsCss = readPub('fundamental-science/fundamental.css');
  const fsPressedBodies = findRuleBodies(fsCss, '.fs-chip[aria-pressed=true]');
  assert.ok(fsPressedBodies.length > 0, 'Selector ".fs-chip[aria-pressed=true]" not found in public/fundamental-science/fundamental.css');
  const fsPressedJoined = fsPressedBodies.join(';');
  assert.ok(
    /background\s*:\s*var\(--accent\)/.test(fsPressedJoined) &&
      /border-color\s*:\s*var\(--accent\)/.test(fsPressedJoined) &&
      /color\s*:\s*var\(--accent-ink\)/.test(fsPressedJoined),
    `public/fundamental-science/fundamental.css ".fs-chip[aria-pressed=true]" should preserve --accent fill/border and --accent-ink text, got: ${fsPressedJoined}`
  );
});

test('thermo.css .th-note a uses --accent-text and --accent-text meets >= 4.5:1 on --paper and --surface in both themes', () => {
  const { light, dark, mediaDark } = extractThemeTokens();

  assert.equal(
    mediaDark['--accent-text'],
    dark['--accent-text'],
    'prefers-color-scheme:dark --accent-text should match :root[data-theme=dark]'
  );

  for (const [themeName, tokens] of [['light', light], ['dark', dark]]) {
    const accentText = tokens['--accent-text'];
    assert.ok(accentText, `Missing --accent-text in ${themeName} theme`);
    for (const surfaceToken of ['--paper', '--surface']) {
      const ratio = contrastRatio(accentText, tokens[surfaceToken]);
      assert.ok(
        ratio >= 4.5,
        `${themeName} --accent-text (${accentText}) vs ${surfaceToken} (${tokens[surfaceToken]}) is ${ratio.toFixed(2)}:1, expected >= 4.50:1`
      );
    }
  }

  const thermoCss = readPub('code/thermo.css');
  const noteLinkBodies = findRuleBodies(thermoCss, '.th-note a');
  assert.ok(noteLinkBodies.length > 0, 'Selector ".th-note a" not found in public/code/thermo.css');
  const joined = noteLinkBodies.join(';');
  assert.ok(
    /color\s*:\s*var\(--accent-text\)/.test(joined),
    `public/code/thermo.css ".th-note a" should use color:var(--accent-text), got: ${joined}`
  );
  assert.ok(
    !/color\s*:\s*var\(--accent\)/.test(joined),
    `public/code/thermo.css ".th-note a" must not use low-contrast var(--accent), got: ${joined}`
  );
});

test('Research Atlas nav.js applies --ra-control-border and :focus-visible to school and map controls', () => {
  const navJs = readPub('research-atlas/app/assets/nav.js');

  const borderRule = findRuleBodies(
    navJs,
    'input[type="search"],select,#nets button:not(.on),#themeBtn,.seg,.close,.collab button,.toggle'
  );
  assert.ok(borderRule.length > 0, 'Expected shared control border rule in public/research-atlas/app/assets/nav.js');
  assert.match(
    borderRule.join(';'),
    /border-color\s*:\s*var\(--ra-control-border\)/,
    'Shared control rule in nav.js should apply border-color: var(--ra-control-border)'
  );

  const focusRule = findRuleBodies(
    navJs,
    'input[type="search"]:focus-visible,select:focus-visible,#nets button:focus-visible,#themeBtn:focus-visible,.seg button:focus-visible,.close:focus-visible,.collab button:focus-visible,.toggle:focus-visible'
  );
  assert.ok(focusRule.length > 0, 'Expected shared :focus-visible rule in public/research-atlas/app/assets/nav.js');
  assert.match(
    focusRule.join(';'),
    /outline\s*:\s*2px\s+solid\s+var\(--accent/,
    'Shared :focus-visible rule in nav.js should apply 2px solid var(--accent)'
  );

  // Verify --ra-control-border contrast against school and map surfaces in light and dark themes
  const lightChecks = [
    ['#76828a', '#ffffff', 'school light --panel'],
    ['#76828a', '#f8fafc', 'school light --bg'],
    ['#76828a', '#f1f5f9', 'school light --chip'],
    ['#76828a', '#fafaf7', 'map light --panel'],
    ['#76828a', '#f7f6f1', 'map light --land'],
  ];
  const darkChecks = [
    ['#6e7d87', '#111827', 'school dark --panel'],
    ['#6e7d87', '#0b1120', 'school dark --bg'],
    ['#6e7d87', '#1f2937', 'school dark --chip'],
    ['#6e7d87', '#121a20', 'map dark --panel'],
    ['#6e7d87', '#18222a', 'map dark --land'],
  ];
  for (const [fg, bg, label] of [...lightChecks, ...darkChecks]) {
    const ratio = contrastRatio(fg, bg);
    assert.ok(ratio >= 3.0, `Research Atlas ${label} (${fg} vs ${bg}) is ${ratio.toFixed(2)}:1, expected >= 3.00:1`);
  }
});

test('Research Atlas site.css defines --control-border and na-companies/index.html styles filter controls with focus rings', () => {
  const { light, dark, mediaDark } = extractAtlasThemeTokens();
  const companiesHtml = readPub('research-atlas/app/na-companies/index.html');

  assert.equal(
    mediaDark['--control-border'],
    dark['--control-border'],
    'site.css prefers-color-scheme: dark --control-border should match :root[data-theme="dark"]'
  );

  for (const [themeName, tokens] of [['light', light], ['dark', dark]]) {
    const border = tokens['--control-border'];
    assert.ok(border, `Missing --control-border in site.css ${themeName} theme`);
    for (const surfaceToken of ['--paper', '--surface', '--raise']) {
      const ratio = contrastRatio(border, tokens[surfaceToken]);
      assert.ok(
        ratio >= 3.0,
        `site.css ${themeName} --control-border (${border}) vs ${surfaceToken} (${tokens[surfaceToken]}) is ${ratio.toFixed(2)}:1, expected >= 3.00:1`
      );
    }
    const focusRatio = contrastRatio(tokens['--accent'], tokens['--paper']);
    assert.ok(
      focusRatio >= 3.0,
      `site.css ${themeName} --accent (${tokens['--accent']}) vs --paper (${tokens['--paper']}) is ${focusRatio.toFixed(2)}:1, expected >= 3.00:1`
    );
  }

  const filterBodies = findRuleBodies(companiesHtml, '.filters input,.filters select');
  assert.ok(filterBodies.length > 0, 'Expected .filters input,.filters select rule in na-companies/index.html');
  assert.match(
    filterBodies.join(';'),
    /border\s*:\s*1px\s+solid\s+var\(--control-border\)/,
    'na-companies .filters input,.filters select should use var(--control-border)'
  );
  assert.match(
    companiesHtml,
    /\.filters input:focus-visible,\.filters select:focus-visible\s*\{\s*outline\s*:\s*2px\s+solid\s+var\(--accent\)\s*;\s*outline-offset\s*:\s*2px\s*\}/,
    'na-companies/index.html should define 2px solid var(--accent) :focus-visible outline for .filters controls'
  );
});

test('QChem defines --control-border >= 3.0:1, removes outline:none, and applies focus rings to interactive controls', () => {
  const qchemHtml = readPub('qchem/app/index.html');
  const rootMatch = qchemHtml.match(/:root\{([\s\S]*?)\n\}/);
  assert.ok(rootMatch, ':root token block not found in public/qchem/app/index.html');
  const tokens = parseVars(rootMatch[1]);

  assert.ok(tokens['--control-border'], 'Missing --control-border in public/qchem/app/index.html');
  for (const surfaceToken of ['--panel', '--panel2', '--bg']) {
    const borderRatio = contrastRatio(tokens['--control-border'], tokens[surfaceToken]);
    assert.ok(
      borderRatio >= 3.0,
      `QChem --control-border (${tokens['--control-border']}) vs ${surfaceToken} (${tokens[surfaceToken]}) is ${borderRatio.toFixed(2)}:1, expected >= 3.00:1`
    );
    const focusRatio = contrastRatio(tokens['--accent'], tokens[surfaceToken]);
    assert.ok(
      focusRatio >= 3.0,
      `QChem --accent (${tokens['--accent']}) vs ${surfaceToken} (${tokens[surfaceToken]}) is ${focusRatio.toFixed(2)}:1, expected >= 3.00:1`
    );
  }

  assert.ok(
    !/outline\s*:\s*none/i.test(qchemHtml),
    'public/qchem/app/index.html must not contain outline:none (WCAG 2.4.7 / F78)'
  );

  for (const selector of [
    'select,input[type=number],textarea',
    '.seg button',
    'button.primary,button.ghost',
    '.rot-bar button',
    '.langBtn',
  ]) {
    const bodies = findRuleBodies(qchemHtml, selector);
    assert.ok(bodies.length > 0, `Selector "${selector}" not found in public/qchem/app/index.html`);
    assert.match(
      bodies.join(';'),
      /border\s*:\s*1px\s+solid\s+var\(--control-border\)/,
      `public/qchem/app/index.html "${selector}" should use var(--control-border)`
    );
  }

  assert.match(
    qchemHtml,
    /\.seg button\.on\{[^}]*border-color:var\(--accent\)/,
    'QChem .seg button.on should preserve var(--accent) border'
  );
  assert.match(
    qchemHtml,
    /button\.primary\{[^}]*border-color:#1f6feb/,
    'QChem button.primary should preserve #1f6feb border'
  );
  assert.match(
    qchemHtml,
    /select:focus-visible,input:focus-visible,textarea:focus-visible,\.seg button:focus-visible,button\.primary:focus-visible,button\.ghost:focus-visible[^{]*\{outline:2px solid var\(--accent\);outline-offset:2px\}/,
    'QChem should define 2px solid var(--accent) :focus-visible outline for interactive controls'
  );
});

test('Dance dark-stage .mw-canvas-btn meets >= 3.0:1 border contrast in rest and hover states', () => {
  const danceCss = readPub('dance/dance.css');

  assert.ok(
    !danceCss.includes('#2f5c58'),
    'public/dance/dance.css should not use low-contrast #2f5c58 on .mw-canvas-btn'
  );

  const btnBodies = findRuleBodies(danceCss, '.dance .d-stage .mw-canvas-btn');
  assert.ok(btnBodies.length > 0, '.dance .d-stage .mw-canvas-btn rule not found in public/dance/dance.css');
  const restMatch = btnBodies.join(';').match(/border-color\s*:\s*(#[0-9a-f]{3,6})/i);
  assert.ok(restMatch, '.dance .d-stage .mw-canvas-btn border-color not found');

  const hoverBodies = findRuleBodies(danceCss, '.dance .d-stage .mw-canvas-btn:hover:not(:disabled)');
  assert.ok(hoverBodies.length > 0, '.dance .d-stage .mw-canvas-btn:hover:not(:disabled) rule not found');
  const hoverMatch = hoverBodies.join(';').match(/border-color\s*:\s*(#[0-9a-f]{3,6})/i);
  assert.ok(hoverMatch, '.dance .d-stage .mw-canvas-btn:hover:not(:disabled) border-color not found');

  for (const [bgHex, bgName] of [
    ['#143331', 'button fill'],
    ['#163736', 'stage center'],
    ['#0b2124', 'stage outer'],
  ]) {
    const ratio = contrastRatio(restMatch[1], bgHex);
    assert.ok(
      ratio >= 3.0,
      `Dance .d-stage .mw-canvas-btn border (${restMatch[1]}) vs ${bgName} (${bgHex}) is ${ratio.toFixed(2)}:1, expected >= 3.00:1`
    );
  }

  for (const [bgHex, bgName] of [
    ['#1e4744', 'hover button fill'],
    ['#163736', 'stage center'],
  ]) {
    const ratio = contrastRatio(hoverMatch[1], bgHex);
    assert.ok(
      ratio >= 3.0,
      `Dance .d-stage .mw-canvas-btn:hover border (${hoverMatch[1]}) vs ${bgName} (${bgHex}) is ${ratio.toFixed(2)}:1, expected >= 3.00:1`
    );
  }

  assert.match(
    danceCss,
    /\.dance \.d-stage \.mw-canvas-btn:focus-visible\s*\{\s*outline-color:#95ecbc;\s*\}/,
    'Expected visible #95ecbc focus outline on .dance .d-stage .mw-canvas-btn:focus-visible'
  );
});

test('Research Atlas canada/canada.css and schools/index.html bind interactive controls to --control-border', () => {
  const canadaCss = readPub('research-atlas/app/canada/canada.css');
  const schoolsHtml = readPub('research-atlas/app/schools/index.html');
  const forbiddenRe = /border(?:-color)?\s*:\s*(?:[^;]*?\s)?var\(--line\)/i;

  for (const selector of [
    '.zoom',
    '.searchbox',
    '.atlas select',
    '.atlas .pager button',
    '.atlas .index-context button',
  ]) {
    const bodies = findRuleBodies(canadaCss, selector);
    assert.ok(bodies.length > 0, `Selector "${selector}" not found in public/research-atlas/app/canada/canada.css`);
    const joined = bodies.join(';');
    assert.match(
      joined,
      /var\(--control-border\b/,
      `canada/canada.css "${selector}" should use var(--control-border), got: ${joined}`
    );
    assert.ok(
      !forbiddenRe.test(joined),
      `canada/canada.css "${selector}" must not use low-contrast var(--line): ${joined}`
    );
  }

  for (const selector of ['#find-school', '#clear']) {
    const bodies = findRuleBodies(schoolsHtml, selector);
    assert.ok(bodies.length > 0, `Selector "${selector}" not found in public/research-atlas/app/schools/index.html`);
    const joined = bodies.join(';');
    assert.match(
      joined,
      /var\(--control-border\b/,
      `schools/index.html "${selector}" should use var(--control-border), got: ${joined}`
    );
    assert.ok(
      !forbiddenRe.test(joined),
      `schools/index.html "${selector}" must not use low-contrast var(--line): ${joined}`
    );
  }
});

test('news SVG dimmed labels use --muted (>= 4.5:1 on --paper) without opacity or fill-opacity on text', () => {
  const { light, dark, mediaDark } = extractThemeTokens();

  for (const token of ['--muted', '--paper']) {
    assert.equal(
      mediaDark[token],
      dark[token],
      `prefers-color-scheme:dark ${token} should match :root[data-theme=dark]`
    );
  }

  for (const [themeName, tokens] of [['light', light], ['dark', dark], ['mediaDark', mediaDark]]) {
    const ratio = contrastRatio(tokens['--muted'], tokens['--paper']);
    assert.ok(
      ratio >= 4.5,
      `${themeName} --muted (${tokens['--muted']}) on --paper (${tokens['--paper']}) is ${ratio.toFixed(2)}:1, expected >= 4.50:1`
    );
  }

  const newsCss = readPub('news/news.css');
  const lblDimBodies = findRuleBodies(newsCss, '.sp-plot .sp-lbl.is-dim');
  assert.ok(lblDimBodies.length > 0, 'Expected .sp-plot .sp-lbl.is-dim rule in public/news/news.css');
  assert.match(lblDimBodies.join(';'), /fill\s*:\s*var\(--muted\)/);
  assert.match(lblDimBodies.join(';'), /font-weight\s*:\s*400/);

  const rowlDimBodies = findRuleBodies(newsCss, '.sp-plot .sp-rowl.is-dim');
  assert.ok(rowlDimBodies.length > 0, 'Expected .sp-plot .sp-rowl.is-dim rule in public/news/news.css');
  assert.match(rowlDimBodies.join(';'), /fill\s*:\s*var\(--muted\)/);
  assert.match(rowlDimBodies.join(';'), /font-weight\s*:\s*400/);
  assert.match(rowlDimBodies.join(';'), /font-style\s*:\s*italic/);

  const stDimBodies = findRuleBodies(newsCss, '.nw-st.is-dim .nw-st-l,.nw-st.is-dim .nw-st-v');
  assert.ok(stDimBodies.length > 0, 'Expected .nw-st.is-dim .nw-st-l,.nw-st.is-dim .nw-st-v rule in public/news/news.css');
  assert.match(stDimBodies.join(';'), /fill\s*:\s*var\(--muted\)/);
  assert.match(stDimBodies.join(';'), /font-weight\s*:\s*400/);

  const hotIdx = newsCss.indexOf('.nw-st.is-hot .nw-st-l');
  const dimIdx = newsCss.indexOf('.nw-st.is-dim .nw-st-l');
  assert.ok(hotIdx >= 0 && dimIdx > hotIdx, '.nw-st.is-dim text rule must appear after .nw-st.is-hot to override it');

  const newsJs = readPub('news/news.js');
  const cadstableStart = newsJs.indexOf('VIEWS.cadstable = () => {');
  const cadsbootStart = newsJs.indexOf('VIEWS.cadsboot = () => {');
  assert.ok(cadstableStart >= 0 && cadsbootStart > cadstableStart, 'Expected VIEWS.cadstable block in public/news/news.js');
  const cadstableSrc = newsJs.slice(cadstableStart, cadsbootStart);

  assert.ok(
    !/<g\s+opacity=[^>]*>(?:(?!<\/g>)[\s\S])*<text\b/.test(cadstableSrc),
    'VIEWS.cadstable must not wrap <text> labels in an opacity <g> group'
  );
  assert.ok(
    !/<text\b[^>]*(?:fill-)?opacity\s*=/.test(cadstableSrc),
    'VIEWS.cadstable must not apply opacity or fill-opacity directly to <text> labels'
  );
  assert.match(cadstableSrc, /class="sp-lbl\$\{[^}]*is-dim/);
  assert.match(cadstableSrc, /class="sp-rowl\$\{dim\}"/);

  const femoscaleStart = newsJs.indexOf('VIEWS.femoscale = () => {');
  const femoscaleEnd = newsJs.indexOf('\n  VIEWS.', femoscaleStart + 1);
  assert.ok(femoscaleStart >= 0, 'Expected VIEWS.femoscale block in public/news/news.js');
  const femoscaleSrc = newsJs.slice(femoscaleStart, femoscaleEnd > femoscaleStart ? femoscaleEnd : undefined);

  assert.ok(
    !/fill-opacity\s*=/.test(femoscaleSrc),
    'VIEWS.femoscale must not apply fill-opacity to <text> labels'
  );
  assert.ok(
    !/<g\s+opacity=[^>]*>(?:(?!<\/g>)[\s\S])*<text\b/.test(femoscaleSrc),
    'VIEWS.femoscale must not wrap <text> labels in an opacity <g> group'
  );
  assert.match(femoscaleSrc, /class="nw-st sp-c\$\{c\}[^"]*is-dim/);
});
