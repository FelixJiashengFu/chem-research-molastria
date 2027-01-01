'use strict';
// Vertical spin gaps in kcal/mol. Scores and validation are built by tools/dft/dfa_data.py.
// All filtering, selection and scoring below take place locally, on the two held-out sets.
window.MOLASTRIA_DFA_MODEL = (data) => {
  const { tests, ranks, nn, dfas } = data;
  const base = ['BP86', 'BLYP', 'PBE', 'TPSS', 'SCAN', 'M06-L', 'MN15-L', 'B3P86', 'B3PW91', 'PBE0', 'B3LYP', 'TPSSh',
    'SCAN0', 'M06', 'M06-2X', 'MN15', 'ωB97X', 'LRC-ωPBEh', 'B2GP-PLYP', 'PBE0-DH', 'DSD-BLYP-D3BJ', 'DSD-PBEB95-D3BJ', 'DSD-PBEP86-D3BJ'];
  // Supplementary Tables 1–2. Range-separated exchange has no one constant fraction.
  const fractions = [0, 0, 0, 0, 0, 0, 0, 20, 20, 25, 20, 10, 25, 27, 54, 44, null, null, 65, 50, 71, 66, 69];
  const names = dfas.map((key, i) => {
    const [parent, percent] = key.split('_hfx_');
    const family = dfas.indexOf(parent);
    return { key, i, family, name: percent ? base[family] + ':' + percent + '%' : base[i], hf: percent ? Number(percent) : fractions[i] };
  });
  const avg = (v) => v.length ? v.reduce((sum, x) => sum + x, 0) / v.length : null;
  const quantile = (sorted, q) => {
    if (!sorted.length) return null;
    const p = (sorted.length - 1) * q, i = Math.floor(p);
    return sorted[i] + (sorted[Math.ceil(p)] - sorted[i]) * (p - i);
  };
  const summarize = (v) => {
    const sorted = v.slice().sort((a, b) => a - b);
    return { v, n: v.length, mae: avg(v), median: quantile(sorted, .5), p90: quantile(sorted, .9), below: v.filter((x) => x < 3).length };
  };
  const error = (r, i) => r.gaps[i] == null ? null : Math.abs(r.gaps[i] - r.ref);
  const ordered = (r, pool) => r.gaps.slice(0, pool).map((_, i) => i)
    .filter((i) => r.gaps[i] != null).sort((i, j) => error(r, i) - error(r, j));
  const bin = (r) => Math.floor(r.gaps[10] / 10);
  function choose(r, rule, pool) {
    const group = ['all', r.m, r.m + '/' + bin(r)][rule];
    const train = ranks[group] || ranks.all, order = train.order.filter((i) => i < pool);
    // Only availability is consulted here, never the test reference or absolute error.
    const skipped = order.findIndex((i) => r.gaps[i] != null);
    return { group, unseen: !ranks[group], train, order, skipped, first: order[0], i: order[skipped] };
  }
  function sets({ metal, pool, complete }) {
    return tests.map((rows) => rows.filter((r) =>
      (metal === 'all' || metal === r.m) && (!complete || r.gaps.slice(0, pool).every((v) => v != null))));
  }
  function evaluate(rows, rule, pool) {
    const picks = rows.map((r) => choose(r, rule, pool));
    const stats = summarize(picks.map((p, i) => error(rows[i], p.i)));
    return { ...stats, picks, rows, fallback: picks.filter((p) => p.skipped > 0).length,
      unseen: picks.filter((p) => p.unseen).length };
  }
  function compare(options) {
    const { pool, metal, complete } = options;
    return sets(options).map((rows, d) => {
      const strategies = [0, 1, 2].map((rule) => evaluate(rows, rule, pool));
      // Saved histograms are sorted, not keyed by complex. No subgrouping or pairing.
      strategies.push(pool === 48 && metal === 'all' && !complete ? summarize(nn[d]) : null);
      strategies.push(summarize(rows.map((r) => error(r, ordered(r, pool)[0]))));
      return strategies;
    });
  }
  function individual(options) {
    const setsHere = sets(options);
    return names.slice(0, options.pool).map((f) => ({
      ...f, stats: setsHere.map((rows) => summarize(rows.map((r) => error(r, f.i)).filter((x) => x != null))),
    }));
  }
  // Fixed-selector, paired row bootstrap. The same observations are drawn for both
  // methods; resample differences, not the marginal distributions. No inference on
  // chemical families or training uncertainty. Avoid intervals on tiny subgroups.
  function paired(a, b) {
    if (!a?.picks || !b?.picks || a.n !== b.n || !a.n || a.rows.some((r, i) => r !== b.rows[i])) return null;
    const diff = a.v.map((x, i) => x - b.v[i]), n = diff.length;
    const result = { n, delta: avg(diff), wins: diff.filter((x) => x < 0).length, ties: diff.filter((x) => x === 0).length };
    if (n < 20) return result;
    let seed = 452;
    const estimates = [];
    for (let j = 0; j < 5000; j++) {
      let sum = 0;
      for (let i = 0; i < n; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        sum += diff[Math.floor(n * seed / 4294967296)];
      }
      estimates.push(sum / n);
    }
    estimates.sort((x, y) => x - y);
    return { ...result, lo: quantile(estimates, .025), hi: quantile(estimates, .975) };
  }
  function poolEffect(options, rule) {
    // For complete cases the larger pool defines the common subset even when
    // the main chart currently displays just the 23 base DFAs.
    return sets({ ...options, pool: 48 }).map((rows) => paired(evaluate(rows, rule, 48), evaluate(rows, rule, 23)));
  }
  function csv(options) {
    const groups = sets(options);
    const output = [['set', 'csv_row_0', 'metal', 'pool', 'complete_only', 'strategy', 'first_dfa', 'used_dfa',
      'skipped', 'unseen_bin', 'gap_kcal_mol', 'reference_kcal_mol', 'abs_error_kcal_mol', 'oracle_error_kcal_mol',
      'b3lyp_kcal_mol', 'train_group', 'train_n', 'used_dfa_train_n', 'used_dfa_score_kcal_mol']];
    groups.forEach((rows, d) => {
      for (const r of rows) {
        const best = error(r, ordered(r, options.pool)[0]);
        for (const [j, key] of ['fixed', 'metal', 'metal_gap'].entries()) {
          const p = choose(r, j, options.pool);
          output.push([d ? 'CSD-76' : 'VSS-452', r.id, r.m, options.pool, +options.complete, key,
            dfas[p.first], dfas[p.i], p.skipped, +p.unseen, r.gaps[p.i], r.ref, error(r, p.i), best,
            r.gaps[10], p.unseen ? 'all' : p.group, p.train.n, p.train.support[p.i], p.train.score[p.i]]);
        }
      }
    });
    return output.map((row) => row.join(',')).join('\r\n') + '\r\n';
  }
  return { names, sets, choose, ordered, error, bin, compare, individual, paired, poolEffect, csv };
};
