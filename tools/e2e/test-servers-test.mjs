// Run with node --test tools/e2e/test-servers-test.mjs. Deno and the local fixtures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';
import { startServers } from './test-servers.mjs';

async function waitForShutdown(url) {
  for (let i=0; i<50; i++) {
    try {
      await (await fetch(url,{signal:AbortSignal.timeout(1000)})).arrayBuffer();
    } catch (e) {
      if (e.cause?.code === 'ECONNREFUSED') return;
      if (e.cause instanceof AggregateError && e.cause.errors.every(err=>err.code==='ECONNREFUSED')) return;
    }
    await pause(60);
  }
  assert.fail('Owned listener remained reachable at ' + url);
}

test('two runners own independent listeners and teardown cannot stop a sibling', async t => {
  const a = await startServers();
  t.after(a.close);
  const b = await startServers();
  t.after(b.close);
  assert.equal(new Set([a.site,a.api,b.site,b.api].map(x=>new URL(x).port)).size,4);
  for (const pair of [a,b]) {
    const response = await fetch(pair.api + '/', {headers:{Origin:pair.site}});
    assert.equal(response.headers.get('access-control-allow-origin'),pair.site);
    assert.equal((await response.json()).service,'molastria-account');
    const home = await (await fetch(pair.site + '/index.html')).text();
    assert.match(home,/MolAstria/);
  }
  const foreign = await fetch(b.api+'/',{headers:{Origin:a.site}});
  await foreign.text();
  assert.notEqual(foreign.headers.get('access-control-allow-origin'),a.site);
  await a.close();
  await Promise.all([a.site,a.api].map(waitForShutdown));
  assert.equal((await (await fetch(b.api+'/')).json()).ok,true);
  await b.close();
  await Promise.all([b.site,b.api].map(waitForShutdown));
});

test('missing server executable fails immediately and leaves no exit hooks', async () => {
  const events = ['exit','SIGINT','SIGTERM'];
  const before = events.map(e=>process.listenerCount(e));
  await assert.rejects(startServers({deno:'molastria-no-such-deno-binary'}), /ENOENT/);
  assert.deepEqual(events.map(e=>process.listenerCount(e)),before);
});

test('the owned Deno pair also shuts down on a lost parent pipe', {timeout:60000}, async t => {
  const mod = JSON.stringify(new URL('./test-servers.mjs',import.meta.url).href);
  const code = 'import {startServers} from '+mod+'; const s = await startServers(); console.log(JSON.stringify([s.site,s.api]));';
  const child = spawn(process.execPath,['--input-type=module','-e',code],{stdio:['ignore','pipe','inherit']});
  t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill()});
  const out = await Promise.race([
    once(child.stdout,'data').then(([b])=>b.toString()),
    once(child,'exit').then(()=>{throw new Error('Fixture parent failed to start')}),
  ]);
  const urls=JSON.parse(out);
  child.kill('SIGKILL');
  await Promise.all(urls.map(waitForShutdown));
});
