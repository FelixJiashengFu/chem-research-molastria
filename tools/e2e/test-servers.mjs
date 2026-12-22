// Own every listener for this test run. A responding HTTP service on a fixed port
// is insufficient evidence that the process belongs to the current checkout.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

export async function startServers({ python, deno = 'deno', timeout = 60000 } = {}) {
  const children = new Set();
  const cache = python ? mkdtempSync(join(tmpdir(), 'molastria-e2e-')) : '';
  const key = python && randomBytes(24).toString('hex');
  let closing = false;
  const shutdown = () => {
    closing = true;
    for (const child of children) {
      if (child.pid && child.exitCode === null && child.signalCode === null) child.kill();
    }
  };
  const cleanup = () => { if (cache) rmSync(cache, { recursive: true, force: true }); };
  const onExit = () => { shutdown(); cleanup(); };
  const interrupt = () => { shutdown(); process.exit(130); };
  const terminate = () => { shutdown(); process.exit(143); };
  process.once('exit', onExit);
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', terminate);

  async function close() {
    if (closing) return;
    const stopped = [...children].filter(c => c.pid && c.exitCode === null && c.signalCode === null)
      .map(c => new Promise(resolve => c.once('exit', resolve)));
    // Give Python time to close its workers and SQLite before removing the cache.
    closing = true;
    for (const child of children) child.stdin.end();
    const fallback = setTimeout(shutdown, 5000);
    try { await Promise.all(stopped); } finally { clearTimeout(fallback); }
    process.off('exit', onExit);
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
    cleanup();
  }

  // An interactive preview can opt into real providers. Tests must use only the fixture services.
  const env = { ...process.env };
  for (const name of ['PREMIUM_BUNDLE','DEEPSEEK_API_KEY','BRAVE_SEARCH_KEY','UMA_ORIGIN','UMA_SERVER_SECRET','MOLASTRIA_UMA_SECRET']) delete env[name];

  function launch(label, cmd, args, overrides = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn(cmd, args, { cwd: root, stdio: ['pipe','pipe','inherit'], env: { ...env, ...overrides } });
      children.add(child);
      const lines = createInterface({ input: child.stdout });
      let bound = false;
      const timer = setTimeout(() => reject(new Error(label + ' never reported its listening port')), timeout);
      child.once('error', err => { clearTimeout(timer); reject(err); });
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        children.delete(child);
        if (closing) return;
        const error = new Error(label + ' exited unexpectedly (' + (signal ?? code) + ')');
        if (!bound) reject(error);
        else {
          // Stop before any subsequent check can connect to a recycled port.
          console.error(error.message);
          shutdown();
          process.exit(1);
        }
      });
      lines.on('line', line => {
        const match = /^MOLASTRIA_E2E_PORT (\d{1,5})$/.exec(line);
        if (bound || !match || +match[1] < 1 || +match[1] > 65535) return;
        bound = true;
        clearTimeout(timer);
        resolve(+match[1]);
      });
    });
  }

  try {
    const sitePort = await launch('preview', deno, ['run','--allow-net','--allow-read','tools/serve.ts','0','--e2e']);
    const site = 'http://localhost:' + sitePort;
    const fake = { FAKE_AI: '1' };
    if (python) {
      const port = await launch('UMA fixture', python,
        ['-X','utf8','tools/uma-server/server.py','--fake','--port','0','--cache',join(cache,'cache.json')],
        { PYTHONUTF8:'1', MOLASTRIA_UMA_SECRET:key, MOLASTRIA_E2E:'1' });
      fake.UMA_ORIGIN = 'http://127.0.0.1:' + port;
      fake.UMA_SERVER_SECRET = key;
    }
    const apiPort = await launch('account fixture', deno,
      ['run','--allow-net','--allow-env','--allow-read','--allow-write','tools/account-local.ts','0',site,'--e2e'], fake);
    const api = 'http://127.0.0.1:' + apiPort;
    for (const url of [site + '/index.html', api + '/']) {
      const res = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error' });
      await res.arrayBuffer();
      if (!res.ok) throw new Error('Test listener failed readiness: ' + res.status + ' at ' + url);
    }
    return { site, api, close, fakeOrigin: fake.UMA_ORIGIN, fakeKey: key };
  } catch (error) {
    await close();
    throw error;
  }
}
