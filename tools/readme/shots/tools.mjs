// README screenshots for the "tools" part. shot(name, path, options): see ../shots.mjs.
// Puts an element's top just below the sticky header (about 70 px tall).
const scrollTo = (page, sel, offset = 90) => page.evaluate(([s, o]) => {
  const el = document.querySelector(s);
  if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - o);
}, [sel, offset]);

export default (shot) => {
  // Default aspirin example, turned using the same keys shown in the README.
  shot('viewer-keys', 'workbench/index.html#build', {
    clip: '.wb-view', width: 1440, height: 1200, outWidth: 1100, wait: 500,
    steps: async (p) => {
      const stage = p.locator('.wb-stage[data-state=shown]');
      await stage.waitFor({ timeout: 30000 });
      await stage.focus();
      for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowDown', 'Tab']) await p.keyboard.press(key);
      await p.locator('.wb-view .mw-canvas-btn:focus').waitFor();
    },
  });
  // Formaldehyde LUMO (π*) from the sample Molden file; the 3Dmol viewer is caught through its prototype to turn and zoom it.
  shot('tools-workbench', 'workbench/index.html#wfn', { wait: 1200, steps: async (p) => {
    await p.waitForFunction(() => window.$3Dmol?.GLViewer, null, { timeout: 30000 });
    await p.evaluate(() => { const G = window.$3Dmol.GLViewer; const r = G.prototype.render; G.prototype.render = function (...a) { window.__v = this; return r.apply(this, a); }; });
    await p.getByRole('button', { name: '示例：甲醛 B3LYP/def2-SVP' }).click();
    await p.waitForTimeout(2000);
    await p.locator('select').filter({ hasText: 'LUMO' }).selectOption('8');
    await p.locator('select').filter({ hasText: '细（慢）' }).first().selectOption('high');
    await p.getByRole('button', { name: '画这个轨道' }).click();
    await p.waitForFunction(() => /画好了/.test([...document.querySelectorAll('.wb-status')].map((e) => e.textContent).join(' ')), null, { timeout: 120000 });
    await p.waitForTimeout(800);
    await p.evaluate(() => { const v = window.__v; for (const [a, ax] of [[90, 'y'], [90, 'z'], [30, 'vx'], [-20, 'vy']]) v.rotate(a, ax); v.zoom(1.9); v.render(); });
    await scrollTo(p, '#wb-p-wfn', 140);
  } });
  // Code Desk, cheminformatics tab: the built-in sample list through RDKit.js, descriptor table with structure drawings.
  const cheminf = async (p) => {
    await p.click('#ci-sample');
    await p.waitForTimeout(400);
    await p.click('#ci-run');
    await p.waitForFunction(() => document.querySelectorAll('#ci-table tbody tr svg, #ci-table tbody tr img').length >= 6, null, { timeout: 60000 });
    await p.locator('#ci-table tbody tr').nth(1).click();
    await p.waitForTimeout(1200);
  };
  shot('tools-code', 'code/index.html#chem', { wait: 1200, steps: async (p) => { await cheminf(p); await p.evaluate(() => { const t = document.getElementById('ci-table').closest('.cd-box'); window.scrollTo(0, t.getBoundingClientRect().top + scrollY - 80); }); } });
  // Literature Extractor: the demo run (prewritten model replies, everything else computed), agents and reaction table.
  shot('tools-extract', 'extract/index.html', { wait: 1500, steps: async (p) => {
    await p.click('#ex-demo');
    await p.waitForFunction(() => /示范跑完了/.test(document.body.textContent), null, { timeout: 90000 });
    await p.waitForTimeout(2500);
    await scrollTo(p, '#ex-out-h', 120);
  } });
  // Paper Studio: the built-in example (illustrative idea and log) filled into the first tab; nothing is sent anywhere.
  shot('tools-paper', 'paper/index.html', { wait: 1500, steps: async (p) => { await p.getByRole('tab', { name: /写论文/ }).click(); await p.getByRole('button', { name: '填入示例' }).click(); await p.waitForTimeout(800); await p.evaluate(() => window.scrollTo(0, 0)); } });
  shot('tools-api', 'api/index.html', { wait: 2000 });
  shot('tools-download', 'download/index.html', { wait: 2000 });
  // Start with a molecule: caffeine from its Chinese name. The clinic: the ORCA example, diagnosed.
  shot('tools-molecule', 'molecule/index.html?q=' + encodeURIComponent('咖啡因'), { wait: 3500, steps: async (p) => { await p.waitForSelector('#c-spec[data-state=ok]'); await p.evaluate(() => window.scrollTo(0, 420)); } });
  shot('tools-clinic', 'clinic/index.html', { wait: 1500, steps: async (p) => { await p.getByRole('button', { name: 'ORCA 优化没有收敛' }).click(); await p.waitForSelector('.cl-card h3'); await p.evaluate(() => { const c = document.querySelector('.cl-card'); window.scrollTo(0, c.getBoundingClientRect().top + window.scrollY - 90); }); } });
};
