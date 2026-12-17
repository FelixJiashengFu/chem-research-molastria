// MolAstria 开放数据接口：把各栏目的数据文件整理成带版本号的静态 JSON（public/api/v1/），
// 并生成 chemdb-agent 随包的资源目录（同一份来源，不会再差出一截）。
//
//   node tools/build-api.mjs           写文件
//   node tools/build-api.mjs --check   只比对，不写；有出入就以非零状态退出（tools/api-test.mjs 用）
//
// 输出只取决于仓库里的数据，不带生成时间：同样的源码得到同样的文件。日期用各数据文件自己的核对日期。
// 改接口的字段时：加字段不用动版本；删字段、改字段含义要出 v2（新目录），v1 保留。
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = 'public/api/v1';
const SITE = 'https://molastria.com';
const BASE = `${SITE}/api/v1`;
const COMPUTE = 'https://api.molastria.com/v1'; // the compute API for programs (deploy/account-worker.js), described in llms.txt
const SCHEMA = '1.0';

const LICENSE = {
  id: 'CC-BY-4.0',
  name: 'Creative Commons Attribution 4.0 International',
  url: 'https://creativecommons.org/licenses/by/4.0/',
  attribution: 'MolAstria (https://molastria.com)',
  scope: {
    zh: '适用于 MolAstria 自己整理和撰写的内容：条目的选取与分类、中英文说明、核对记录。第三方的名称、标题、链接和价格属于各自的权利人，这里只作事实引用。',
    en: 'Covers what MolAstria compiled and wrote: the selection and classification of entries, the Chinese and English descriptions, and the verification records. Third-party names, titles, links and prices belong to their owners and are cited here as facts.',
  },
};

/** Load browser data files (`window.X = …`) without a DOM. */
function load(...files) {
  const window = {};
  for (const f of files) new Function('window', readFileSync(join(ROOT, f), 'utf8'))(window);
  return window;
}

const en = JSON.parse(readFileSync(join(ROOT, 'i18n/en.json'), 'utf8'));
/** { zh, en } for interface text whose English lives in i18n/en.json; `en` is left out when there is no translation. */
const both = (zh) => (en[zh] ? { zh, en: en[zh] } : { zh });
const pair = ([zh, e]) => ({ zh, en: e });
const table = (obj) => Object.entries(obj).map(([id, v]) => ({ id, ...pair(v) }));
const rows = (list) => list.map(([id, zh, e]) => ({ id, zh, en: e }));
/** Drop undefined values so optional fields simply do not appear. */
const tidy = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

function resources() {
  const { CHEMDB_CONTENT: c } = load('public/atlas/resources.js');
  const cats = new Map();
  for (const r of c.resources) {
    const cat = cats.get(r.category_code) || { code: r.category_code, ...both(r.category), count: 0 };
    cat.count++;
    cats.set(r.category_code, cat);
  }
  const items = c.resources.map((r) => ({
    number: r.number,
    name: r.name,
    url: r.url,
    page: `${SITE}/atlas/#resources/${r.number}`,
    category_code: r.category_code,
    description: both(r.description),
    access: both(r.access),
    // How chemdb-agent (the MCP server) reaches this resource: adapter / optimade = queryable, catalog = listed only.
    agent_integration: r.integration,
  }));
  return {
    body: {
      updated: c.date,
      count: items.length,
      categories: [...cats.values()].sort((a, b) => a.code.localeCompare(b.code)),
      items,
    },
    // Same order and fields the agent has always used (Chinese, with its own integration notes).
    agent: { source: `${BASE}/resources.json`, updated: c.date, resources: c.resources },
    title: { zh: '资源目录：数据库、软件、数据集与课程', en: 'Resource catalogue: databases, software, datasets and courses' },
    page: `${SITE}/atlas/`,
  };
}

