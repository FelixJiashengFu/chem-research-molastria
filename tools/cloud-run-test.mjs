// No provider access. The only executable on the child PATH is a local recorder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkResource, decimal, invocation } from './cloud/gcloud-args.mjs';

test('cloud argument boundaries on POSIX and Windows', () => {
  const args = ['compute', 'ssh', 'test-01', '--zone', 'us-central1-a', '--command=bash task/remote.sh --limit 5'];
  assert.deepEqual(invocation(args, 'darwin'), { file: 'gcloud', args, windowsVerbatimArguments: false });
  const win = invocation(args, 'win32');
  assert.equal(win.file, 'cmd.exe');
  assert.deepEqual(win.args.slice(0, 4), ['/d', '/v:off', '/s', '/c']);
  assert.match(win.args[4], /"--command=bash task\/remote\.sh --limit 5"/);
  for (const invalid of ['line\nbreak', '"', 'percent%', 'two&items', 'a|b', 'a!b']) {
    assert.throws(() => invocation([invalid], 'win32'));
    assert.throws(() => checkResource(invalid, 'project'));
  }
  assert.equal(checkResource('my-domain.example:project-a', 'project'), 'my-domain.example:project-a');
  assert.throws(() => checkResource('--quiet', 'instance'));
  assert.throws(() => decimal('1.5', '--limit'));
  assert.throws(() => decimal('-1', '--retries'));
  assert.equal(decimal('0', '--retries'), 0);
});

const runner = fileURLToPath(new URL('./cloud/run.mjs', import.meta.url));
const fake = `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2), cmd = args.find(a => a.startsWith('--command=')) || '';
fs.appendFileSync(process.env.LOG,JSON.stringify(args)+'\\n');
if (args[2] === 'describe') {
  if (process.env.FAIL === 'describe') process.exit(1);
  console.error('informational diagnostic');
  console.log(fs.existsSync(process.env.STATE) ? 'RUNNING' : 'TERMINATED');
} else if (args[2] === 'start') fs.writeFileSync(process.env.STATE,'');
else if (args[2] === 'stop') fs.unlinkSync(process.env.STATE);
else if (args[1] === 'scp' && args.includes('--recurse')) {
  if (process.env.FAIL === 'download') process.exit(1);
  fs.writeFileSync('received/results.csv',process.env.FAIL === 'empty' ? 'smiles\\n' : 'smiles\\nO\\n');
} else if (args[1] === 'scp') {
  if (fs.readFileSync('input.csv','utf8') !== 'smiles\\nO\\n') process.exit(1);
  if (process.env.FAIL === 'upload') process.exit(1);
} else if (cmd.startsWith('--command=bash ') && process.env.FAIL === 'compute') process.exit(2);
`;
const posix = { skip: process.platform === 'win32' || /\s/.test(process.execPath) };
function run(t, { running = false, failure = '', flags = [], old = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'molastria-validation-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stub = join(root, 'gcloud'), log = join(root, 'calls'), state = join(root, 'state');
  const input = join(root, '分子 (trial & data).csv'), out = join(root, '结果 with spaces');
  writeFileSync(stub, fake, { mode: 0o700 });
  writeFileSync(input, 'smiles\nO\n');
  if (running) writeFileSync(state, '');
  if (old) { mkdirSync(out); writeFileSync(join(out, 'results.csv'), 'earlier run'); }
  const res = spawnSync(process.execPath, [runner, input, '--out', out, '--retries', '0', ...flags], {
    cwd: root, timeout: 20000, encoding: 'utf8',
    env: { PATH: root, HOME: root, TMPDIR: root, LOG: log, STATE: state, FAIL: failure,
      MOLASTRIA_GCP_INSTANCE: 'test-01', MOLASTRIA_GCP_ZONE: 'region-a', MOLASTRIA_GCP_PROJECT: 'study-01' },
  });
  assert.ifError(res.error);
  const calls = readFileSync(log, 'utf8').trim().split('\n').map((s) => JSON.parse(s));
  assert.ok(calls.flat().every((arg) => !arg.includes(root) && arg !== '--strict-host-key-checking=no'));
  assert.deepEqual(readdirSync(root).filter((name) => name.startsWith('molastria-batch-')), []);
  const csv = join(out, 'results.csv');
  const reported = /^Results saved to (.+)$/m.exec(res.stdout)?.[1];
  return { res, calls, on: existsSync(state), result: existsSync(csv) ? readFileSync(csv, 'utf8') : null,
    fresh: reported ? readFileSync(reported, 'utf8') : null };
}
test('a successful batch uses private staging and stops only a VM it started', posix, (t) => {
  const { calls, on, result, res } = run(t, { flags: ['--limit', '5', '--no-m'] });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(on, false);
  assert.equal(result, 'smiles\nO\n');
  const commands = calls.flat().filter((a) => a.startsWith('--command='));
  const folder = commands.find((c) => c.startsWith('--command=mkdir -m 700 ')).split(' ').pop();
  assert.match(folder, /^molastria-batch-[a-f0-9-]{36}$/);
  assert.ok(commands.includes('--command=bash ' + folder + '/remote.sh --no-m --limit 5'));
  assert.ok(commands.includes('--command=rm -rf -- ' + folder));
  assert.deepEqual(calls.filter((a) => ['start', 'stop'].includes(a[2])).map((a) => a[2]), ['start', 'stop']);
});
test('a running VM is left alone, and --keep is honored', posix, (t) => {
  const active = run(t, { running: true });
  assert.equal(active.res.status, 0, active.res.stderr);
  assert.equal(active.on, true);
  assert.equal(active.calls.some((a) => ['start', 'stop'].includes(a[2])), false);
  assert.equal(run(t, { flags: ['--keep'] }).on, true);
});
test('failed status, transfer and computation cannot pass on an old file or leak a local job folder', posix, (t) => {
  const unknown = run(t, { failure: 'describe' });
  assert.equal(unknown.calls.length, 1);
  assert.notEqual(unknown.res.status, 0);
  for (const failure of ['upload', 'download', 'empty', 'compute']) {
    const r = run(t, { failure, old: true });
    assert.notEqual(r.res.status, 0);
    assert.equal(r.on, false);
    assert.equal(r.result, 'earlier run');
    assert.equal(r.fresh, failure === 'compute' ? 'smiles\nO\n' : null);
    assert.ok(!r.calls.flat().some((x) => x.startsWith('--command=rm')));
    assert.match(r.res.stderr, /recovery folder retained/);
  }
});
