/* 从 CDN 取程序库：限时，必要时换备用站，都取不到就报错，不让页面一直转圈。
   库仍然只在用到时从 jsDelivr 载入、版本写死（docs/DECISIONS.md 2026-11-10），本文件只管“取不到怎么办”：
   · 5 秒没收到数据，或者直接失败，就同时向 unpkg 要同一个文件（同一个 npm 包、同一个版本），谁先取完用谁的；
   · 12 秒两边都没有再收到一个字节就放弃，Promise 以 Error 结束，页面接着显示自己的那句说明。慢，但一直在下的，不算超时。
   先用 fetch 取（看得见有没有在动，也能中途取消），取完再用 <script> 或 import() 从浏览器缓存里运行，库自己看到的地址仍然是 CDN 的。
   备用站的文件例外：核对的是取到的那一份，运行时再问它一次可能给别的。<script> 写 integrity；模块和 Worker 没有这一项，就直接运行核对过的那一份（blob: 地址）。
   用法（每一页都有：shared-nav.js 先放一个同名的替身，第一次用时才载入本文件）：
     MolAstriaCDN.script(url, { ready: () => window.$3Dmol }) → Promise<ready() 的值>，没写 ready 时是实际用上的地址
     MolAstriaCDN.module(url) → Promise<模块>
     MolAstriaCDN.pick(url) → Promise<实际能用的地址>，这时文件已经在浏览器缓存里：给要自己载入的 Web Worker 和样式表用
     MolAstriaCDN.safe(pick 给的地址) → 真正拿去运行的地址：Worker 里 import 的是它
     MolAstriaCDN.sri(地址) → 备用站的样式表要写的 integrity（jsDelivr 的是空串）
   同一个地址只取一次；失败了不记着，再叫一次就重新取。node 里 module.exports 导出几个常量（tools/desktop-csp-test.mjs 核对桌面版放行了备用站）。 */
