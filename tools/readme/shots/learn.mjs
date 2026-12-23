// README screenshots for the "learn" part. shot(name, path, options): see ../shots.mjs.
export default (shot) => {
  const to = (sel, up = 90) => async (page) => {
    await page.waitForSelector(sel, { timeout: 30000 });
    await page.waitForTimeout(800);
    await page.evaluate(({ sel, up }) => { const el = document.querySelector(sel); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - up); }, { sel, up });
  };
  const by = (y) => async (page) => { await page.evaluate((y) => window.scrollTo(0, y), y); };
  shot('learn-chemistry', 'chemistry/physical/index.html#c-gases', { steps: to('#demo-maxwell', 158), wait: 2500 });
  shot('learn-handbook', 'manual/index.html#p14b-cat12', { steps: by(260), wait: 2500 });
  // Seeded Math.random so the scattered start (and so the relaxed pose) is the same every run.
  const seed = (page, n = 7) => page.evaluate((n) => { let x = n; Math.random = () => (x = (x * 16807) % 2147483647) / 2147483647; }, n);
  const vsepr = (i, n, turn = [0, 0]) => async (page) => {
    await page.waitForSelector('#vs-levels button');
    await seed(page, n);
    await page.locator('#vs-levels button').nth(i).click();
    await page.waitForTimeout(400);
    await page.click('#vs-auto');
    await page.waitForTimeout(2500);
    if (turn[0] || turn[1]) {
      const b = await page.locator('#vs-cv').boundingBox();
      await page.mouse.move(b.x + 40, b.y + 40);
      await page.mouse.down();
      await page.mouse.move(b.x + 40 + turn[0], b.y + 40 + turn[1], { steps: 10 });
      await page.mouse.up();
    }
  };
  shot('learn-playground', 'qchem/index.html#play-vsepr', { steps: vsepr(8, 11, [30, 30]), wait: 1500 });
  shot('learn-shelf', 'shelf/index.html', { steps: by(330), wait: 3000 });
  shot('learn-programming', 'programming/index.html#code-fortran', { steps: async (page) => { await page.waitForTimeout(500); await to('#pl-code-h', 100)(page); }, wait: 2500 });
  // three.js comes from jsDelivr and the mascot is built from voxels after it loads.
  shot('learn-pet', 'pet/index.html', { wait: 6000 });
  // Start here: one route open, two of its steps ticked.
  shot('learn-start', 'start/index.html#path-dft', { wait: 1500, store: { 'molastria-dft': JSON.stringify({ seen: ['why', 'ks'] }) }, steps: by(260) });
};
