// One command for the cloud GPU: start the VM, send the molecules, run UMA (IP/EA, UMA-M check) and MACE-OFF23,
// fetch results.csv for the AI Lab, and stop the VM again, also when something fails. Nothing listens on the internet:
// everything goes through `gcloud compute ssh` / `scp`.
//
//   node tools/cloud/run.mjs candidates.csv [--out dir] [--keep] [--no-m] [--limit N] [--retries N]
//
// candidates.csv is the AI Lab's "导出 CSV" (any CSV with a smiles column works). Results land in
// cloud-results/<time>/results.csv (not committed); drop that file onto the AI Lab's import box.
// The VM comes from tools/cloud/cloud.local.json (kept out of git; see cloud.example.json) or the environment:
// MOLASTRIA_GCP_PROJECT, MOLASTRIA_GCP_ZONE, MOLASTRIA_GCP_INSTANCE. Needs the Google Cloud CLI, logged in.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { checkResource, decimal, invocation } from './gcloud-args.mjs';
import { cpSync, existsSync, mkdirSync, mkdtempSync, copyFileSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const input = args.find((a, i) => !a.startsWith('--') && !['--out', '--limit', '--retries'].includes(args[i - 1]));
if (!input || !existsSync(input)) {
  console.error('Usage: node tools/cloud/run.mjs candidates.csv [--out dir] [--keep] [--no-m] [--limit N] [--retries N]');
  process.exit(2);
}
const local = join(HERE, 'cloud.local.json');
const conf = existsSync(local) ? JSON.parse(readFileSync(local, 'utf8')) : {};
const project = process.env.MOLASTRIA_GCP_PROJECT || conf.project;
const zone = process.env.MOLASTRIA_GCP_ZONE || conf.zone;
const instance = process.env.MOLASTRIA_GCP_INSTANCE || conf.instance;
if (!project || !zone || !instance) {
  console.error('Set the VM in tools/cloud/cloud.local.json (copy cloud.example.json) or MOLASTRIA_GCP_PROJECT / _ZONE / _INSTANCE.');
  process.exit(2);
}
checkResource(project, 'project');
checkResource(zone, 'zone');
checkResource(instance, 'instance');
const retries = decimal(opt('--retries', 6), '--retries');
const limit = decimal(opt('--limit', 0), '--limit');
const where = ['--project', project, '--zone', zone];
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
const out = resolve(opt('--out', join('cloud-results', stamp)));

function gcloud(list, { live = false, quiet = false, cwd } = {}) {
  const { file, args, windowsVerbatimArguments } = invocation(list);
  const r = spawnSync(file, args, { cwd, shell: false, windowsVerbatimArguments, stdio: live ? 'inherit' : 'pipe', encoding: 'utf8' });
  const text = [r.stdout, r.stderr, r.error?.message].filter(Boolean).join('\n');
  if (!live && !quiet && r.status !== 0) process.stderr.write(text);
  return { ok: r.status === 0, text, stdout: (r.stdout || '').trim() };
}
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const status = () => {
  const r = gcloud(['compute', 'instances', 'describe', instance, ...where, '--format=value(status)'], { quiet: true });
  return r.ok ? r.stdout : '';
};

let started = false;
async function main() {
  const lines = readFileSync(input, 'utf8').split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) throw new Error('No input rows to process.');
  if (!/smiles/i.test(lines[0] || '')) throw new Error(`${input}: the first line needs a smiles column`);
  console.log(`${lines.length - 1} rows from ${input} → ${instance} (${zone})`);

  // 1. Start, retrying while the zone has no free GPU.
  const initial = status();
  if (!['RUNNING', 'TERMINATED'].includes(initial)) throw new Error('Could not confirm a stable VM state. No start or stop attempted.');
  if (initial === 'TERMINATED') {
    for (let n = 0; ; n++) {
      console.log(n ? `Starting again (${n}/${retries})…` : 'Starting the VM…');
      const r = gcloud(['compute', 'instances', 'start', instance, ...where], { quiet: true });
      if (r.ok) { started = true; break; }
      if (!/STOCKOUT|RESOURCE_POOL_EXHAUSTED|does not have enough resources/i.test(r.text) || n >= retries) {
        process.stderr.write(r.text);
        throw new Error(/STOCKOUT|EXHAUSTED|enough resources/i.test(r.text)
          ? `No free ${zone} GPU after ${retries} tries. Try later, or move the VM to another zone (docs/RUNBOOK.md).`
          : 'The VM did not start.');
      }
      console.log(`${zone} has no free GPU right now; waiting 60 s`);
      await sleep(60);
    }
  } else console.log('The VM is already running; it will be left running.');

  // 2. Wait for SSH.
  const ssh = (command, opts) => gcloud(['compute', 'ssh', instance, ...where, '--quiet', `--command=${command}`], opts);
  for (let n = 0; !ssh('echo ready', { quiet: true }).ok; n++) {
    if (n > 20) throw new Error('SSH did not come up within 5 minutes.');
    await sleep(15);
  }

  // 3. Send the scripts and the molecules.
  // Use per-run private directories on both sides. Never discard a previous job's data.
  const stage = mkdtempSync(join(tmpdir(), 'molastria-batch-'));
  const remote = 'molastria-batch-' + randomUUID();
  const files = ['batch_uma.py', 'batch_mace.py', 'remote.sh'];
  let owned = false, copied = false, complete = false;
  try {
    for (const f of files) writeFileSync(join(stage, f), readFileSync(join(HERE, f), 'utf8').replace(/\r\n/g, '\n'));
    copyFileSync(input, join(stage, 'input.csv'));
    if (!ssh('mkdir -m 700 ' + remote).ok) throw new Error('Could not create the remote job directory.');
    owned = true;
    // pscp on Windows needs paths relative to the remote home. Input filenames are fixed.
    if (!gcloud(['compute', 'scp', ...files, 'input.csv', instance + ':' + remote + '/', ...where, '--quiet'], { cwd: stage }).ok) {
      throw new Error('Copying to the VM failed.');
    }

    // 4. Run in this terminal so any provider login remains interactive.
    const extra = [flag('--no-m') ? ' --no-m' : '', limit ? ' --limit ' + limit : ''].join('');
    const run = gcloud(['compute', 'ssh', instance, ...where, '--quiet', '--command=bash ' + remote + '/remote.sh' + extra, '--', '-t'], { live: true });
    complete = run.ok;

    // 5. Download into a fresh folder. A stale results.csv in --out must never count as a success.
    const received = join(stage, 'received');
    mkdirSync(received);
    const transfer = gcloud(['compute', 'scp', '--recurse', instance + ':' + remote + '/out/*', 'received', ...where, '--quiet'], { cwd: stage });
    const result = ['results.csv', 'uma_results.csv'].find((name) => {
      const path = join(received, name);
      if (!existsSync(path)) return false;
      const [header, ...rows] = readFileSync(path, 'utf8').trim().split(/\r?\n/);
      return header.split(',').some((col) => /^"?smiles"?$/i.test(col.trim())) && rows.some((r) => r.trim());
    });
    if (!transfer.ok || !result) throw new Error('The current batch returned no verified results.');
    mkdirSync(out, { recursive: true });
    // A caller can reuse an output directory without mixing results or replacing a previous CSV.
    const destination = readdirSync(out).length ? join(out, remote) : out;
    if (destination !== out) mkdirSync(destination);
    for (const file of readdirSync(received)) {
      cpSync(join(received, file), join(destination, file), { recursive: true, force: false, errorOnExist: true });
    }
    copied = true;
    console.log('Results saved to ' + join(destination, result));
    if (!run.ok) {
      console.error('Partial results only. The computation did not finish.');
      process.exitCode = 1;
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
    if (owned) {
      if (complete && copied) {
        // Only the private, freshly created UUID directory belonging to this invocation.
        if (!ssh('rm -rf -- ' + remote).ok) console.warn('Remote job folder still present at ' + remote);
      } else console.warn('Remote recovery folder retained at ' + remote + ' on ' + instance);
    }
  }
}

main().catch((e) => { console.error(`\n${e.message}`); process.exitCode = 1; }).finally(() => {
  // 6. Stop the VM unless it was already running or --keep was given. Its 2-hour limit is the backstop.
  if (started && !flag('--keep')) {
    console.log('Stopping the VM…');
    const stopped = gcloud(['compute', 'instances', 'stop', instance, ...where, '--quiet']);
    if (!stopped.ok) { console.error('VM stop failed. Check its status in Google Cloud.'); process.exitCode = 1; }
    console.log(`VM status: ${status() || 'unknown'}`);
  }
});
