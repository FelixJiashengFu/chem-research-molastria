/* Materials Lab. The request is a snapshot: the shared editor can change while a job runs. */
(function (root) {
  'use strict';
  const MODELS = { chgnet: 'CHGNet 0.3.0', 'mace-mp-small': 'MACE-MP-0a small', 'crystal-emt': 'ASE · EMT' };
  const MODES = ['none', 'positions', 'cell'];
  const METALS = new Set('Al Cu Ag Au Ni Pd Pt'.split(' '));
  const SCHEMA = 'molastria.materials/1';
  const isVec = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  const isMatrix = (v) => Array.isArray(v) && v.length === 3 && v.every(isVec);

  function request(WB, frame, { model, relax, steps, fmax, charge = 0, mult = 1 }) {
    if (!frame?.cell || !frame.atoms?.length) throw Error('cell');
    if (charge !== 0 || mult !== 1) throw Error('charge');
    if (!Object.hasOwn(MODELS, model) || !MODES.includes(relax)) throw Error('params');
    if (frame.atoms.length > 128) throw Error('size');
    if (frame.crystalWarning) throw Error('lossy');
    if (!isMatrix(frame.cell) || frame.atoms.some(a => !Object.hasOwn(WB.ZOF, a.el) || !isVec([a.x, a.y, a.z]))) throw Error('invalid');
    const { a, b, c, volume } = WB.cellParams(frame.cell);
    if (!Number.isFinite(volume) || volume < 2.5 * frame.atoms.length || Math.max(a, b, c) > 150) throw Error('volume');
    if (model === 'chgnet' && frame.atoms.some(a => WB.ZOF[a.el] > 94)) throw Error('element');
    if (frame.atoms.some(a => a.frozen)) throw Error('frozen');
    if (model === 'crystal-emt' && frame.atoms.some(a => !METALS.has(a.el))) throw Error('metal');
    const params = { format: 'poscar', structure: WB.writePoscar(frame, { title: 'MolAstria Materials Lab' }), relax };
    if (params.structure.length > 32768) throw Error('size');
    if (relax !== 'none') {
      if (!Number.isInteger(steps) || steps < 1 || steps > 100 || !(fmax >= 0.005 && fmax <= 0.5)) throw Error('params');
      Object.assign(params, { steps, fmax });
    }
    return { model, job: 'crystal', params };
  }

  function validate(r, body) {
    const n = r?.n_atoms, actual = r?.provenance?.params, p = body?.params;
    if (body?.job !== 'crystal' || !Object.hasOwn(MODELS, body.model) || !MODES.includes(body.params?.relax)
      || body.params.format !== 'poscar' || typeof body.params.structure !== 'string' || body.params.structure.length > 32768
      || r?.job !== 'crystal' || !actual || actual.structure !== p.structure || actual.format !== p.format
      || actual.relax !== p.relax || actual.steps !== (p.steps ?? 40) || actual.fmax !== (p.fmax ?? 0.05)
      || r.provenance.model !== body.model || !/^[0-9a-f]{64}$/.test(r.provenance.fingerprint)
      || r?.model !== body.model || r.relax !== body.params.relax || !r.provenance?.input_sha256 || r.fake
      || !Number.isInteger(n) || n < 1 || n > 128 || r.symbols?.length !== n || !r.symbols.every(x => /^[A-Z][a-z]?$/.test(x))
      || ![r.energy_ev, r.energy_per_atom_ev, r.max_force_ev_a, r.pressure_gpa, r.volume_a3].every(Number.isFinite)
      || !isMatrix(r.cell_a) || !isMatrix(r.stress_gpa) || ![r.forces_ev_a, r.positions_a].every(v => v?.length === n && v.every(isVec))
      || !Array.isArray(r.history) || !r.history.length || r.history.length > 101 || !r.history.every(p => [p.step, p.energy_ev, p.max_force_ev_a].every(Number.isFinite))
      || !Number.isInteger(r.steps) || r.steps + 1 !== r.history.length
      || typeof r.final_poscar !== 'string' || r.final_poscar.length > 32768
      || (r.relax !== 'none' && typeof r.converged !== 'boolean')) throw Error('result');
    return r;
  }

  async function digest(data) {
    const bytes = new TextEncoder().encode(typeof data === 'string' ? data : JSON.stringify(data));
    const buffer = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(buffer), x => x.toString(16).padStart(2, '0')).join('');
  }
  async function report(body, response) {
    const data = { schema: SCHEMA, received_utc: new Date().toISOString(), cached: !!response.cached,
      request: body, result: validate(response.result, body) };
    if (await digest(body.params.structure) !== data.result.provenance.input_sha256) throw Error('result');
    return { ...data, sha256: await digest(data) };
  }
  async function verify(record) {
    const { sha256, ...data } = record;
    if (data.schema !== SCHEMA || !sha256 || sha256 !== await digest(data)) throw Error('digest');
    validate(data.result, data.request);
    if (await digest(data.request.params.structure) !== data.result.provenance.input_sha256) throw Error('digest');
    return record;
  }
  function forces(r) {
    return r.forces_ev_a.map((v, i) => [i + 1, r.symbols[i], ...v, Math.hypot(...v)]);
  }
  const api = { MODELS, MODES, request, report, verify, forces };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MolAstriaMaterials = api;
})(typeof self !== 'undefined' ? self : this);
