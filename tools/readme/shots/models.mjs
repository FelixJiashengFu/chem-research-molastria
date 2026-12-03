// README screenshots for the "models" part. shot(name, path, options): see ../shots.mjs.
// Puts an element's top just below the sticky header (about 70 px tall).
const scrollTo = (page, sel, offset = 90) => page.evaluate(([s, o]) => {
  const el = document.querySelector(s);
  if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - o);
}, [sel, offset]);
// Explainer modules: #c-<chapter> opens the chapter; then bring one of its demos (id demo-<id>) into view. The
// chapter picker sticks under the header down to about 128 px, so the demo card goes just below it.
const demo = (id, offset = 136, extra) => async (p) => {
  await p.waitForSelector(`#demo-${id}`, { timeout: 15000 });
  await p.waitForTimeout(1200);
  await scrollTo(p, `#demo-${id}`, offset);
  if (extra) {
    await extra(p);
    await scrollTo(p, `#demo-${id}`, offset); // clicking a button may scroll the page
  }
};
// Set a demo's controls: selects get a change event, sliders and checkboxes an input event (the readers listen on the demo).
const setCtl = (page, id, vals) => page.evaluate(([id, vals]) => {
  const el = document.getElementById(`demo-${id}`);
  for (const [k, v] of Object.entries(vals)) {
    const inp = el.querySelector(`[data-k="${k}"]`);
    if (!inp) continue;
    if (inp.type === 'checkbox') inp.checked = !!v; else inp.value = String(v);
    inp.dispatchEvent(new Event(inp.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  }
}, [id, vals]);
const clickText = async (page, scope, text, n = 1) => {
  for (let i = 0; i < n; i++) { await page.locator(scope).getByRole('button', { name: text, exact: true }).first().click(); await page.waitForTimeout(350); }
};

export default (shot) => {
  // Window ①: the six model windows, then model, SMILES and RDKit's numbered drawing of FEC.
  shot('models-model-api', 'models/index.html#charged', { wait: 3000, steps: async (p) => { await p.waitForTimeout(3500); await scrollTo(p, '#m-tabs', 90); } });
  // AI Lab with its synthetic demo data (the status bar keeps the "合成演示数据" chip once the banner is closed).
  shot('models-lab', 'lab/index.html', { wait: 3000, steps: async (p) => { await p.click('#hero-demo'); await p.waitForTimeout(2500); await p.click('#demo-close').catch(() => {}); await p.waitForTimeout(300); } });
  // Bayesian optimisation, seed 3: EI climbs the broad local peak first, then finds the narrow global one by experiment 10.
  shot('models-chemml', 'chem-ml/index.html#c-bo', { wait: 2500, steps: demo('bo', 136, async (p) => { await setCtl(p, 'bo', { seed: 3 }); await p.waitForTimeout(300); await clickText(p, '#demo-bo', '做下一个实验', 7); }) });
  shot('models-nequip', 'nequip/index.html#c-irreps', { wait: 2500, steps: demo('sh', 136, (p) => setCtl(p, 'sh', { l: '2', m: 1, a: 30, b: 35 })) });
  shot('models-world', 'world-models/index.html#c-earth', { wait: 2500, steps: demo('lorenz') });
  shot('models-scimodels', 'scimodels/index.html', { wait: 2000, steps: async (p) => { await p.waitForTimeout(1000); await scrollTo(p, '#sm-prices', 80); } });
};
