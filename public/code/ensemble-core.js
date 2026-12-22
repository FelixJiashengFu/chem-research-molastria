/* Code Desk & Workbench · same-species conformer thermodynamics.
   Energies in Eh, temperatures in K. No DOM, network or persistence. See tools/ensemble-test.mjs. */
(function (root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const C = node ? require('./code-core.js') : root.MolAstriaCode;
  const TH = node ? require('./thermo-core.js') : root.MolAstriaThermo;
  const limit = { entries: 64, atoms: 1000, file: 20 * 1024 ** 2, total: 48 * 1024 ** 2, points: 81 };
  const defaults = { T: 298.15, std: '1atm', qs: 'grimme', cutoff: 100, qh: false, scale: 1,
    spc: false, unit: 'kcal/mol', start: 200, end: 500, steps: 31 };
  const units = { 'kcal/mol': TH.KCAL, 'kJ/mol': TH.J_TO_AU / 1000 };
  const schema = 'molastria-conformers-v1';
  function fail(code, name = '') { throw Object.assign(new Error(code), { code, file: name }); }
  const inRange = (x, lo, hi) => Number.isFinite(x) && x >= lo && x <= hi;
  const integer = (x, lo, hi) => Number.isSafeInteger(x) && inRange(x, lo, hi);
  const norm = (s) => s.normalize('NFC').toLowerCase();
  const stem = (s) => norm(s).replace(/\.[^.]+$/, '');
  const last = (s, re) => { let v = ''; for (const m of s.matchAll(re)) v = m[1]; return v; };
  const chargePattern = {
    gaussian: /Charge\s*=\s*([+-]?\d+)\s+Multiplicity/gi,
    xtb: /net charge\s+([+-]?\d+)/gi,
    orca: /Total Charge\s+Charge\s+\.+\s*([+-]?\d+)/gi,
    nwchem: /^[ \t]*Charge\s*[:=]\s*([+-]?\d+(?:\.0+)?)[ \t]*$/gim,
    psi4: /\bcharge\s*=\s*([+-]?\d+)/gi,
    qchem: /\$molecule\s*\n\s*([+-]?\d+)\s+\d+/gi,
  };
  function metadata(program, text, energyLabel) {
    const q = chargePattern[program] && last(text, chargePattern[program]);
    let level = '', solvent = '';
    // Only compare explicit identifiers. An absent basis or solvent is not evidence of a match.
    if (program === 'xtb') {
      level = last(text, /:\s+Hamiltonian[ \t]+([\w.+-]+)/gi);
      const call = last(text, /program call[ \t]*:([^\n]*)/gi);
      const sol = /--(alpb|gbsa)\s+(\S+)/i.exec(call);
      if (call) solvent = sol ? sol[1] + ' ' + sol[2] : 'gas';
    } else if (program === 'gaussian') {
      const basis = last(text, /Standard basis:\s+([^\n]+)/gi);
      level = [energyLabel, basis.trim()].filter(Boolean).join(' / ');
    } else if (program === 'nwchem') {
      const basis = last(text, /\*[ \t]+(\S+)[ \t]+on all atoms/gi);
      const xc = last(text, /^[ \t]*(.+?)[ \t]+Method XC Potential/gim);
      level = [xc || energyLabel, basis].filter(Boolean).join(' / ');
    }
    return { charge: q ? Number(q) : null, level, solvent };
  }

  // Accept only one matching, single-frame XYZ for an xTB Hessian without its own coordinates.
  // The optional xtbopt.xyz energy is a useful cross-check against inadvertently swapped files.
  function readOutput(name, text, sidecar) {
    const parsed = C.parseOutput(text);
    if (!parsed.program || !parsed.freqs.length) fail('frequencies', name);
    if ([parsed.normal, parsed.optConverged, parsed.scfConverged].includes(false)) fail('failed', name);
    if (parsed.imaginary.length) fail('imaginary', name);
    const info = TH.fromOutput(text, parsed);
    const job = text.replace(/\r/g, '').slice(parsed.jobStart || 0);
    if (sidecar) {
      if (info.program !== 'xtb' || info.atoms.length) fail('extraXYZ', sidecar.name);
      const xyz = C.parseXYZ(sidecar.text);
      if (xyz.errors.length || xyz.frames !== 1) fail('invalidXYZ', sidecar.name);
      const e = /\benergy:\s*([+-]?\d+\.\d+(?:E[+-]?\d+)?)/i.exec(xyz.comment);
      if (e && Number.isFinite(info.energy) && Math.abs(Number(e[1]) - info.energy) > 1e-6) fail('wrongXYZ', sidecar.name);
      info.atoms = xyz.atoms;
    }
    if (!info.atoms.length) fail(info.program === 'xtb' ? 'missingXYZ' : 'geometry', name);
    const meta = metadata(info.program, job, info.energyLabel);
    return { name, info, ...meta, mult: info.mult, sigma: info.sigma || 1, g: 1, sp: null,
      paired: sidecar?.name || '', normal: parsed.normal, ieee: /IEEE_(?:DIVIDE_BY_ZERO|INVALID|OVERFLOW)/i.test(job) };
  }
  function readFiles(files) {
    if (files.length > limit.entries * 2) fail('tooMany');
    const outputs = new Map(), coords = new Map();
    for (const f of files) {
      if (!/\.(?:log|out|dat|txt|xyz)$/i.test(f.name) || !f.text.trim() || f.text.includes('\0')) fail('file', f.name);
      const map = /\.xyz$/i.test(f.name) ? coords : outputs;
      const key = stem(f.name);
      if (map.has(key)) fail('ambiguous', f.name);
      map.set(key, f);
    }
    for (const [key, f] of coords) if (!outputs.has(key)) fail('extraXYZ', f.name);
    if (!outputs.size || outputs.size > limit.entries) fail('tooMany');
    return [...outputs].map(([key, f]) => readOutput(f.name, f.text, coords.get(key)));
  }
  async function readBlobs(files) {
    if (files.length > 2 * limit.entries) fail('tooMany');
    if (files.some((f) => f.size > limit.file) || files.reduce((n, f) => n + f.size, 0) > limit.total) fail('size');
    const texts = [];
    for (const file of files) texts.push({ name: file.name, text: await file.text() });
    if (texts.some((f) => /\.json$/i.test(f.name))) {
      if (texts.length !== 1) fail('record');
      return restore(texts[0].text);
    }
    return { entries: readFiles(texts), options: { ...defaults } };
  }

  // Imported JSON is data, never precomputed display HTML or a trusted result. Keep an allowlist
  // of primitive input fields and revalidate everything before a fresh calculation in the browser.
  function restore(text) {
    const string = (s) => typeof s === 'string' && s.length <= 512;
    const positive = (v) => Number.isFinite(v) && v > 0;
    const record = (r) => !!r && typeof r === 'object' && !Array.isArray(r);
    let data;
    try { data = JSON.parse(text); } catch { fail('record'); }
    if (data?.schema !== schema || !Array.isArray(data.entries) || !integer(data.entries.length, 1, limit.entries) ||
        !record(data.result?.options) || data.units?.energy !== 'Eh' || data.units?.temperature !== 'K'
        || data.units.geometry !== 'angstrom' || data.units.frequencies !== 'cm-1') fail('record');
    const options = {};
    for (const [key, def] of Object.entries(defaults)) {
      const v = data.result.options[key];
      if (typeof v !== typeof def) fail('record');
      options[key] = v;
    }
    const entries = data.entries.map((r) => {
      if (!record(r) || !record(r.info)) fail('record');
      const { name, paired, normal, ieee, level, solvent, sp, charge, mult, g, sigma } = r;
      const { program, energy, energyLabel, atoms, mass, masses, rotTemps, linear, freqs, pointGroup } = r.info;
      if (![name, paired, level, solvent, energyLabel, pointGroup].every(string) || !name.trim() || ![null, true].includes(normal) ||
          typeof ieee !== 'boolean' || !['xtb','orca','nwchem','gaussian','qchem','psi4','cp2k','pyscf'].includes(program) ||
          ![energy, sp].every((x) => x === null || Number.isFinite(x)) || ![null, true, false].includes(linear) ||
          !Array.isArray(atoms) || !integer(atoms.length, 2, limit.atoms) || !Array.isArray(freqs) ||
          freqs.length > 3 * atoms.length || !freqs.every(positive) || !(mass === null || positive(mass))) fail('record');
      if (masses !== null && (!Array.isArray(masses) || masses.length !== atoms.length || !masses.every(positive))) fail('record');
      if (rotTemps !== null && (!Array.isArray(rotTemps) || ![1, 3].includes(rotTemps.length) || !rotTemps.every(positive))) fail('record');
      const geometry = atoms.map((a) => {
        if (!record(a) || !string(a.el) || !a.el || C.element(a.el) !== a.el || ![a.x, a.y, a.z].every(Number.isFinite)) fail('record');
        return { el: a.el, x: a.x, y: a.y, z: a.z };
      });
      const info = { program, energy, energyLabel, atoms: geometry, mass, masses, rotTemps, linear, freqs, pointGroup,
        sigma: integer(r.info.sigma, 1, 1000) ? r.info.sigma : null, mult: integer(r.info.mult, 1, 1000) ? r.info.mult : null };
      return { name, paired, normal, ieee, level, solvent, sp, charge, mult, g, sigma, info };
    });
    prepare(entries, options);
    return { entries, options };
  }
  function serialize(result, entries, exampleMethod = null) {
    return JSON.stringify({ schema, units: { energy: 'Eh', temperature: 'K', mixing: 'J mol-1 K-1', frequencies: 'cm-1', geometry: 'angstrom', p: 'fraction' },
      example: exampleMethod, entries, result }) + '\n';
  }

  // A TSV copied from a spreadsheet, keyed by full filename. Never zip by line order.
  function singlePoints(text, rows) {
    const values = new Map(), names = new Set(rows.map((r) => r.name));
    for (const line of text.replace(/\r/g, '').split('\n')) {
      if (!line.trim()) continue;
      const [name, token, ...rest] = line.split('\t');
      if (rest.length || !names.has(name) || values.has(name) || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[DE][+-]?\d+)?$/i.test(token?.trim() || '')) fail('tsv', name);
      const sp = Number(token.replace(/[dD]/, 'E'));
      if (!Number.isFinite(sp)) fail('tsv', name);
      values.set(name, sp);
    }
    if (values.size !== rows.length) fail('tsv');
    return rows.map((r) => ({ ...r, sp: values.get(r.name) }));
  }

  // The nonlinear part of the calculation works on absolute G, independent of how it was obtained.
  // Shift both the energies and log weights. Even a population below machine precision must not
  // contaminate the free energy, the entropy of mixing or a nearby conformer's population.
  function boltzmann(items, T) {
    if (!items.length || !inRange(T, 1, 5000)) fail('options');
    for (const r of items) {
      if (!Number.isFinite(r.G) || !Number.isFinite(r.G * TH.J_TO_AU)) fail('energy', r.name);
      if (!integer(r.g, 1, 1000000)) fail('degeneracy', r.name);
    }
    const min = Math.min(...items.map((r) => r.G)), RT = TH.R * T / TH.J_TO_AU;
    const logs = items.map((r) => Math.log(r.g) - (r.G - min) / RT);
    const maxLog = Math.max(...logs);
    const logZ = maxLog + Math.log(logs.reduce((s, x) => s + Math.exp(x - maxLog), 0));
    const rows = items.map((r, i) => ({ ...r, delta: r.G - min, p: Math.exp(logs[i] - logZ) }));
    const mixing = -TH.R * rows.reduce((s, r) => r.p ? s + r.p * Math.log(r.p / r.g) : s, 0);
    return { T, rows, min, G: min - RT * logZ, lowering: RT * logZ, mixing };
  }
  function prepare(entries, options) {
    if (!entries.length || entries.length > limit.entries) fail('tooMany');
    const o = { ...defaults, ...options };
    if (!inRange(o.T, 1, 5000) || !inRange(o.scale, 0.5, 1.5) || !inRange(o.cutoff, 0, 1000) ||
        !['grimme', 'truhlar', 'rrho'].includes(o.qs) || !['1atm', '1M'].includes(o.std) ||
        !Object.hasOwn(units, o.unit) || typeof o.spc !== 'boolean' || typeof o.qh !== 'boolean') fail('options');
    const seen = new Set(), shapes = new Set(), shared = new Map();
    function match(key, value, name) {
      if (shared.has(key) && shared.get(key) !== value) fail(key, name);
      shared.set(key, value);
    }
    const rows = entries.map((r) => {
      const { name, info, charge, mult, g, sigma, sp } = r;
      if (seen.has(norm(name))) fail('ambiguous', name);
      seen.add(norm(name));
      const { atoms, freqs, masses } = info;
      if (atoms.length < 2 || atoms.length > limit.atoms || atoms.some((a) => ![a.x, a.y, a.z].every(Number.isFinite))) fail('geometry', name);
      if (atoms.some((a, i) => !((masses?.[i] ?? TH.massOf(a.el)) > 0))) fail('mass', name);
      if (freqs.some((f) => f < 0)) fail('imaginary', name);
      if (!freqs.length || freqs.some((f) => !Number.isFinite(f) || f <= 0)) fail('frequencies', name);
      if (!Number.isSafeInteger(charge) || !integer(mult, 1, 1000) || !C.checkSpin(atoms, charge, mult).ok) fail('spin', name);
      if (!integer(g, 1, 1000000)) fail('degeneracy', name);
      if (!integer(sigma, 1, 1000)) fail('sigma', name);
      const energy = o.spc ? sp : info.energy;
      if (!Number.isFinite(energy)) fail(o.spc ? 'sp' : 'energy', name);
      match('composition', C.formula(atoms), name);
      match('spinMismatch', charge + '/' + mult, name);
      match('program', info.program, name);
      if (r.level) match('level', norm(r.level), name);
      if (r.solvent) match('solvent', norm(r.solvent), name);
      const shape = atoms.map((a) => [a.el, a.x, a.y, a.z].join(',')).join('|');
      if (shapes.has(shape)) fail('duplicate', name);
      shapes.add(shape);
      const rotor = TH.rotor(atoms, masses);
      const mass = info.mass ?? rotor.mass;
      if (!inRange(mass, 0.01, 1e7)) fail('mass', name);
      if (shared.has('mass') && Math.abs(shared.get('mass') - mass) > 0.001) fail('massMismatch', name);
      if (!shared.has('mass')) shared.set('mass', mass);
      const linear = info.linear ?? rotor.linear;
      if (linear !== rotor.linear || !rotor.rotTemps.every((x) => x > 0 && Number.isFinite(x))) fail('geometry', name);
      if (info.rotTemps && info.rotTemps.length !== (linear ? 1 : 3)) fail('geometry', name);
      if (freqs.length !== 3 * atoms.length - (linear ? 5 : 6)) fail('count', name);
      // Cache the rigid rotor outside the temperature sweep.
      const mol = { ...TH.molOf(info, { mult, sigma, energy }), mass, linear, moments: rotor.moments,
        rotTemps: info.rotTemps || rotor.rotTemps };
      return { name, g, mol };
    });
    return { rows, o, formula: shared.get('composition'), level: shared.get('level') || '' };
  }
  function atTemperature({ rows, o }, T) {
    const opts = { T, conc: o.std === '1M' ? 1 : null, scale: o.scale, qs: o.qs, qh: o.qh,
      hCutoff: o.cutoff, sCutoff: o.cutoff };
    return boltzmann(rows.map(({ name, g, mol }) => {
      const b = TH.compute(mol, opts);
      if (![b.qhG, b.qhH, b.qhTS, b.corr.qhG, b.G].every(Number.isFinite)) fail('geometry', name);
      return { name, g, E: b.energy, correction: b.corr.qhG, G: b.qhG, H: b.qhH, TS: b.qhTS, rrhoG: b.G,
        zpe: b.zpe, low: b.low };
    }), T);
  }
  function snapshot(entries, options = {}) {
    const prepared = prepare(entries, options);
    const { o, formula, level } = prepared;
    return { ...atTemperature(prepared, o.T), formula, level, options: o };
  }
  function calculate(entries, options = {}) {
    const prepared = prepare(entries, options);
    const { o, formula, level } = prepared;
    const result = atTemperature(prepared, o.T);
    if (!inRange(o.start, 1, 5000) || !inRange(o.end, 1, 5000) || o.start >= o.end || !integer(o.steps, 2, limit.points)) fail('sweep');
    const sweep = Array.from({ length: o.steps }, (_, i) => {
      const T = i === o.steps - 1 ? o.end : o.start + (o.end - o.start) * i / (o.steps - 1);
      const r = T === o.T ? result : atTemperature(prepared, T);
      return { T: r.T, G: r.G, p: r.rows.map((row) => row.p) };
    });
    return { ...result, formula, level, options: o, sweep };
  }

  // Preserve negative numbers as numbers. Quote strings and neutralise spreadsheet formula prefixes,
  // even behind whitespace or control characters in a filename.
  function cell(x) {
    if (typeof x === 'number' && Number.isFinite(x)) return String(x);
    const s = String(x ?? '');
    return '"' + (/^[\s\x00-\x1f]*[=+\-@＝＋－＠]/u.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"';
  }
  const csv = (rows) => rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
  function resultsCSV(result, entries) {
    const o = result.options;
    return csv([
      ['file', 'formula', 'program', 'level', 'solvent', 'paired_xyz', 'charge', 'mult', 'sigma', 'g', 'T_K', 'standard', 'entropy',
        'qh_H', 'cutoff_cm-1', 'scale', 'E_freq_Eh', 'SP_enabled', 'E_used_Eh', 'ZPE_Eh', 'H_Eh', 'TS_Eh', 'G_minus_E_Eh',
        'G_Eh', 'G_RRHO_Eh', 'deltaG_kcal_mol', 'deltaG_kJ_mol', 'population', 'ensemble_G_Eh', 'S_mix_J_mol_K', 'termination', 'IEEE_flag'],
      ...result.rows.map((r, i) => {
        const src = entries[i];
        return [r.name, result.formula, src.info.program, src.level, src.solvent, src.paired, src.charge, src.mult, src.sigma, r.g, o.T,
          o.std, o.qs, o.qh, o.cutoff, o.scale, src.info.energy, o.spc, r.E, r.zpe, r.H, r.TS, r.correction, r.G, r.rrhoG,
          r.delta * TH.KCAL, r.delta * TH.J_TO_AU / 1000, r.p, result.G, result.mixing, src.normal ? 'normal' : 'unconfirmed', src.ieee];
      }),
    ]);
  }
  function sweepCSV(result) {
    return csv([['T_K', 'ensemble_G_Eh', ...result.rows.map((r) => 'p_' + r.name)], ...result.sweep.map((s) => [s.T, s.G, ...s.p])]);
  }
  const api = { limit, defaults, units, readFiles, readBlobs, readOutput, serialize, restore, singlePoints, boltzmann, snapshot, calculate, resultsCSV, sweepCSV };
  if (node) module.exports = api;
  else root.MolAstriaEnsemble = api;
})(globalThis);
