// README screenshots for the "extra" part. shot(name, path, options): see ../shots.mjs.
// Variety: dark theme, English UI and phone width, so the gallery shows the site is not only light, Chinese and wide.
// Puts an element's top just below the sticky header (about 70 px tall).
const scrollTo = (page, sel, offset = 90) => page.evaluate(([s, o]) => {
  const el = document.querySelector(s);
  if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - o);
}, [sel, offset]);
// Explainer modules: #c-<chapter> opens the chapter, then one of its demos (id demo-<id>) is brought into view.
// target: scroll to an element inside the demo instead (on a phone the figure sits below the controls).
const demo = (id, offset = 136, extra, target) => async (p) => {
  await p.waitForSelector(`#demo-${id}`, { timeout: 15000 });
  await p.waitForTimeout(1200);
  if (extra) await extra(p);
  await scrollTo(p, target || `#demo-${id}`, offset);
};
// Home: jump the figure book to plate i (the belt chips) and let the page curl finish.
const plate = (i) => async (p) => {
  await p.waitForSelector('#hero-stage .st-chip', { timeout: 15000 });
  await p.waitForTimeout(800);
  await p.evaluate((i) => document.querySelector(`#hero-stage .st-chip[data-i="${i}"]`)?.click(), i);
  await p.waitForTimeout(2600);
};
const PHONE = { width: 390, height: 844, outWidth: 780 };

export default (shot) => {
  // Dark home: the figure book turned to plate 03, hydrogen 3d |psi| in the xz plane (the light home shows plate 01).
  shot('extra-dark-home', 'index.html', { theme: 'dark', wait: 3000, steps: plate(2) });
  // Dark explainer: the quasiparticles ARPES demo, the phonon kink in A(k, w) with the bare band and the peak position.
  shot('extra-dark-quasi', 'quasiparticles/index.html#c-measure', { theme: 'dark', wait: 2500, steps: demo('arpes') });
  // Dark bookshelf, covers out (the light shot shows spines).
  shot('extra-dark-shelf', 'shelf/index.html', { theme: 'dark', wait: 3000, store: { 'molastria-shelf-view': { view: 'cover' } } });
  // English UI: the chemistry halls, first two groups of cards.
  shot('extra-en-chemistry', 'chemistry/index.html', { lang: 'en', wait: 2500, steps: async (p) => { await p.waitForTimeout(800); await scrollTo(p, '#chm-halls', 80); } });
  // English UI: group theory, the wallpaper-group demo (p4gm, coloured by operation).
  shot('extra-en-group-theory', 'group-theory/index.html#c-crystals', { lang: 'en', wait: 2500, steps: demo('wallpaper') });
  // Phone (390 x 844): the home page's first screen.
  shot('extra-phone-home', 'index.html', { ...PHONE, wait: 3500 });
  // Phone: the realms-of-physics graph with "electronic structure theory" selected and its card below.
  shot('extra-phone-realms', 'physics-realms/index.html#n-qchem', { ...PHONE, wait: 3000, steps: async (p) => { await p.waitForTimeout(3000); await scrollTo(p, '#pr-graph-wrap', 110); } });
};