function journals() {
  const { MOLASTRIA_JOURNALS: j } = load('public/journals/journals-data.js');
  const ISSN = { p: 'print', e: 'electronic' };
  const items = j.journals.map((x) => tidy({
    id: x.id,
    name: x.name,
    name_zh: x.zh,
    abbreviation: x.abbr,
    short: x.short,
    page: `${SITE}/journals/#${encodeURIComponent(x.id)}`,
    category: x.cat,
    publisher: x.pub,
    issn: x.issn?.map(([t, value]) => ({ type: ISSN[t] || t, value })),
    open_access: x.oa,
    article_types: x.types,
    links: x.links,
    // Each note names the official pages it was taken from.
    guidance: Object.fromEntries(Object.entries(x.f || {}).map(([k, f]) => [k, tidy({
      zh: f.zh,
      en: f.en,
      sources: (f.src || []).map((s) => (x.links?.[s] ? { link: s, url: x.links[s] } : { id: s, zh: j.sources[s][0], en: j.sources[s][1], url: j.sources[s][2] })),
    })])),
  }));
  return {
    body: {
      updated: j.checked,
      count: items.length,
      categories: rows(j.categories),
      publishers: table(j.publishers),
      open_access_models: table(j.oaModels),
      article_types: table(j.types),
      guidance_fields: rows(j.fields),
      link_names: table(j.linkNames),
      items,
    },
    title: { zh: '期刊投稿指南：计算化学相关期刊与预印本平台', en: 'Journal guide: computational-chemistry journals and preprint servers' },
    page: `${SITE}/journals/`,
  };
}

function scimodels() {
  const { MOLASTRIA_SCIMODELS: s } = load('public/scimodels/scimodels-data.js');
  const items = s.models.map((m) => tidy({
    id: m.slug,
    resource_number: m.n,
    name: m.name,
    name_en: m.nameEn,
    page: `${SITE}/scimodels/#${encodeURIComponent(m.slug)}`,
    group: m.group,
    organisation: m.org,
    year: m.year,
    size: m.size,
    licence: m.licence,
    access: m.access,
    cost: m.cost,
    what: m.what,
    special: m.special,
    input: m.input,
    output: m.output,
    limits: m.limits,
    links: tidy({ hugging_face: m.hf, more_hugging_face: m.hfMore, code: m.code, announcement: m.announce }),
    try_online: m.try,
    try_online_none: m.tryNone,
  }));
  const prices = {
    updated: s.prices.checked,
    unit: { zh: '每百万 token 的官方标准价', en: 'Official list price per million tokens' },
    exchange_rate: { cny_per_usd: s.prices.rate.cny, date: s.prices.rate.date, source: s.prices.rate.src, label: s.prices.rate.label },
    items: s.prices.rows.map((p) => tidy({
      id: p.id,
      model: p.model,
      model_en: p.modelEn,
      science_model: p.slug,
      provider: p.provider,
      tier: p.tier,
      currency: p.cur,
      input: p.in,
      output: p.out,
      note: p.note,
      source: p.src,
    })),
  };
  return {
    body: { updated: s.checked, count: items.length, groups: rows(s.groups), access_kinds: table(s.access), items, prices },
    title: { zh: '科学大模型：模型卡与官方价格对比', en: 'Science foundation models: model cards and official prices' },
    page: `${SITE}/scimodels/`,
  };
}

function videos() {
  const { MOLASTRIA_VIDEOS: v } = load('public/videos/videos-data.js');
  const PLATFORM = { yt: 'youtube', bili: 'bilibili' };
  const link = (x) => (x.p === 'yt'
    ? (x.k === 'playlist' ? `https://www.youtube.com/playlist?list=${encodeURIComponent(x.id)}` : `https://www.youtube.com/watch?v=${encodeURIComponent(x.id)}`)
    : `https://www.bilibili.com/video/${encodeURIComponent(x.id)}/`);
  const items = v.items.map((x) => tidy({
    id: x.id,
    platform: PLATFORM[x.p] || x.p,
    kind: x.k,
    url: link(x),
    page: `${SITE}/videos/#v-${encodeURIComponent(x.id)}`,
    title: x.title,
    channel: x.channel,
    topic: x.topic,
    language: x.lang,
    subtitles: x.subs,
    level: x.level,
    parts: x.parts,
    duration: x.duration,
    year: x.year,
    official_upload: x.official,
    reupload: x.reupload,
    original: x.original,
    software: x.sw,
    embeddable: x.embed === false ? false : undefined,
    note: x.note,
  }));
  return {
    body: { updated: v.checked, count: items.length, topics: v.topics.map(({ id, zh, en: e }) => ({ id, zh, en: e })), items },
    title: { zh: '教学视频：YouTube 与哔哩哔哩上的课程和教程', en: 'Teaching videos: courses and tutorials on YouTube and Bilibili' },
    page: `${SITE}/videos/`,
  };
}

