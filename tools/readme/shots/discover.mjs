// README screenshots for the "discover" part. shot(name, path, options): see ../shots.mjs.
// Puts an element's top just below the sticky header (about 70 px tall).
const scrollTo = (page, sel, offset = 90) => page.evaluate(([s, o]) => {
  const el = document.querySelector(s);
  if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - o);
}, [sel, offset]);

export default (shot) => {
  // Home: the hero with the figure book (first page: the IR spectrum of acetone).
  shot('discover-home', 'index.html', { wait: 3500 });
  // Databases catalogue: the hero with the cube, the counts and the topic sidebar.
  shot('discover-atlas', 'atlas/index.html', { wait: 2500 });
  // Network query: the graph centred on "DFT" and its panel of related concepts and sources.
  shot('discover-network', 'hub/network.html?q=DFT', { wait: 3000, steps: async (p) => { await p.waitForTimeout(1500); await scrollTo(p, '#graphTitle', 100); } });
  // Research atlas (embedded app): the North American quantum-chemistry collaboration map. The page footer is hidden
  // so the frame fills the screen; thousands of thin lines need a lower quality to stay under 190 KB.
  shot('discover-research', 'research-atlas/index.html#/na-quantum-chem-map/', { wait: 5000, quality: 0.6, steps: async (p) => { await p.addStyleTag({ content: '.cr-legal{display:none!important}' }); } });
  // U of T: the hand-laid relationship map.
  shot('discover-toronto', 'toronto/index.html', { wait: 2500, steps: async (p) => { await p.waitForTimeout(800); await scrollTo(p, '#to-map-h', 90); } });
  // News: the ILMlip item's demo (ns/day vs number of atoms), mounted at once instead of on scroll.
  shot('discover-news', 'news/index.html', { wait: 2000, steps: async (p) => { await p.evaluate(() => window.MOLASTRIA_NEWS_START && window.MOLASTRIA_NEWS_START()); await p.waitForTimeout(1500); await scrollTo(p, '#demo-ilmlip-mdtime', 80); } });
};
