// Stage only the verified v0.12.0 executables. Never extract a release tree or run an install script.
// macOS and Windows ship bsdtar (including ZIP support). Set DANCE_ARCHIVES for an offline build.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const version = 'v0.12.0';
const base = 'https://github.com/FelixJiashengFu/particle-rust/releases/download/' + version + '/';
const sums = {
  'macos-aarch64': '1ff90f6b6b6d1b0700f35df52d27dc82ea6e190deb865d5d4025956b22524f71',
  'macos-x86_64': '7957b2a0da580f868882972f49e9cb43b64aac7174fa16d1a5741f9e776c781e',
  'windows-x86_64': 'c40dcba526c4a366a52dd3cc042917c1a11df79a3d613957352e61dbb0a15d6f',
};
const dir = fileURLToPath(new URL('src-tauri/binaries/', import.meta.url));
const binary = (target) => join(dir, 'particle-dance-' + target);

function stage(platform, target) {
  const win = platform.startsWith('windows');
  const folder = 'Particle-Dance-' + version + '-' + platform;
  const name = folder + (win ? '.zip' : '.tar.gz');
  const scratch = mkdtempSync(join(tmpdir(), 'molastria-dance-'));
  try {
    const file = join(process.env.DANCE_ARCHIVES || scratch, name);
    if (!process.env.DANCE_ARCHIVES) {
      execFileSync('curl', ['-fsSL', '--retry', '3', '--max-time', '300', '-o', file, base + name], {
        stdio: 'inherit',
      });
    }
    if (createHash('sha256').update(readFileSync(file)).digest('hex') !== sums[platform]) {
      throw new Error('Particle/Dance archive checksum mismatch: ' + name);
    }
    // Git Bash can put GNU tar (no ZIP support) first in PATH on Windows.
    const tar = win ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
    const bin = execFileSync(tar, ['-xOf', file, folder + '/particle-dance' + (win ? '.exe' : '')], {
      maxBuffer: 96 * 1024 * 1024,
    });
    if (bin.length < 1024 || (win && bin.toString('ascii', 0, 2) !== 'MZ'))
      throw Error('Invalid executable in ' + name);
    const path = binary(target);
    writeFileSync(path, bin);
    chmodSync(path, 0o755);
    console.log('Verified Particle/Dance', version, target, bin.length);
    return path;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

mkdirSync(dir, { recursive: true });
if (process.platform === 'darwin') {
  const arm = stage('macos-aarch64', 'aarch64-apple-darwin');
  const intel = stage('macos-x86_64', 'x86_64-apple-darwin');
  const universal = binary('universal-apple-darwin');
  execFileSync('lipo', ['-create', arm, intel, '-output', universal]);
  const archs = execFileSync('lipo', ['-archs', universal], { encoding: 'utf8' }).trim().split(/\s+/);
  if (!['arm64', 'x86_64'].every((a) => archs.includes(a))) throw Error('Incomplete universal binary');
} else if (process.platform === 'win32') {
  stage('windows-x86_64', 'x86_64-pc-windows-msvc.exe');
}