function terms() {
  const { MolAstriaTerms: t } = load('public/search-terms.js');
  const { CHEMDB_CONTENT: c } = load('public/atlas/resources.js');
  return {
    // No date of its own: it changes with the catalogue it serves.
    body: { updated: c.date, count: t.groups.length, items: t.groups.map((g) => ({ terms: g })) },
    title: { zh: '中英术语表：互为同义的计算化学术语', en: 'Term table: computational-chemistry synonyms in Chinese and English' },
    page: `${SITE}/`,
  };
}

/** JSON Schema inferred from the data itself, so the description cannot drift from what is served. */
function schemaOf(samples, depth = 0) {
  const kinds = new Set(samples.map((v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'number' ? (Number.isInteger(v) ? 'integer' : 'number') : typeof v)));
  if (kinds.has('integer') && kinds.has('number')) kinds.delete('integer');
  if (kinds.size > 1) return { type: [...kinds].sort() };
  const [kind] = kinds;
  if (kind === 'array') {
    const inner = samples.flat();
    return inner.length && depth < 6 ? { type: 'array', items: schemaOf(inner, depth + 1) } : { type: 'array' };
  }
  if (kind === 'object') {
    if (depth >= 6) return { type: 'object' };
    const keys = [...new Set(samples.flatMap(Object.keys))];
    // Maps keyed by an id (journal links, guidance fields) would list every id: describe their values instead.
    if (keys.length > 24) return { type: 'object', additionalProperties: schemaOf(samples.flatMap(Object.values), depth + 1) };
    const required = keys.filter((k) => samples.every((o) => k in o));
    return tidy({
      type: 'object',
      properties: Object.fromEntries(keys.map((k) => [k, schemaOf(samples.filter((o) => k in o).map((o) => o[k]), depth + 1)])),
      required: required.length ? required : undefined,
    });
  }
  return { type: kind };
}

// The compute API (account service, deploy/account-worker.js). Written by hand: it is not static data.
// tools/account-test.ts checks these lists against what the service itself offers.
const CRYSTAL_MODELS = ['chgnet', 'mace-mp-small', 'crystal-emt'];
const COMPUTE_MODELS = ['uma-s-1p2p1', 'uma-s-1p2', 'uma-s-1p2p1-ft-d4rev', 'uma-s-1p1', 'allscaip-md-conserving-all-omol', 'allscaip-md-direct-all-omol',
  'esen-sm-conserving-all-omol', 'esen-sm-direct-all-omol', 'esen-md-direct-all-omol', 'ani-2x',
  'gfn2-xtb', 'gfn2-xtb-alpb-water', 'gfn1-xtb', 'gfn-ff', 'openmm-amber14', 'quacc-gfn2', 'quacc-psi4', 'quacc-emt', 'aimnet2', 'phonopy-emt', 'molnextr', 'decimer', 'dbcata', ...CRYSTAL_MODELS];
