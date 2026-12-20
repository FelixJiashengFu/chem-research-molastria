import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { performance } from 'node:perf_hooks';
import {
  DETAIL_NODE_FIELDS,
  DETAIL_SHARD_COUNT,
  QUANTUM_CHEM_MAPS,
  SLIM_NODE_FIELDS,
  UNUSED_NODE_FIELDS,
  detailBucket,
  splitQuantumChemMapData,
  verifyQuantumChemMapSplits,
} from './vendor-atlas.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const appDir = join(repo, 'public', 'research-atlas', 'app');

function medianParseMs(raw, runs = 25) {
  for (let i = 0; i < 5; i++) JSON.parse(raw);
  const times = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    JSON.parse(raw);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)];
}

test('verifyQuantumChemMapSplits passes on vendored public/research-atlas/app', () => {
  verifyQuantumChemMapSplits(appDir);
});

test('slim network.json schema, byte budgets, and JSON.parse() latency', () => {
  const forbidden = new Set([...DETAIL_NODE_FIELDS, ...UNUSED_NODE_FIELDS]);
  const expected = {
    'na-quantum-chem-map': { maxRaw: 300_000, maxGz: 70_000, maxParseMs: 3.0 },
    'cn-quantum-chem-map': { maxRaw: 130_000, maxGz: 30_000, maxParseMs: 1.5 },
  };

  for (const mapDir of QUANTUM_CHEM_MAPS) {
    const netPath = join(appDir, mapDir, 'data', 'network.json');
    const raw = readFileSync(netPath, 'utf8');
    const rawBytes = Buffer.byteLength(raw);
    const gzBytes = gzipSync(raw, { level: 9 }).length;
    const parseMs = medianParseMs(raw);

    assert.ok(rawBytes <= expected[mapDir].maxRaw, `${mapDir} slim raw bytes ${rawBytes} > ${expected[mapDir].maxRaw}`);
    assert.ok(gzBytes <= expected[mapDir].maxGz, `${mapDir} slim gz bytes ${gzBytes} > ${expected[mapDir].maxGz}`);
    assert.ok(parseMs < expected[mapDir].maxParseMs, `${mapDir} median JSON.parse() ${parseMs.toFixed(2)} ms >= ${expected[mapDir].maxParseMs} ms`);

    const net = JSON.parse(raw);
    assert.deepEqual(Object.keys(net).sort(), ['edges', 'inst', 'meta', 'nodes']);
    assert.ok(net.nodes.length > 0);
    for (const n of net.nodes) {
      for (const k of Object.keys(n)) {
        assert.ok(!forbidden.has(k), `${mapDir}: forbidden field "${k}" on ${n.id}`);
        assert.ok(SLIM_NODE_FIELDS.includes(k), `${mapDir}: unexpected field "${k}" on ${n.id}`);
      }
      for (const k of SLIM_NODE_FIELDS) {
        assert.ok(k in n, `${mapDir}: missing slim field "${k}" on ${n.id}`);
      }
    }
  }
});

test('all 32 detail shards per map exist and cover every professor id', () => {
  let totalShardFiles = 0;
  for (const mapDir of QUANTUM_CHEM_MAPS) {
    const detailsDir = join(appDir, mapDir, 'data', 'details');
    const files = readdirSync(detailsDir).sort();
    assert.equal(files.length, DETAIL_SHARD_COUNT, `${mapDir} should have ${DETAIL_SHARD_COUNT} shard files`);
    totalShardFiles += files.length;

    const net = JSON.parse(readFileSync(join(appDir, mapDir, 'data', 'network.json'), 'utf8'));
    const byBucket = new Map();
    for (let i = 0; i < DETAIL_SHARD_COUNT; i++) {
      const b = String(i).padStart(2, '0');
      assert.equal(files[i], `${b}.json`);
      const shardRaw = readFileSync(join(detailsDir, `${b}.json`), 'utf8');
      byBucket.set(b, JSON.parse(shardRaw));
    }

    for (const n of net.nodes) {
      const b = detailBucket(n.id);
      const d = byBucket.get(b)[n.id];
      assert.ok(d, `${mapDir}: missing ${n.id} in shard ${b}.json`);
      assert.ok(Array.isArray(d.top), `${mapDir}: ${n.id} missing top papers array`);
      assert.ok(Array.isArray(d.rec), `${mapDir}: ${n.id} missing rec papers array`);
      assert.ok(Array.isArray(d.kw), `${mapDir}: ${n.id} missing kw array`);
    }
  }
  assert.equal(totalShardFiles, 64, 'should add exactly 64 detail shard files across both maps');
});

test('verifyQuantumChemMapSplits rejects top/rec/kw in network.json and missing professor ids', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'atlas-split-test-'));
  try {
    for (const mapDir of QUANTUM_CHEM_MAPS) {
      cpSync(join(appDir, mapDir), join(tmp, mapDir), { recursive: true });
    }
    verifyQuantumChemMapSplits(tmp);

    // 1. Re-introducing top, rec, or kw in data/network.json must fail.
    for (const field of ['top', 'rec', 'kw']) {
      const netPath = join(tmp, 'na-quantum-chem-map', 'data', 'network.json');
      const orig = readFileSync(netPath, 'utf8');
      const mutated = JSON.parse(orig);
      mutated.nodes[0][field] = [];
      writeFileSync(netPath, JSON.stringify(mutated));
      assert.throws(() => verifyQuantumChemMapSplits(tmp), new RegExp(`omit "${field}"`));
      writeFileSync(netPath, orig);
    }

    // 2. Removing a professor id from its expected detail shard must fail.
    const cnNet = JSON.parse(readFileSync(join(tmp, 'cn-quantum-chem-map', 'data', 'network.json'), 'utf8'));
    const targetId = cnNet.nodes[0].id;
    const shardPath = join(tmp, 'cn-quantum-chem-map', 'data', 'details', `${detailBucket(targetId)}.json`);
    const origShard = readFileSync(shardPath, 'utf8');
    const mutatedShard = JSON.parse(origShard);
    delete mutatedShard[targetId];
    writeFileSync(shardPath, JSON.stringify(mutatedShard));
    assert.throws(() => verifyQuantumChemMapSplits(tmp), new RegExp(targetId));
    writeFileSync(shardPath, origShard);

    // 3. Idempotent in-place re-run skips already-split maps.
    assert.equal(splitQuantumChemMapData(tmp, { inPlace: true }), 0);

    // 4. Fresh unsplit payload is deterministically split and validated.
    for (const mapDir of QUANTUM_CHEM_MAPS) {
      const netPath = join(tmp, mapDir, 'data', 'network.json');
      const detailsDir = join(tmp, mapDir, 'data', 'details');
      const slim = JSON.parse(readFileSync(netPath, 'utf8'));
      const fullNodes = slim.nodes.map((n) => {
        const shard = JSON.parse(readFileSync(join(detailsDir, `${detailBucket(n.id)}.json`), 'utf8'));
        return { ...n, ...shard[n.id], ac: {}, cit: 1, deg: 1 };
      });
      rmSync(detailsDir, { recursive: true, force: true });
      writeFileSync(netPath, JSON.stringify({ ...slim, nodes: fullNodes }));
    }
    assert.equal(splitQuantumChemMapData(tmp, { inPlace: true }), 2);
    verifyQuantumChemMapSplits(tmp);
    assert.equal(splitQuantumChemMapData(tmp, { inPlace: true }), 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
