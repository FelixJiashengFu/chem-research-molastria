// Local inspection of chemdb-agent export manifests. No data leaves the browser.
(function (root) {
  'use strict';
  const LIMITS = Object.freeze({ records: 50000, manifest: 32 * 1024 ** 2, data: 128 * 1024 ** 2 });
  const TYPES = new Map([
    ['total', ['energy', 'eV']],
    ['formation_per_atom', ['formation_energy_per_atom', 'eV/atom']],
    ['atomization', ['atomization_energy', 'eV']],
    ['binding', ['binding_energy', 'eV']],
  ]);
  const text = (v, limit = 300) => typeof v === 'string' ? v.trim().slice(0, limit) : '';
  const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
  function inspect(raw) {
    if (!object(raw) || !Array.isArray(raw.records) || raw.records.length === 0 ||
        raw.records.length > LIMITS.records || !['extxyz', 'ase_db'].includes(raw.format) ||
        !Number.isSafeInteger(raw.n_records) || !text(raw.file)) throw new Error('format');
    const warnings = new Set(), seen = new Map(), groups = new Map(), sources = new Set();
    if (raw.n_records !== raw.records.length) warnings.add('count');
    const sha256 = /^[a-f0-9]{64}$/i.test(text(raw.sha256)) ? text(raw.sha256).toLowerCase() : '';
    if (!sha256) warnings.add('hash');
    let forces = 0, stress = 0, duplicates = 0;
    const rows = raw.records.map((rec, i) => {
      if (!object(rec) || !text(rec.record_id) || !text(rec.database) || !text(rec.theory_key, 1024)) throw new Error('format');
      const id = rec.record_id.trim(), key = rec.theory_key.trim();
      if (id.length > 512 || key.length > 1024 || rec.database.length > 150) throw new Error('format');
      const flags = [];
      if (seen.has(id)) {
        if (!seen.get(id).includes('duplicate')) seen.get(id).push('duplicate');
        duplicates++;
        flags.push('duplicate');
      } else seen.set(id, flags);
      if (rec.has_forces === true) forces++;
      if (rec.has_stress === true) stress++;
      const source = rec.database.trim();
      sources.add(source);
      const license = text(rec.license), method = text(rec.level_of_theory?.method);
      if (!license || /unspecified|see-provider/i.test(license)) flags.push('license');
      if (!method || method.toLowerCase() === 'unknown') flags.push('method');
      const type = text(rec.energy_type);
      const target = TYPES.get(type);
      // Legacy manifests carried formation energy in ASE's energy column. Do not infer a safe mapping.
      if (!target) flags.push('unknown');
      else if (type !== 'total' && !rec.energy_field && !rec.energy_unit) flags.push('legacy');
      else if ((rec.energy_field != null && rec.energy_field !== target[0]) ||
               (rec.energy_unit != null && rec.energy_unit !== target[1]) ||
               (raw.energy_fields && raw.energy_fields[target[0]] !== target[1]) ||
               (raw.units?.[target[0]] != null && raw.units[target[0]] !== target[1])) flags.push('units');
      const field = text(rec.energy_field) || (type === 'total' ? 'energy' : type || '—');
      const unit = text(rec.energy_unit) || (type === 'total' ? text(raw.units?.energy) : '');
      const fingerprint = JSON.stringify([key, type, field, unit]);
      if (!groups.has(fingerprint)) {
        groups.set(fingerprint, { key, method, type, field, unit, n: 0, index: groups.size });
      }
      const g = groups.get(fingerprint);
      g.n++;
      return { id, source, method, field, unit, license, flags, group: g.index, ordinal: i + 1 };
    });
    if (groups.size > 1) warnings.add('mixed');
    for (const r of rows) for (const flag of r.flags) warnings.add(flag);
    return {
      file: text(raw.file), format: raw.format, version: text(raw.chemdb_agent, 32),
      n: rows.length, sources: sources.size, sha256, forces, stress, duplicates,
      flagged: rows.reduce((n, r) => n + Number(!!r.flags.length), 0),
      warnings: [...warnings], groups: [...groups.values()], rows,
    };
  }

  function select(report, { group = '', query = '', flagged = false } = {}) {
    const term = query.trim().toLocaleLowerCase();
    return report.rows.filter(r => (!flagged || r.flags.length) && (group === '' || r.group === Number(group)) &&
      (!term || [r.id, r.source, r.method, r.field, r.license, report.groups[r.group].key].some(
        v => v.toLocaleLowerCase().includes(term))));
  }

  async function verify(report, file) {
    if (!report.sha256) throw new Error('hash');
    if (!file || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > LIMITS.data) throw new Error('dataSize');
    if (!globalThis.crypto?.subtle) throw new Error('unsupported');
    const digest = await globalThis.crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    const actual = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
    return { actual, matches: actual === report.sha256 };
  }
  const api = { LIMITS, inspect, select, verify };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MolAstriaManifest = api;
})(globalThis);