const COMPUTE_JOBS = ['sp', 'opt', 'freq', 'conf', 'scan', 'md', 'rxn', 'ts', 'neb', 'ipea', 'spin', 'bde', 'pa', 'pmd', 'qflow', 'qslab', 'phon', 'ocsr', 'docseg', 'adsgen', 'crystal'];
const COMPUTE_NOTE = "The compute is the RTX 2080 in the site owner's computer: best effort, and it may be offline. Do not build anything with a deadline on it.";
function computePaths() {
  const server = [{ url: COMPUTE.replace(/\/v1$/, ''), description: 'Account service (the compute API)' }];
  const json = (ref, description = 'OK') => ({ description, content: { 'application/json': { schema: { $ref: `#/components/schemas/${ref}` } } } });
  const refused = { 401: json('ComputeError', 'No key, or a key that is not valid'), 429: json('ComputeError', 'Out of uses for today (quota_exceeded), a job already queued or running (job_in_progress), or the API as a whole is at its total for today (api_busy)'), 503: json('ComputeError', 'The GPU is offline (offline) or the API is switched off (unavailable)') };
  const secured = [{ apiKey: [] }];
  const paths = {
    '/v1/status': { servers: server, get: { operationId: 'computeStatus', tags: ['compute'], summary: 'Whether the GPU answered the last probe and how often it was online over the last 7 days. No key.', security: [], responses: { 200: json('ComputeStatus') } } },
    '/v1/me': { servers: server, get: { operationId: 'computeMe', tags: ['compute'], summary: "The key's tier and today's uses", security: secured, responses: { 200: json('ComputeMe'), 401: refused[401] } } },
    '/v1/models': { servers: server, get: { operationId: 'computeModels', tags: ['compute'], summary: 'Models, the calculations each one does, what each calculation costs, and whether the GPU is online', security: secured, responses: { 200: json('ComputeModels'), 401: refused[401] } } },
    '/v1/jobs': { servers: server, post: {
      operationId: 'computeSubmit', tags: ['compute'], summary: 'Queue a calculation; answers at once with the job id. Poll GET /v1/jobs/{id}.', security: secured,
      requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ComputeJobRequest' }, example: { smiles: 'CCO', job: 'opt', model: 'uma-s-1p2p1' } } } },
      responses: { 200: json('ComputeJob', 'A result the service had already computed (cached: true)'), 202: json('ComputeJob', 'Queued'), 400: json('ComputeError', 'A field is missing or outside its range'), 403: json('ComputeError', 'A model whose licence does not allow the API (licence)'), ...refused },
    } },
    '/v1/jobs/{id}': { servers: server, get: {
      operationId: 'computeJob', tags: ['compute'], summary: 'The state of a job: queued, running, done (with result) or error. Finished jobs are kept for an hour.', security: secured,
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-f]{16}$' } }],
      responses: { 200: json('ComputeJob'), 401: refused[401], 404: json('ComputeError', 'No such job'), 503: refused[503] },
    } },
  };
  const usage = { type: 'object', description: "Today's uses of the account (shared with what it runs on the site).", properties: { used: { type: 'integer' }, limit: { type: 'integer' }, remaining: { type: 'integer' }, reset: { type: 'integer', description: 'Unix time at which the count starts again' } }, required: ['used', 'limit', 'remaining', 'reset'] };
  const note = { type: 'object', description: COMPUTE_NOTE, properties: { zh: { type: 'string' }, en: { type: 'string' } } };
  const schemas = {
    ComputeUsage: usage,
    ComputeError: { type: 'object', properties: { error: { type: 'object', properties: {
      code: { type: 'string', description: 'For programs.', examples: ['unauthorized', 'invalid_request', 'quota_exceeded', 'job_in_progress', 'offline', 'api_busy', 'licence', 'not_found', 'too_many_requests', 'region', 'unavailable'] },
      message: { type: 'string', description: 'English' }, message_zh: { type: 'string', description: 'Chinese' } }, required: ['code', 'message', 'message_zh'] } }, required: ['error'] },
    ComputeJobRequest: { type: 'object', description: 'Exactly one of smiles and xyz (a reaction brings its species in params.reaction instead; protein MD its PDB ID in params.pdb_id; qflow, qslab, phon, crystal, ocsr, docseg and adsgen their inputs in params). Molecules support up to 30 heavy atoms and 120 atoms. Periodic crystals support up to 128 atoms.', properties: {
      job: { type: 'string', enum: COMPUTE_JOBS, default: 'ipea', description: 'sp single point, opt optimisation, freq frequencies and thermochemistry, conf conformer search, scan dihedral scan, md molecular dynamics, rxn reaction energy, ts transition-state search from a guess (Sella saddle point, harmonic frequencies, IRC both ways; xyz only, at most 50 atoms), neb the same from reactant and product (xyz is the reactant, params.product_xyz the product with the same atoms in the same order; IDPP, NEB, climbing-image NEB, then Sella), ipea ionisation energy and electron affinity, spin spin-state gaps, bde bond dissociation energy, pa proton affinity, pmd protein molecular dynamics (model openmm-amber14 only: Amber ff14SB + implicit water on a PDB entry), qflow a batch of up to 8 molecules through one quacc recipe (models quacc-gfn2 and quacc-psi4), qslab surface energies of an fcc metal from the EMT bulk-to-slabs flow of quacc (model quacc-emt), phon phonons of a crystal with phonopy (spglib space group and standardised cell, optional relaxation, finite displacements, band structure along the seekpath path, DOS, Cv / S / F against T, an imaginary-mode flag; models uma-s-1p2p1, uma-s-1p2 and uma-s-1p1 through their inorganic-materials task omat, and phonopy-emt for the fcc metals Al Cu Ag Au Ni Pd Pt), ocsr drawn structures in images to SMILES, molfile and a confidence per image (model molnextr: MolNexTR, Apache-2.0; model decimer: DECIMER, MIT, models CC BY 4.0, with a hand-drawn model), docseg every structure on one page image found by DECIMER Segmentation and read by DECIMER, each with its box (model decimer), adsgen adsorption structures of one adsorbate at every distinct site of a bimetallic slab, generated by DBCata (Huo & Cao, Nat. Commun. 2026) and scored with the oc20 task of UMA-S 1.1 (model dbcata, its training domain only). The crystal job predicts energy, forces and stress for a periodic structure, optionally relaxing positions or the cell. GET /v1/models says which model does which.' },
      model: { type: 'string', enum: COMPUTE_MODELS, default: 'uma-s-1p2p1' },
      smiles: { type: 'string', maxLength: 200 }, xyz: { type: 'string', maxLength: 12000, description: 'Standard XYZ text: atom count, a comment line, then "symbol x y z" lines.' },
      charge: { type: 'integer', minimum: -2, maximum: 2, default: 0 }, spin: { type: 'integer', minimum: 1, maximum: 4, default: 1, description: 'Spin multiplicity. Models that are not "charged" take 0 and 1 only.' },
      params: { type: 'object', description: 'Per job, all optional unless marked: opt {fmax}; freq {temperature, symmetry}; conf {n, temperature, window_kcal}; scan {atoms (required, four atom indices), start, end, points}; md {temperature, timestep_fs, steps, friction}; rxn {reaction (required, reaction SMILES), thermo, temperature}; ts {fmax (0.001-0.05, default 0.01), irc (default true), irc_steps (10-200 per direction, default 60)} costs 5 uses; neb {product_xyz (required), images (3-11, default 7), fmax, irc, irc_steps} costs 8 uses; ipea {mode}; spin {spins}; bde {bond (required, two atom indices), thermo, temperature}; pa {site (required, atom index), mode, thermo, temperature}; pmd {pdb_id (required, e.g. 1L2Y), chains (e.g. A; empty for every protein chain), ps (1-100, default 20; over 20 costs 10 uses), temperature (250-400 K)}; qflow {items (required, 1-8 SMILES), recipe (static | relax | relax_freq, default relax; quacc-psi4 does static only), fmax, temperature, method and basis (quacc-psi4: hf | b3lyp-d3bj | pbe0 | wb97x-d, sto-3g | 6-31g* | def2-svp)} costs per molecule: 1, 3 with frequencies, 2 with Psi4; qslab {element (required: Al, Cu, Ag, Au, Ni, Pd or Pt), max_index (1 or 2; 2 costs 5 uses instead of 3)}; phon {preset (Cu, Al, Ag, Au, Ni, Pd, Pt, Si, C, NaCl, MgO) or structure (POSCAR or CIF text, at most 8000 characters) with format (poscar | cif); supercell (three integers 1-4 multiplying the standardised conventional cell, default [2, 2, 2]; at most 32 atoms in that cell, 216 in the supercell and 48 displaced supercells), displacement (0.005-0.05 A, default 0.01), relax (default true), mesh (4-32, default 16), t_max (100-2000 K, default 1000)} costs 5 uses; ocsr {images (required: 1-8 bare base64 PNG or JPEG images without a data: prefix, each at most 150000 bytes decoded and 400000 together, 16-2000 pixels a side; hand_drawn (bool, model decimer only)} costs 1 use per image; docseg {page (required: one bare base64 PNG or JPEG image of a page, at most 400000 bytes decoded, 64-4000 pixels a side; at most 24 structures are read)} costs 4; the request may then be up to about 540 kB; adsgen {metal_a and metal_b (required, two different metals out of Sc Ti V Cr Mn Fe Co Ni Cu Zn Y Zr Nb Mo Ru Rh Pd Ag Cd Hf Ta W Re Os Ir Pt Au Al Ga In Tl), ratio (required, the atomic fraction of metal_a: 0.25, 0.5 or 0.75), facet (required: 111, the only facet in its training set), adsorbate (required: H C CH CH2 CH3 N NH O OH H2O S SH), polish (default true: a short UMA relaxation; false costs 3 uses instead of 5), steps (20, 50 or 100), lattice (uma or vegard)}. An ocsr result has items: one {index, ok, smiles, canonical, formula, molfile, confidence (geometric mean of the atom and bond scores, not calibrated), min_confidence, atoms, valid} per image. For crystal supply format and structure in params (see CrystalParams). qflow, qslab, phon, crystal, ocsr, docseg and adsgen take no smiles or xyz.' },
    }, required: ['job'],
    if: { properties: { job: { const: 'crystal' } } },
    then: { required: ['model', 'params'], properties: { model: { enum: CRYSTAL_MODELS }, params: { $ref: '#/components/schemas/CrystalParams' },
      smiles: false, xyz: false, charge: { const: 0 }, spin: { const: 1 } } },
    else: { properties: { model: { not: { enum: CRYSTAL_MODELS } } } } },
    CrystalParams: { type: 'object', required: ['format', 'structure'], properties: {
      format: { type: 'string', enum: ['poscar', 'cif'] },
      structure: { type: 'string', minLength: 1, maxLength: 32768, pattern: '^[\\x20-\\x7e\\t\\r\\n]+$',
        description: 'Periodic POSCAR or CIF text. Up to 128 ordered sites after expansion. Use elements supported by the selected model.' },
      relax: { type: 'string', enum: ['none', 'positions', 'cell'], default: 'none', description: 'Single point (1 use), fixed-cell relaxation (5 uses), or joint cell and position relaxation (5 uses).' },
      steps: { type: 'integer', minimum: 1, maximum: 100, default: 40 },
      fmax: { type: 'number', minimum: 0.005, maximum: 0.5, default: 0.05, description: 'Relaxation threshold in eV/Å.' }
    } },
    ComputeJob: { type: 'object', properties: {
      id: { type: 'string', description: 'Absent when a cached result comes straight back.' }, status: { type: 'string', enum: ['queued', 'running', 'done', 'error'] },
      position: { type: 'integer', description: 'Place in the queue while queued' }, cached: { type: 'boolean' }, result: { type: 'object', description: 'Energies in eV and lengths in Å. A crystal job includes energy_ev, forces_ev_a (one vector per atom), stress_gpa (3×3, tensile positive), pressure_gpa, initial_poscar, final_poscar, history, converged and provenance.' }, error: { type: 'string' },
      cost: { type: 'integer', description: 'Uses this job took (on submit)' }, usage: { $ref: '#/components/schemas/ComputeUsage' },
    }, required: ['status'] },
    ComputeMe: { type: 'object', properties: { tier: { type: 'string', enum: ['free', 'pro'] }, usage: { $ref: '#/components/schemas/ComputeUsage' }, key: { type: 'object', properties: { prefix: { type: 'string' }, name: { type: 'string' }, created: { type: 'integer' } } } } },
    ComputeModels: { type: 'object', properties: {
      online: { type: 'boolean' }, gpu: { type: 'string' },
      models: { type: 'array', items: { type: 'object', properties: { id: { type: 'string', enum: COMPUTE_MODELS }, ready: { type: 'boolean' }, queue: { type: 'integer' }, charged: { type: 'boolean', description: 'Handles charge and spin' }, closed_shell: { type: 'boolean', description: 'Present and true for a model that takes ions but only closed-shell molecules (aimnet2): multiplicity 1, so no ipea, spin or bde' }, jobs: { type: 'array', items: { type: 'string', enum: COMPUTE_JOBS } } } } },
      costs: { type: 'object', additionalProperties: { type: 'integer' }, description: 'Uses per job' }, cost_with_thermo: { type: 'integer' },
      crystal_costs: { type: 'object', properties: { none: { const: 1 }, positions: { const: 5 }, cell: { const: 5 } } }, note,
    } },
    ComputeStatus: { type: 'object', properties: {
      online: { type: ['boolean', 'null'], description: 'The last probe; null when there is no recent probe' }, checked: { type: ['integer', 'null'], description: 'Unix time of that probe' }, gpu: { type: 'string' },
      uptime: { type: 'object', properties: { window_days: { type: 'integer' }, every_minutes: { type: 'integer' }, samples: { type: 'integer' }, ratio: { type: ['number', 'null'] },
        days: { type: 'array', items: { type: 'object', properties: { date: { type: 'string', format: 'date', description: 'UTC' }, samples: { type: 'integer' }, ratio: { type: ['number', 'null'] } } } } } },
      note,
    } },
  };
  return { paths, schemas };
}