(function (root) {
  'use strict';

  const MAIN = 'https://cdn.jsdelivr.net/npm/', SPARE = 'https://unpkg.com/';
  const WAIT = 5000, LIMIT = 12000;
  // 备用站给的文件要和这里的 SHA-384 对得上才运行：页面里存着用户自己的 API key，不能谁给的代码都跑。没登记的文件只限时，不换站。
  // 换库的版本时一起换：curl -s <jsDelivr 的地址> | openssl dgst -sha384 -binary | base64
  const SHA384 = {
    '3dmol@2.5.5/build/3Dmol-min.js': 'OsczYbldvrHgslr9fFp/i4GiLSeuw9l+QIlv99ITw8soOwXcoGeflFMLg+CU/X1d',
    'molstar@5.13.1/build/viewer/molstar.js': '9+z+aIrxLisNnfRcDEuprDk53CvigVeZ0Mj/Ox2zvqpDv/rMAQ7p6sKB6X2Rco9l',
    'three@0.170.0/build/three.module.min.js': 'IDC7sAMAIMB/TZ6dgKKPPAKZ2bXXXP8+FBMBC8cU319eBhKITx+PaalhfDkDNH28',
    'kekule@1.0.4/dist/kekule.min.js': 'LlfGNrNvu3Y+ydRLrJqpKi0epr6HFx56DmR/Xm7i3ouQdYceEIvbu3NXA9cIYpUK',
    'openchemlib@9.25.1/dist/openchemlib.js': '+eETej86qq2r6Re09nMIYW5V26lFRveoppCEzgJzjOao6hplUlFoDxb2e8CLtVVS',
    // 样式和力场参数里没有代码，但换了内容会弄乱页面、算错结构，也核对
    'openchemlib@9.25.1/dist/resources.json': 'aM0yJcwF8ZowkwJzz2w0rsy0rI1JF4Ai0KVVuY/mNPTbtcp6BTckrm+wJkEa6gtI',
    'kekule@1.0.4/dist/themes/default/kekule.css': 'OxShfgecuyeY7o7+fXIiWXLF/Yw0x1MlDu8NKedM0IOgHhE7di0lH9Ws5ZLmGnAO',
    'molstar@5.13.1/build/viewer/theme/light.css': '6ff25LjdtE6p3Lg4Mjnfma82qaModRJWFxVZXACCfNn8lpLyR4raGf720OVHm9MM',
    'molstar@5.13.1/build/viewer/theme/dark.css': '/Fqsd6ZMzufdrInTFTQjQhTuM0TOVsmuNpFCnd6wfM0CZZ9ll964efQlX6bKF1ys',
  };
  const shaOf = (url) => (url.startsWith(MAIN) && SHA384[url.slice(MAIN.length)]) || '';
  /** 同一个文件在备用站的地址；没登记哈希的返回空串。 */
  const mirror = (url) => (shaOf(url) ? SPARE + url.slice(MAIN.length) : '');
  /** 备用站地址的 integrity 值，给 <script>、<link>；jsDelivr 的地址返回空串。 */
  const sri = (src) => { const sha = src.startsWith(SPARE) && SHA384[src.slice(SPARE.length)]; return sha ? `sha384-${sha}` : ''; };
  if (typeof module === 'object' && module.exports) { module.exports = { MAIN, SPARE, LIMIT, SHA384, mirror, sri }; return; }

  const hash = async (parts) => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-384', await new Blob(parts).arrayBuffer()))));
  const checked = new Map(); // 备用站的地址 → 核对过的那一份
  const safe = (src) => checked.get(src) || src;
  /** 把一个文件取完（留在浏览器缓存里），每收到一段叫一次 beat；写了 sha 就核对，对得上的留一份在 checked。 */
  async function pull(url, sha, signal, beat) {
    const res = await fetch(url, { signal, credentials: 'omit' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader(), parts = [];
    for (;;) {
      beat();
      const { done, value } = await reader.read();
      if (done) break;
      if (sha) parts.push(value);
    }
    if (!sha) return;
    if (await hash(parts) !== sha) throw new Error('hash mismatch');
    checked.set(url, URL.createObjectURL(new Blob(parts, { type: 'text/javascript' })));
  }

  const kept = new Map();
  const once = (key, make) => {
    if (!kept.has(key)) kept.set(key, make().catch((e) => { kept.delete(key); throw e; }));
    return kept.get(key);
  };

  const pick = (url) => once(`pick ${url}`, () => new Promise((resolve, reject) => {
    const queue = [[url, '']], stop = new AbortController();
    if (mirror(url)) queue.push([mirror(url), shaOf(url)]);
    let running = 0, wait = 0, limit = 0, over = false;
    const end = (got) => {
      if (over) return;
      over = true;
      clearTimeout(wait); clearTimeout(limit);
      stop.abort(); // 没用上的那一边不再下载
      if (got) resolve(got); else reject(new Error(`could not load ${url}`));
    };
    const next = () => {
      const one = queue.shift();
      if (!one || over) return;
      running++;
      pull(one[0], one[1], stop.signal, beat).then(() => end(one[0]), () => { running--; if (queue.length) next(); else if (!running) end(''); });
    };
    const beat = () => {
      if (over) return;
      clearTimeout(wait); clearTimeout(limit);
      wait = setTimeout(next, WAIT); limit = setTimeout(end, LIMIT, '');
    };
    beat();
    next();
  }));

  const script = (url, { ready } = {}) => once(`script ${url}`, async () => {
    const src = await pick(url);
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.async = true; s.crossOrigin = 'anonymous';
      if (sri(src)) s.integrity = sri(src);
      s.onload = resolve;
      s.onerror = () => { s.remove(); reject(new Error(`could not run ${src}`)); };
      document.head.append(s);
    });
    const got = ready ? ready() : src;
    if (!got) throw new Error(`${src} loaded but is not usable`);
    return got;
  });
  const load = (url) => once(`module ${url}`, () => pick(url).then((src) => import(safe(src))));

  if (!root.MolAstriaCDN?.mirror) root.MolAstriaCDN = { script, module: load, pick, safe, sri, mirror }; // 替身没有 mirror；几处同时要的时候只留第一份
})(typeof window !== 'undefined' ? window : globalThis);
