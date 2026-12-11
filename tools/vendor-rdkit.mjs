// Vendors RDKit_minimal.js, RDKit_minimal.wasm, and the BSD-3-Clause licence for the exact
// @rdkit/rdkit version pinned in public/lab/chem.js into public/lab/vendor/rdkit/.
// Usage:
//   node tools/vendor-rdkit.mjs
//   node tools/vendor-rdkit.mjs --check   (verify vendored files exist and match the pinned version)
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const chemPath = join(repo, 'public', 'lab', 'chem.js');
const outDir = join(repo, 'public', 'lab', 'vendor', 'rdkit');
const checkOnly = process.argv.includes('--check');

const chemSrc = readFileSync(chemPath, 'utf8');
const match = chemSrc.match(/const\s+RDKIT_VERSION\s*=\s*['"]([^'"]+)['"]/);
if (!match) throw new Error('Could not find RDKIT_VERSION in public/lab/chem.js');
const version = match[1];
const pkgSpec = `@rdkit/rdkit@${version}`;

const requiredFiles = ['RDKit_minimal.js', 'RDKit_minimal.wasm', 'THIRD-PARTY-rdkit.md'];
if (checkOnly) {
  for (const name of requiredFiles) {
    const p = join(outDir, name);
    if (!existsSync(p) || statSync(p).size === 0) {
      throw new Error(`Missing or empty vendored RDKit file: public/lab/vendor/rdkit/${name}`);
    }
  }
  const notice = readFileSync(join(outDir, 'THIRD-PARTY-rdkit.md'), 'utf8');
  if (!notice.includes(version)) {
    throw new Error(`THIRD-PARTY-rdkit.md does not match pinned RDKIT_VERSION (${version})`);
  }
  console.log(`RDKit ${version} vendor check passed.`);
  process.exit(0);
}

const work = mkdtempSync(join(tmpdir(), 'molastria-rdkit-'));
try {
  const tarball = execFileSync('npm', ['pack', pkgSpec, '--silent'], { cwd: work, encoding: 'utf8' }).trim().split(/\r?\n/).pop();
  if (!tarball) throw new Error(`npm pack did not return a tarball name for ${pkgSpec}`);
  execFileSync('tar', ['-xzf', tarball], { cwd: work });

  const pkgDir = join(work, 'package');
  const distDir = join(pkgDir, 'dist');
  const jsSrc = join(distDir, 'RDKit_minimal.js');
  const wasmSrc = join(distDir, 'RDKit_minimal.wasm');
  const licSrc = join(pkgDir, 'LICENSE');

  for (const p of [jsSrc, wasmSrc, licSrc]) {
    if (!existsSync(p)) throw new Error(`Expected file missing in ${pkgSpec}: ${p}`);
  }

  mkdirSync(outDir, { recursive: true });
  copyFileSync(jsSrc, join(outDir, 'RDKit_minimal.js'));
  copyFileSync(wasmSrc, join(outDir, 'RDKit_minimal.wasm'));

  const licenseText = readFileSync(licSrc, 'utf8').trim();
  const notice = `# RDKit.js (@rdkit/rdkit)

This directory contains the prebuilt browser distribution of
[RDKit.js](https://github.com/rdkit/rdkit-js) (npm package \`@rdkit/rdkit\`, version \`${version}\`):

- \`RDKit_minimal.js\`
- \`RDKit_minimal.wasm\`

These files are vendored unmodified from \`@rdkit/rdkit@${version}\` using \`node tools/vendor-rdkit.mjs\`
so AI Lab and sibling chemistry pages work offline after extraction without requiring \`cdn.jsdelivr.net\`.

Its licence text, as shipped in \`@rdkit/rdkit@${version}\` (\`LICENSE\`), is reproduced below.

---

${licenseText}
`;
  writeFileSync(join(outDir, 'THIRD-PARTY-rdkit.md'), notice, 'utf8');

  const jsMB = (statSync(join(outDir, 'RDKit_minimal.js')).size / 1048576).toFixed(2);
  const wasmMB = (statSync(join(outDir, 'RDKit_minimal.wasm')).size / 1048576).toFixed(2);
  console.log(`Vendored ${pkgSpec} -> public/lab/vendor/rdkit/ (JS ${jsMB} MB, WASM ${wasmMB} MB)`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