function openapi(index, data) {
  const ok = (ref) => ({ description: 'OK', content: { 'application/json': { schema: { $ref: `#/components/schemas/${ref}` } } } });
  const paths = { '/index.json': { get: { operationId: 'listDatasets', summary: 'List every dataset with its entry count and check date', responses: { 200: ok('index') } } } };
  const schemas = { index: schemaOf([index]) };
  for (const e of index.endpoints) {
    paths[`/${e.id}.json`] = { get: { operationId: `get_${e.id}`, summary: `${e.title.en} (${e.count} entries, whole file)`, responses: { 200: ok(e.id) } } };
    schemas[e.id] = schemaOf([data[e.id]]);
  }
  const compute = computePaths();
  Object.assign(schemas, compute.schemas);
  for (const p of Object.values(paths)) for (const op of Object.values(p)) Object.assign(op, { tags: ['open data'], security: [] });
  // Compute paths are spelled from the host root (/v1/…) with their own server; the data paths hang off BASE.
  Object.assign(paths, compute.paths);
  return {
    openapi: '3.1.0',
    info: {
      title: 'MolAstria API: open data and compute',
      version: SCHEMA,
      description: `Two parts. Open data (tag "open data"): static, read-only JSON, no key, no sign-up, no rate limit, CORS open; each dataset is one whole file, filter on your side; text fields are bilingual objects { zh, en }; schemas are inferred from the published data. Compute (tag "compute", server ${COMPUTE.replace(/\/v1$/, '')}): calculations with machine-learned potentials for a free API key made on ${SITE}/pro/account.html; submit, then poll. ${COMPUTE_NOTE}`,
      license: { name: LICENSE.name, identifier: LICENSE.id },
      contact: { url: `${SITE}/api/` },
    },
    servers: [{ url: BASE, description: 'Open data (static files)' }],
    tags: [{ name: 'open data' }, { name: 'compute', description: COMPUTE_NOTE }],
    paths,
    components: { schemas, securitySchemes: { apiKey: { type: 'http', scheme: 'bearer', description: 'An API key (mola_…) made on the account page.' } } },
  };
}

