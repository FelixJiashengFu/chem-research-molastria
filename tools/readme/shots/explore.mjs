// README screenshots for the "explore" part. shot(name, path, options): see ../shots.mjs.
// Puts an element's top just below the sticky header (about 70 px tall).
const scrollTo = (page, sel, offset = 90) => page.evaluate(([s, o]) => {
  const el = document.querySelector(s);
  if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - o);
}, [sel, offset]);
// Explainer modules: #c-<chapter> opens the chapter, then one of its demos (id demo-<id>) is brought into view. extra(page)
// runs first (pick a preset, press play); the scroll comes last because the chapter above can still reflow. target / toff
// scroll to another element of the demo instead. The sticky chapter bar (about 60 px under the header) shows the chapter title.
const demo = (id, offset = 90, extra, target, toff = 90) => async (p) => {
  await p.waitForSelector(`#demo-${id}`, { timeout: 15000 });
  await p.waitForTimeout(1200);
  if (extra) await extra(p);
  await scrollTo(p, target || `#demo-${id}`, target ? toff : offset);
};

export default (shot) => {
  // Spectra hall: the FTIR method page with its computed IR spectrum of ethanol (B3LYP/def2-SVP) and the band markers.
  shot('explore-spectra', 'spectra/index.html#m-ir', { wait: 2500, steps: async (p) => { await p.waitForTimeout(1500); await scrollTo(p, '#sp-m-title', 100); } });
  // NMR walkthrough: the ethyl crotonate example stepped to 5 / 14 (the 15.5 Hz dq read as an E alkene), spectrum,
  // partial structure and the step card all filled in. The player is an iframe, so its own "next" button is pressed.
  shot('explore-walkthrough', 'nmr/walkthrough/index.html#ex=ethyl-crotonate', { wait: 2000, steps: async (p) => {
    await p.waitForTimeout(3000);
    const f = p.frameLocator('#nw-stage-block iframe');
    for (let i = 0; i < 6; i++) { await f.locator('#next').click(); await p.waitForTimeout(500); }
    await scrollTo(p, '#nw-stage-block iframe', 76);
  } });
  // Group theory: the point-group flow chart for benzene, the path to D6h drawn in gold (the 3D view sits above it).
  shot('explore-group-theory', 'group-theory/index.html#c-pointgroups', { wait: 2000, steps: demo('flow', 90, async (p) => {
    await p.locator('#demo-flow button', { hasText: '苯' }).first().click();
    await p.waitForTimeout(800);
  }, '#demo-flow .gt-flow-wrap', 138) });
  // Optics: the Huygens wave tank (single slit, live) with the screen intensity and the phasor diagram.
  shot('explore-optics', 'optics/index.html#c-waves', { wait: 3000, steps: demo('tank') });
  // Reaction kinetics: NEB on the Müller–Brown surface after 3000 steps, then 3000 more with the climbing image on S1.
  shot('explore-reaction', 'reaction/index.html#c-paths', { wait: 2500, steps: demo('neb', 90, async (p) => {
    const run = p.locator('#demo-neb button', { hasText: '直接跑 3000 步' });
    await run.click(); await p.waitForTimeout(400);
    await p.locator('#demo-neb label', { hasText: '爬坡像' }).click(); await p.waitForTimeout(300);
    await run.click(); await p.waitForTimeout(400);
  }) });
  // Photochemistry: the conical intersection, two adiabatic surfaces and a loop around the tip (geometric phase π).
  shot('explore-photochem', 'photochem/index.html#c-ci', { wait: 2000, steps: demo('cone') });
  // Electromagnetism: field lines of a +1 / −1 pair over the potential, flux read out by Gauss's law.
  shot('explore-em', 'em/index.html#c-maxwell', { wait: 2000, steps: demo('fieldlines') });
  // Molecular dynamics: the 2D Lennard-Jones box running under a Langevin thermostat, with g(r) and the MSD.
  shot('explore-md', 'md/index.html#c-basics', { wait: 3000, steps: demo('box') });
  // Heat, statistics and fluids: the 128 × 128 Ising model at T = 2.27 with Wolff updates (critical clusters).
  shot('explore-macro', 'macro/index.html#c-critical', { wait: 3000, steps: demo('ising', 90, async (p) => {
    await p.locator('#demo-ising select[data-k="Lsel"]').selectOption('128');
    await p.locator('#demo-ising select[data-k="alg"]').selectOption('wolff');
    await p.locator('#demo-ising button', { hasText: 'T = 2.27' }).click();
    await p.locator('#demo-ising button', { hasText: '播放' }).click();
    await p.waitForTimeout(7000);
  }) });
};
