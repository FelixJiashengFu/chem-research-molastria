// 开放模型馆（public/open-models/om-data.js）的内容完整性：node --test tools/open-models-test.mjs
// 每家公司和每个条目中英两版齐全；类型、使用条件都在定义里；按任务比较引用的条目都存在；链接是 https；
// 每家公司（Meta 除外，它用现成的 /meta/ 页）都有自己的展馆页，页面加载的脚本都在。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../public/', import.meta.url);
const ctx = { window: {} };
vm.runInNewContext(readFileSync(new URL('open-models/om-data.js', root), 'utf8'), ctx);
const D = JSON.parse(JSON.stringify(ctx.window.MOLASTRIA_OM));
const bi = (v, what) => { assert.ok(v && v.zh && v.en, `${what} 缺中文或英文`); };

test('公司和条目：id 唯一、双语、类型和许可都有定义', () => {
  const orgIds = D.orgs.map((o) => o.id);
  assert.equal(new Set(orgIds).size, orgIds.length);
  assert.ok(orgIds.includes('meta') && D.orgs.length >= 10);
  let n = 0;
  for (const o of D.orgs) {
    bi(o.name, `${o.id}.name`); bi(o.blurb, `${o.id}.blurb`);
    if (!o.path) { // Meta 的展馆是现成的 /meta/ 页，没有这几项
      bi(o.lead, `${o.id}.lead`);
      for (const [num, label] of o.facts) { if (typeof num === "object") bi(num, `${o.id}.facts`); else assert.match(String(num), /^[^\u4e00-\u9fff]+$/, `${o.id} 的数字 ${num} 有汉字，要写成中英两版`); bi(label, `${o.id}.facts`); }
      for (const s of o.site) { bi(s, `${o.id}.site`); assert.match(s.href, /^(https:\/\/|\.\.\/)/); }
    }
    const ids = o.items.map((i) => i.id);
    assert.equal(new Set(ids).size, ids.length, `${o.id} 的条目 id 重复`);
    for (const it of o.items) {
      n++;
      const w = `${o.id}:${it.id}`;
      assert.ok(D.kinds[it.kind], `${w} 的类型 ${it.kind}`);
      assert.ok(D.uses[it.use], `${w} 的使用条件 ${it.use}`);
      bi(it.desc, `${w}.desc`);
      if (typeof it.lic === "string") assert.ok(it.lic.trim(), `${w}.lic`); else bi(it.lic, `${w}.lic`); // 许可证名本身不用翻译时写成字符串
      assert.ok(it.name && it.links.length, `${w} 缺名字或链接`);
      for (const [k, u] of it.links) { assert.ok(D.linkNames[k], `${w} 的链接类型 ${k}`); assert.match(u, /^(https:\/\/|\.\.\/)/, `${w} ${u}`); }
      // DOI 链接写成 doi.org，arXiv 写 abs 页
      for (const [, u] of it.links) if (/doi/.test(u)) assert.match(u, /^https:\/\/doi\.org\/10\.\d{4,}\//, `${w} ${u}`);
    }
  }
  assert.ok(n >= 50, `条目只有 ${n} 个`);
});

test('按任务比较：引用的条目都存在，没有空任务', () => {
  const keys = new Set(D.orgs.flatMap((o) => o.items.map((i) => `${o.id}:${i.id}`)));
  for (const t of D.tasks) {
    bi(t, 'task');
    for (const k of t.items) assert.ok(keys.has(k), `任务“${t.zh}”引用的 ${k} 不存在`);
    assert.ok(t.items.length >= 1, `任务“${t.zh}”是空的`);
  }
});

test('页面：母栏目页、每个展馆页、Meta 页都接上了', () => {
  const hub = readFileSync(new URL('open-models/index.html', root), 'utf8');
  assert.match(hub, /data-section="openmodels"/);
  for (const o of D.orgs) {
    if (o.path) continue;
    const f = new URL(`open-models/${o.id}/index.html`, root);
    assert.ok(existsSync(f), `${o.id} 没有展馆页`);
    const h = readFileSync(f, 'utf8');
    assert.match(h, new RegExp(`data-org="${o.id}"`));
    for (const s of ['../../shared-nav.js', '../../open-models/om-data.js', '../../open-models/om.js', '../../meta/meta.css']) assert.ok(h.includes(s), `${o.id} 缺 ${s}`);
  }
  const meta = readFileSync(new URL('meta/index.html', root), 'utf8');
  assert.match(meta, /data-om-host="meta"/);
  assert.match(meta, /id="om-crumbs"/);
  assert.match(meta, /id="om-switch"/);
});

test('英文模式标题无汉字无重复，母栏目页与展馆页 skip 链接带双语属性且 shared-nav.js 在英文模式输出 Skip to content', () => {
  const hubHtml = readFileSync(new URL('open-models/index.html', root), 'utf8');
  assert.match(hubHtml, /<a class="skip" href="#om-orgs" data-zh="跳到内容" data-en="Skip to content" translate="no">跳到内容<\/a>/);
  for (const o of D.orgs) {
    if (o.path) continue;
    const h = readFileSync(new URL(`open-models/${o.id}/index.html`, root), 'utf8');
    assert.match(h, /<a class="skip" href="#om-open" data-zh="跳到内容" data-en="Skip to content" translate="no">跳到内容<\/a>/, `${o.id} 缺双语 skip 链接`);
  }

  const omSrc = readFileSync(new URL('open-models/om.js', root), 'utf8');
  const hubStaticTitle = hubHtml.match(/<title>([^<]+)<\/title>/)?.[1];
  assert.ok(hubStaticTitle);
  const runOmTitle = (lang, orgId = '') => {
    const mkEl = () => ({
      innerHTML: '',
      className: '',
      hidden: false,
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
      before() {},
      querySelector: () => mkEl(),
      querySelectorAll: () => [],
      addEventListener() {},
      parentElement: { querySelector: () => ({ hidden: false }) },
    });
    const doc = {
      title: hubStaticTitle,
      documentElement: { lang },
      body: { dataset: orgId ? { org: orgId } : {} },
      getElementById: () => mkEl(),
      createElement: () => mkEl(),
    };
    const ctxOm = {
      window: { MOLASTRIA_OM: D },
      document: doc,
      localStorage: { getItem: () => null, setItem: () => {} },
      fetch: () => Promise.resolve({ ok: false }),
      setTimeout: () => 0,
    };
    vm.runInNewContext(omSrc, ctxOm);
    return doc.title;
  };

  const enHubTitle = runOmTitle('en');
  assert.equal(enHubTitle, 'Open Model Hall · MolAstria');
  assert.doesNotMatch(enHubTitle, /[\u4e00-\u9fff]/);
  const hubParts = enHubTitle.split(' · ');
  assert.equal(new Set(hubParts).size, hubParts.length, `母栏目页标题有重复片段: ${enHubTitle}`);
  assert.equal(runOmTitle('zh-CN'), hubStaticTitle);

  const enPavTitle = runOmTitle('en', 'deepmind');
  assert.doesNotMatch(enPavTitle, /[\u4e00-\u9fff]/);
  const pavParts = enPavTitle.split(' · ');
  assert.equal(new Set(pavParts).size, pavParts.length, `展馆页标题有重复片段: ${enPavTitle}`);

  const navSrc = readFileSync(new URL('shared-nav.js', root), 'utf8');
  const runSharedNavSkip = (lang, staticSkipSpec) => {
    const STOP = Symbol('stop');
    const mkNode = (tag, attrs = {}, text = '') => ({
      tagName: tag.toUpperCase(),
      id: attrs.id || '',
      className: '',
      textContent: text,
      innerHTML: '',
      attrs: { ...attrs },
      removed: false,
      prepended: [],
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
      hasAttribute(k) { return k in this.attrs; },
      remove() { this.removed = true; },
      addEventListener() {},
      prepend(child) { this.prepended.push(child); throw STOP; },
    });
    const staticSkip = staticSkipSpec ? mkNode('a', staticSkipSpec.attrs, staticSkipSpec.text) : null;
    let navEl = null;
    const doc = {
      readyState: 'loading',
      documentElement: { lang, dataset: {}, classList: { add() {}, remove() {}, toggle() {} } },
      body: { dataset: { section: 'openmodels' }, prepend() {}, appendChild() {}, classList: { add() {} } },
      head: { appendChild() {} },
      currentScript: { src: 'https://molastria.com/shared-nav.js', getAttribute: () => '../shared-nav.js' },
      querySelector: (sel) => (sel.includes('a.skip') ? staticSkip : null),
      querySelectorAll: () => [],
      getElementById: () => null,
      createElement: (tag) => {
        const n = mkNode(tag);
        if (tag === 'header') navEl = n;
        return n;
      },
      addEventListener() {},
    };
    const win = {
      location: { pathname: '/open-models/index.html', search: '', hash: '', href: 'https://molastria.com/open-models/index.html', protocol: 'https:' },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      addEventListener() {},
    };
    try {
      vm.runInNewContext(navSrc, {
        window: win,
        document: doc,
        location: win.location,
        localStorage: { getItem: () => null, setItem: () => {} },
        sessionStorage: { getItem: () => null, setItem: () => {} },
        navigator: { userAgent: '' },
        URL,
      });
    } catch (e) {
      if (e !== STOP) throw e;
    }
    return { skip: navEl?.prepended[0], staticSkip };
  };

  const enOm = runSharedNavSkip('en', {
    attrs: { href: '#om-orgs', 'data-zh': '跳到内容', 'data-en': 'Skip to content', translate: 'no' },
    text: '跳到内容',
  });
  assert.equal(enOm.skip.textContent, 'Skip to content');
  assert.equal(enOm.skip.getAttribute('translate'), 'no');
  assert.equal(enOm.skip.getAttribute('href'), '#om-orgs');
  assert.equal(enOm.staticSkip.removed, true);

  const zhOm = runSharedNavSkip('zh-CN', {
    attrs: { href: '#om-orgs', 'data-zh': '跳到内容', 'data-en': 'Skip to content', translate: 'no' },
    text: '跳到内容',
  });
  assert.equal(zhOm.skip.textContent, '跳到内容');
  assert.equal(zhOm.skip.getAttribute('translate'), 'no');

  const enDataEnOnly = runSharedNavSkip('en', {
    attrs: { href: '#om-orgs', 'data-en': 'Skip to content' },
    text: '跳到内容',
  });
  assert.equal(enDataEnOnly.skip.textContent, 'Skip to content');
  assert.equal(enDataEnOnly.skip.getAttribute('translate'), 'no');

  const enNoDataEn = runSharedNavSkip('en', {
    attrs: { href: '#search' },
    text: '跳到统一搜索',
  });
  assert.equal(enNoDataEn.skip.textContent, '跳到统一搜索');
  assert.equal(enNoDataEn.skip.getAttribute('translate'), null);
});