function llms(index) {
  const lines = [
    '# MolAstria',
    '',
    '> MolAstria (molastria.com) is a free integrated chemical research & computing foundry: a curated, bilingual (Chinese and English) catalogue of databases, software, datasets, courses, journals, science foundation models and teaching videos. All content is free to read; the data is open under CC BY 4.0.',
    '',
    `Programs and AI agents should read the open data API instead of scraping pages. It is static JSON: no key, no sign-up, CORS open. Each dataset is one whole file with \`count\`, \`updated\` (the date it was last checked) and \`items\`; bilingual text is \`{ "zh": …, "en": … }\`. When you use it, credit "${LICENSE.attribution}".`,
    '',
    '## Open data API',
    '',
    `- [Index](${BASE}/index.json): every dataset with its entry count and check date`,
    ...index.endpoints.map((e) => `- [${e.title.en}](${e.url}): ${e.count} entries, checked ${e.updated}`),
    `- [OpenAPI description](${BASE}/openapi.json): paths and JSON Schemas`,
    `- [JavaScript client](${BASE}/molastria.mjs): zero-dependency ES module with a bilingual search across the datasets`,
    `- [Python client](${BASE}/molastria.py): one file, no dependencies; loads the datasets and runs calculations on the compute API below`,
    `- [Documentation](${SITE}/api/): conventions, licence, live explorer, embeddable widget`,
    '',
    '## Compute API (needs a free API key)',
    '',
    `- Base: ${COMPUTE}. Submit calculations on the site owner's online models (machine-learned potentials UMA, eSEN, AllScAIP, ANI-2x and AIMNet2; GFN2-xTB, GFN1-xTB and GFN-FF; OpenMM protein MD; quacc pipelines; phonopy crystal phonons; periodic energies, forces, stresses and relaxations with CHGNet, MACE-MP-0a small or ASE EMT; MolNexTR and DECIMER image-to-SMILES, DECIMER whole-page structure finding; DBCata alloy-surface adsorption: single points, optimisations, frequencies, conformers, scans, molecular dynamics, reaction and ionisation energies, transition states) with \`POST /jobs\`, then poll \`GET /jobs/{id}\` until \`status\` is \`done\` or \`error\`. \`GET /models\` lists models, jobs and what each costs; \`GET /me\` shows what is left today; \`GET /status\` (no key) says whether the GPU is online and how often it was over the last 7 days.`,
    `- From Python: \`curl -O ${BASE}/molastria.py\`, then \`molastria.Compute().run(smiles="CCO", job="opt")\` (the key is read from MOLASTRIA_KEY). The paths and schemas are in the OpenAPI description above.`,
    `- Auth: \`Authorization: Bearer mola_…\`. A person makes the key on ${SITE}/pro/account.html after signing in (email code or Google); a program cannot sign up by itself. A free account has 100 uses a day, Pro supporters 200.`,
    "- The compute is the RTX 2080 in the site owner's computer: best effort, and it may be offline. Do not rely on it for anything with a deadline. Molecular MACE models under the Academic Software License are not offered through the API. MACE-MP-0a small is available for crystal jobs.",
    `- [Documentation](${SITE}/api/#compute): fields, costs, rules, error codes, examples in Python, JavaScript and curl`,
    '',
    '## Pages for people',
    '',
    ...index.endpoints.filter((e) => e.page !== `${SITE}/`).map((e) => `- [${e.title.en}](${e.page})`),
    `- [Explainer handbook](${SITE}/manual/): ${load('public/atlas/guides-zh.js').CHEMDB_CONTENT.guides.length} chapters on how to choose and use these resources`,
    `- [Online models](${SITE}/models/): machine-learned potentials (UMA, MACE, AIMNet2, ANI-2x), xTB, OpenMM protein MD and DBCata in the browser`,
    `- [All sections](${SITE}/#contents): every section of the site in five groups (discover, learn, explore, models & AI, tools), the same list as the header menu`,
    `- [Code Desk](${SITE}/code/): input files and output reading for quantum-chemistry programs, cheminformatics, quacc pipelines and crystal phonons`,
    `- [Spectra Hall](${SITE}/spectra/): how 91 analytical methods produce their spectra and how to read them`,
    '',
    '## Optional',
    '',
    `- [chemdb-agent](${SITE}/atlas/#agent): an MCP server that searches crystal, molecular and quantum-chemistry databases; it ships the same resource catalogue`,
    `- [About](${SITE}/about/): who runs MolAstria`,
    '',
  ];
  return lines.join('\n');
}

export function build() {
  const sets = { resources: resources(), journals: journals(), scimodels: scimodels(), videos: videos(), terms: terms() };
  const head = { api: 'molastria-open-data', schema: SCHEMA, license: LICENSE.id, attribution: LICENSE.attribution, docs: `${SITE}/api/` };
  const files = {};
  const endpoints = [];
  for (const [id, s] of Object.entries(sets)) {
    files[`${OUT}/${id}.json`] = { ...head, dataset: id, ...s.body };
    endpoints.push({ id, url: `${BASE}/${id}.json`, title: s.title, count: s.body.count, updated: s.body.updated, page: s.page });
  }
  files[`${OUT}/index.json`] = {
    ...head,
    license: LICENSE,
    updated: endpoints.map((e) => e.updated).sort().at(-1),
    endpoints,
    client: { javascript: `${BASE}/molastria.mjs`, embed: `${SITE}/api/embed.js` },
    openapi: `${BASE}/openapi.json`,
    agent: { name: 'chemdb-agent', kind: 'MCP server', download: `${SITE}/atlas/downloads/chemdb-agent.zip`, page: `${SITE}/atlas/#agent` },
  };
  const index = files[`${OUT}/index.json`];
  files[`${OUT}/openapi.json`] = openapi(index, Object.fromEntries(endpoints.map((e) => [e.id, files[`${OUT}/${e.id}.json`]])));
  files['agent/chemdb-agent/src/chemdb_agent/catalog/resources.json'] = sets.resources.agent;
  const out = Object.fromEntries(Object.entries(files).map(([path, data]) => [path, JSON.stringify(data, null, 1) + '\n']));
  out['public/llms.txt'] = llms(index);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check');
  const stale = [];
  for (const [path, text] of Object.entries(build())) {
    const full = join(ROOT, path);
    const same = existsSync(full) && readFileSync(full, 'utf8') === text;
    if (check) { if (!same) stale.push(path); continue; }
    if (!same) { mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, text); }
    console.log(`${same ? '  =' : '  +'} ${path} (${(text.length / 1024).toFixed(0)} KB)`);
  }
  if (stale.length) {
    console.error(`开放数据接口的文件和数据不一致，运行 node tools/build-api.mjs：\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
  if (check) console.log('开放数据接口：文件与数据一致');
}
