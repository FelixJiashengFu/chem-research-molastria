/* ChemAI — DeepSeek / Meta Muse / OpenAI 兼容接口的浏览器端接入层与「AI 研究助手」抽屉。
   API key 只保存在当前浏览器（默认仅本次会话），请求直接发往所选服务商；配置了站点代理时改发代理；
   登录了 MolAstria 账号（pay/account.js）时多一个「MolAstria 托管」服务商，走账号服务的托管额度：Pro 支持者每月一份，免费账号每天少量。
   Public API: ChemAI.chat(), ChemAI.retrieve(), ChemAI.openDrawer(), ChemAI.openSettings(), ChemAI.isReady(). */
(() => {
  'use strict';
  if (window.ChemAI) return;
  const SITE = window.CHEMHUB_AI_CONFIG || {};
  const T = (s) => window.ChemI18n?.t(s) ?? s;
  const isEn = () => document.documentElement.lang === 'en';
  const link = (path) => (window.ChemHub?.link ? window.ChemHub.link(path) : new URL(path, new URL('..', document.currentScript?.src || location.href)).href);

  // ── providers ───────────────────────────────────────────────────────────
  // Prices: USD per 1M tokens, from Muse's own model catalog (2026-10). DeepSeek prices are not listed here.
  const PROVIDERS = {
    deepseek: {
      label: 'DeepSeek', base: 'https://api.deepseek.com', keyUrl: 'https://platform.deepseek.com/api_keys', keyHint: 'sk-…',
      models: [['deepseek-flash', 'DeepSeek V4.1 Flash-1017 · 快速'], ['deepseek-v4-pro', 'DeepSeek V4 Pro · 深度推理']],
      efforts: ['off', 'low', 'high', 'max'], json: true
    },
    muse: {
      label: 'Meta Muse', base: 'https://api.meta.ai/v1', keyUrl: 'https://dev.meta.ai/', keyHint: 'Meta Model API key',
      models: [['muse-spark-1.3', 'Muse Spark 1.3 · 通用，能看图'], ['muse-wonder-1.0', 'Muse Wonder 1.0 · 化学家（最强）'], ['muse-spark-1.2', 'Muse Spark 1.2']],
      efforts: ['off', 'low', 'medium', 'high', 'xhigh', 'max'], json: false,
      prices: { 'muse-wonder-1.0': [4, 20], 'muse-spark-1.3': [1.25, 4.25], 'muse-spark-1.2': [1.25, 4.25] }
    },
    custom: {
      label: '其他兼容接口', base: '', keyUrl: '', keyHint: 'API key', models: [], efforts: ['auto'], json: false
    }
  };
  // Vendor presets for the "other compatible API" provider. Each accepts requests straight from a browser (CORS
  // preflight checked 2026-11-05; Zhipu, Tencent Hunyuan and NVIDIA did not, so they are not listed). Model names
  // are not hard-coded: the settings dialog lists them from the vendor's /models endpoint with the visitor's key.
  const VENDORS = [
    ['openai', 'OpenAI', 'https://api.openai.com/v1', 'https://platform.openai.com/api-keys'],
    ['anthropic', 'Anthropic Claude', 'https://api.anthropic.com/v1', 'https://console.anthropic.com/settings/keys'],
    ['gemini', 'Google Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', 'https://aistudio.google.com/apikey'],
    ['xai', 'xAI Grok', 'https://api.x.ai/v1', 'https://console.x.ai/'],
    ['mistral', 'Mistral', 'https://api.mistral.ai/v1', 'https://console.mistral.ai/api-keys'],
    ['qwen', '阿里云百炼（通义千问）', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 'https://bailian.console.aliyun.com/'],
    ['qwen-intl', 'Alibaba Cloud Model Studio', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', 'https://modelstudio.console.alibabacloud.com/'],
    ['moonshot', '月之暗面 Kimi', 'https://api.moonshot.cn/v1', 'https://platform.moonshot.cn/console/api-keys'],
    ['ark', '火山方舟（豆包）', 'https://ark.cn-beijing.volces.com/api/v3', 'https://console.volcengine.com/ark'],
    ['qianfan', '百度千帆（文心）', 'https://qianfan.baidubce.com/v2', 'https://console.bce.baidu.com/qianfan/'],
    ['minimax', 'MiniMax', 'https://api.minimax.io/v1', 'https://platform.minimax.io/console/keys'],
    ['siliconflow', '硅基流动', 'https://api.siliconflow.cn/v1', 'https://cloud.siliconflow.cn/account/ak'],
    ['openrouter', 'OpenRouter', 'https://openrouter.ai/api/v1', 'https://openrouter.ai/keys'],
    ['groq', 'Groq', 'https://api.groq.com/openai/v1', 'https://console.groq.com/keys'],
    ['together', 'Together AI', 'https://api.together.xyz/v1', 'https://api.together.ai/settings/api-keys'],
    ['fireworks', 'Fireworks AI', 'https://api.fireworks.ai/inference/v1', 'https://app.fireworks.ai/settings/users/api-keys'],
    ['cohere', 'Cohere', 'https://api.cohere.ai/compatibility/v1', 'https://dashboard.cohere.com/api-keys'],
    ['ollama', '本机 Ollama', 'http://localhost:11434/v1', ''],
    ['lmstudio', '本机 LM Studio', 'http://localhost:1234/v1', '']
  ];
  const trimBase = (b) => String(b || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  const vendorOf = (base) => VENDORS.find(([, , b]) => b === trimBase(base));
  // Anthropic answers browsers only when they opt in with this header.
  const extraHeaders = (base) => (/^https:\/\/api\.anthropic\.com(\/|$)/i.test(trimBase(base)) ? { 'anthropic-dangerous-direct-browser-access': 'true' } : {});
  /** Model IDs the key can use, from the vendor's OpenAI-style /models endpoint. */
  async function listModels(base, key) {
    const root = trimBase(base);
    const headers = { ...extraHeaders(root) };
    if (key) headers.Authorization = `Bearer ${key}`;
    if (/api\.anthropic\.com/i.test(root) && key) Object.assign(headers, { 'x-api-key': key, 'anthropic-version': '2023-06-01' });
    const r = await fetch(`${root}/models`, { headers });
    if (!r.ok) throw new Error(friendly(r.status, ''));
    const j = await r.json();
    const ids = (j.data || j.models || []).map((m) => String(m.id || m.name || '').replace(/^models\//, '')).filter(Boolean);
    return [...new Set(ids)].sort();
  }
  if (SITE.proxy) PROVIDERS.proxy ={ label: SITE.proxyLabel || '站点代理', base: SITE.proxy, models: [...PROVIDERS.deepseek.models, ...PROVIDERS.muse.models], efforts: ['off', 'low', 'high'], json: false, proxy: true };
  const EFFORT_LABEL = { off: '关闭思考（最快）', low: '低', medium: '中', high: '高', xhigh: '很高', max: '最高', auto: '由服务商决定' };

  // ── settings ────────────────────────────────────────────────────────────
  const STORE = 'chemhub-ai';
  const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };

  // ── Mascots: the assistant's face in the header, the welcome card and above every answer. The header one is a
  //    button that opens a picker; the choice is kept in molastria-ai-mascot. 星环 (the site's emblem) is the classic.
  const MASCOT_KEY = 'molastria-ai-mascot';
  const MASCOTS = [
    { id: 'astra', zh: '星环', en: 'Astra', note: ['经典', 'Classic'], svg: '<ellipse class="mz-s mz-thin" cx="19" cy="21" rx="15" ry="5.6" transform="rotate(-28 19 21)"/><path class="mz-s" d="M19 11.2 27.5 16.1v9.8L19 30.8l-8.5-4.9v-9.8Z"/><circle class="mz-s mz-thin" cx="19" cy="21" r="4.9"/><path class="mz-solid" d="M30.6 4.2c.5 3 1.6 4.1 4.6 4.6-3 .5-4.1 1.6-4.6 4.6-.5-3-1.6-4.1-4.6-4.6 3-.5 4.1-1.6 4.6-4.6Z"/><circle class="mz-solid" cx="5.6" cy="26.2" r="1.3"/>' },
    { id: 'benzo', zh: '苯苯', en: 'Benzo', note: ['苯环', 'Benzene ring'], svg: '<path class="mz-soft" d="M20 5 33 12.5v15L20 35 7 27.5v-15Z"/><path class="mz-s" d="M20 5 33 12.5v15L20 35 7 27.5v-15Z"/><circle class="mz-ink" cx="15.2" cy="19" r="2"/><circle class="mz-ink" cx="24.8" cy="19" r="2"/><circle class="mz-shine" cx="15.9" cy="18.2" r=".6"/><circle class="mz-shine" cx="25.5" cy="18.2" r=".6"/><path class="mz-s mz-thin" d="M16.6 24.2q3.4 2.9 6.8 0"/><circle class="mz-blush" cx="11.8" cy="23.4" r="1.9"/><circle class="mz-blush" cx="28.2" cy="23.4" r="1.9"/>' },
    { id: 'electra', zh: '小电子', en: 'Electra', note: ['原子', 'Atom'], svg: '<ellipse class="mz-s mz-thin" cx="20" cy="20" rx="16.5" ry="6.2" transform="rotate(32 20 20)"/><ellipse class="mz-s mz-thin" cx="20" cy="20" rx="16.5" ry="6.2" transform="rotate(-32 20 20)"/><circle class="mz-solid" cx="20" cy="20" r="8.2"/><circle class="mz-eye" cx="17.3" cy="19.2" r="1.45"/><circle class="mz-eye" cx="22.7" cy="19.2" r="1.45"/><path class="mz-mouth" d="M17.7 22.5q2.3 1.9 4.6 0"/><circle class="mz-solid" cx="33.6" cy="10.8" r="1.7"/><circle class="mz-solid" cx="7" cy="30.4" r="1.2"/>' },
    { id: 'flasky', zh: '烧瓶', en: 'Flasky', note: ['实验', 'Lab'], svg: '<path class="mz-soft" d="M12.8 23h14.4l3.3 6a3.5 3.5 0 0 1-3 5.2h-15a3.5 3.5 0 0 1-3-5.2Z"/><path class="mz-s" d="M15.6 5.6h8.8M17.5 5.6v8.9L9.5 29a3.5 3.5 0 0 0 3 5.2h15a3.5 3.5 0 0 0 3-5.2l-8-14.5V5.6"/><circle class="mz-ink" cx="16.4" cy="27.6" r="1.6"/><circle class="mz-ink" cx="23.6" cy="27.6" r="1.6"/><path class="mz-s mz-thin" d="M18.2 30.4q1.8 1.5 3.6 0"/><circle class="mz-s mz-thin" cx="21.4" cy="18.6" r="1.4"/><circle class="mz-solid" cx="18.6" cy="14.6" r=".9"/>' },
    { id: 'aqua', zh: '水分子', en: 'Aqua', note: ['H₂O', 'H₂O'], svg: '<path class="mz-s" d="M13.4 16.4 10.6 12.8M26.6 16.4l2.8-3.6"/><circle class="mz-solid" cx="9.2" cy="10.6" r="4.2"/><circle class="mz-solid" cx="30.8" cy="10.6" r="4.2"/><circle class="mz-soft" cx="20" cy="23.5" r="10.5"/><circle class="mz-s" cx="20" cy="23.5" r="10.5"/><circle class="mz-ink" cx="16.4" cy="22.6" r="1.8"/><circle class="mz-ink" cx="23.6" cy="22.6" r="1.8"/><circle class="mz-shine" cx="17" cy="21.9" r=".55"/><circle class="mz-shine" cx="24.2" cy="21.9" r=".55"/><path class="mz-s mz-thin" d="M17.4 27.2q2.6 2.2 5.2 0"/>' },
    { id: 'owl', zh: '猫头鹰博士', en: 'Dr. Owl', note: ['博学', 'Scholar'], svg: '<path class="mz-soft" d="M8 12 7 5.5l6.5 3.5Q20 6.6 26.5 9L33 5.5 32 12q2.5 4 2.5 9 0 13-14.5 13T5.5 21q0-5 2.5-9Z"/><path class="mz-s" d="M8 12 7 5.5l6.5 3.5Q20 6.6 26.5 9L33 5.5 32 12q2.5 4 2.5 9 0 13-14.5 13T5.5 21q0-5 2.5-9Z"/><path class="mz-s mz-thin" d="M14.5 14.4l4 2.3v4.6l-4 2.3-4-2.3v-4.6ZM25.5 14.4l4 2.3v4.6l-4 2.3-4-2.3v-4.6ZM18.5 19h3"/><circle class="mz-ink" cx="14.5" cy="19" r="1.8"/><circle class="mz-ink" cx="25.5" cy="19" r="1.8"/><path class="mz-solid" d="M20 24 18.4 26.2 20 28.3l1.6-2.1Z"/>' },
  ];
  let mascot = safe(() => localStorage.getItem(MASCOT_KEY)) || 'astra';
  const mascotOf = (id = mascot) => MASCOTS.find((m) => m.id === id) || MASCOTS[0];
  const mascotSvg = (id) => `<svg viewBox="0 0 40 40" aria-hidden="true" focusable="false">${mascotOf(id).svg}</svg>`;
  const orb = () => `<span class="cai-orb" data-mascot="${mascotOf().id}" aria-hidden="true">${mascotSvg()}</span>`;
  // Hosted quota for signed-in accounts (Pro by the month, free accounts by the day); follows sign-in and sign-out without a reload.
  const proToken = () => safe(() => localStorage.getItem('molastria-session'), '') || '';
  const proAccount = () => (proToken() ? safe(() => JSON.parse(localStorage.getItem('molastria-account') || 'null'), null) : null);
  function syncHosted() {
    const a = proAccount();
    // A free account has hosted AI only while the service gives free accounts an allowance (usage.limit > 0).
    if (!a?.api || !(a.pro || (a.usage?.period === 'day' && a.usage.limit > 0))) { delete PROVIDERS.hosted; return; }
    const names = Object.fromEntries([...PROVIDERS.deepseek.models, ...PROVIDERS.muse.models]);
    // An account cached before the service reported its models falls back to the service's own default list.
    const ids = a.models?.length ? a.models : ['deepseek-flash'];
    const HOSTED_LABEL = { 'deepseek-v4-pro': 'DeepSeek V4 Pro · 深度推理（每次计 3 次额度）' };
    const models = ids.map((id) => [id, HOSTED_LABEL[id] || names[id] || id]);
    PROVIDERS.hosted = { label: 'MolAstria 托管', base: `${a.api}/ai/chat`, models, efforts: ['off', 'low', 'high'], json: models.every(([id]) => id.startsWith('deepseek')), proxy: true, hosted: true, usage: a.usage };
  }
  syncHosted();
  document.addEventListener('molastria:account', syncHosted);
  // The account service reports "used/limit" after each hosted call; keep the cached account in step.
  function noteUsage(header) {
    const [asks, limit] = header.split('/').map(Number);
    const a = proAccount();
    if (!a || !Number.isFinite(asks) || !Number.isFinite(limit)) return;
    a.usage = { ...(a.usage || {}), asks, limit };
    safe(() => localStorage.setItem('molastria-account', JSON.stringify(a)));
    document.dispatchEvent(new CustomEvent('molastria:account', { detail: a })); // the account page's meter follows
  }
  const hostedLine = () => { const u = PROVIDERS.hosted?.usage; return !u ? '免配 key' : u.period === 'day' ? `免配 key · 今天剩余 ${Math.max(0, u.limit - u.asks)} 次` : `免配 key · 本月剩余 ${Math.max(0, u.limit - u.asks)} 次`; };
  function settings() {
    const saved = safe(() => JSON.parse(localStorage.getItem(STORE) || 'null'), null) || {};
    const provider = PROVIDERS[saved.provider] ? saved.provider : (PROVIDERS.hosted ? 'hosted' : SITE.proxy ? 'proxy' : (PROVIDERS[SITE.defaultProvider] ? SITE.defaultProvider : 'deepseek'));
    const s = {
      provider,
      models: Object.assign({ deepseek: 'deepseek-flash', muse: 'muse-spark-1.3', custom: '', proxy: 'deepseek-flash', hosted: 'deepseek-flash' }, saved.models || {}),
      customBase: saved.customBase || '',
      effort: Object.assign({ deepseek: 'low', muse: 'low', custom: 'auto', proxy: 'low', hosted: 'low' }, saved.effort || {}),
      remember: !!saved.remember,
      keys: saved.remember ? Object.assign({}, saved.keys || {}) : {}
    };
    // A Pro account beats a provider that has no key yet.
    if (PROVIDERS.hosted && s.provider !== 'hosted' && !isReady(s)) s.provider = 'hosted';
    return s;
  }
  function keyFor(s, provider = s.provider) {
    if (PROVIDERS[provider]?.proxy) return '';
    return s.keys[provider] || safe(() => sessionStorage.getItem(`${STORE}-key:${provider}`), '') || '';
  }
  function save(s, keyUpdates = {}) {
    for (const [p, k] of Object.entries(keyUpdates)) {
      safe(() => k ? sessionStorage.setItem(`${STORE}-key:${p}`, k) : sessionStorage.removeItem(`${STORE}-key:${p}`));
      if (k) s.keys[p] = k; else delete s.keys[p];
    }
    // Keys reach localStorage only while "remember" is ticked; unticking it rewrites the record without them.
    const keys = {};
    if (s.remember) for (const p of Object.keys(PROVIDERS)) { const k = keyFor(s, p); if (k) keys[p] = k; }
    safe(() => localStorage.setItem(STORE, JSON.stringify({ provider: s.provider, models: s.models, customBase: s.customBase, effort: s.effort, remember: s.remember, keys })));
    // Flag read by shared-nav.js for the header's status dot.
    safe(() => isReady(s) ? sessionStorage.setItem(`${STORE}-key`, '1') : sessionStorage.removeItem(`${STORE}-key`));
    document.dispatchEvent(new Event('chemhub:ai-config'));
  }
  const isReady = (s = settings()) => !!PROVIDERS[s.provider]?.proxy || (!!keyFor(s) && (s.provider !== 'custom' || (!!s.customBase && !!s.models.custom)));
  // A saved hosted model the quota no longer offers falls back to the first one it does (the service would switch it anyway).
  const modelOf = (s) => {
    const p = PROVIDERS[s.provider], m = s.models[s.provider];
    if (p.hosted && p.models.length && !p.models.some(([id]) => id === m)) return p.models[0][0];
    return m || p.models[0]?.[0] || '';
  };
  function priceOf(model) {
    for (const p of Object.values(PROVIDERS)) if (p.prices?.[model]) return p.prices[model];
    return null;
  }
  function costOf(model, usage) {
    const p = priceOf(model);
    if (!p || !usage) return null;
    return (usage.prompt_tokens || 0) * p[0] / 1e6 + (usage.completion_tokens || 0) * p[1] / 1e6;
  }

  // ── transport ───────────────────────────────────────────────────────────
  function endpoint(s) {
    const p = PROVIDERS[s.provider];
    if (p.proxy) return p.base;
    const base = (s.provider === 'custom' ? s.customBase : p.base).trim().replace(/\/+$/, '');
    if (!/^https:\/\//i.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(base)) throw new Error('接口地址必须是 https:// 开头（本机调试可用 http://localhost）');
    return /\/chat\/completions$/.test(base) ? base : `${base}/chat/completions`;
  }
  function effortParams(provider, effort) {
    if (provider === 'deepseek' || provider === 'proxy' || provider === 'hosted') {
      if (effort === 'off') return { thinking: { type: 'disabled' } };
      return { reasoning_effort: effort === 'medium' ? 'high' : (['low', 'high', 'max'].includes(effort) ? effort : 'low') };
    }
    if (provider === 'muse') return { reasoning_effort: effort === 'off' ? 'minimal' : effort };
    return {};
  }
  function friendly(status, message) {
    const m = String(message || '').slice(0, 300);
    if (status === 401 || status === 403) return `API key 无效、已过期或没有该模型的权限（${status}）。${m}`;
    if (status === 402) return `账户余额不足（402）。${m}`;
    if (status === 404) return `接口地址或模型名不存在（404）。${m}`;
    if (status === 429) return `请求太频繁或额度已用尽（429），稍后再试。${m}`;
    if (status >= 500) return `服务商暂时不可用（${status}），稍后再试。${m}`;
    return `请求失败（${status}）。${m}`;
  }
  async function* sse(response) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, cut).replace(/\r$/, '');
        buffer = buffer.slice(cut + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        try { yield JSON.parse(data); } catch { /* keep-alive or partial noise */ }
      }
    }
  }

  // ── images ──────────────────────────────────────────────────────────────
  // A message's content is a string, or (for a user turn with photos) OpenAI-style parts:
  // [{type:'text', text}, {type:'image_url', image_url:{url:'data:image/jpeg;base64,…'}}]. The account service counts
  // each photo like IMAGE_CHARS characters of text (deploy/account-worker.js has the same number).
  const IMAGE_CHARS = 3000, MAX_IMAGES = 4;
  const imagesOf = (content) => (Array.isArray(content) ? content.filter((p) => p?.type === 'image_url') : []);
  const textOf = (content) => (Array.isArray(content) ? content.filter((p) => p?.type === 'text').map((p) => p.text).join('\n') : String(content ?? ''));
  const charsOf = (content) => textOf(content).length + imagesOf(content).length * IMAGE_CHARS;
  const hasImages = (messages) => messages.some((m) => imagesOf(m.content).length);
  /** Text plus photos as one user turn's content (a plain string when there are no photos). */
  const withImages = (text, images = []) => (images.length ? [{ type: 'text', text: String(text || '') }, ...images.slice(0, MAX_IMAGES).map((url) => ({ type: 'image_url', image_url: { url } }))] : String(text || ''));
  // Which models read images. DeepSeek: the Flash model takes images in Chat Completions (api-docs.deepseek.com/guides/vision,
  // checked 2026-11-11); V4 Pro is not listed there. Muse Spark reads images (the Meta page uses it); Wonder is not
  // documented as doing so. Another compatible API: the visitor's own model; the request is simply tried.
  const SEES = { deepseek: /^deepseek-flash$/, proxy: /^(deepseek-flash|muse-spark)/, hosted: /^deepseek-flash$/, muse: /^muse-spark/ };
  const canSee = (provider, model) => provider === 'custom' || !!SEES[provider]?.test(String(model || ''));
  /** The model to use for a request with images: the chosen one if it reads images, else one of the same provider that does (or ''). */
  function visionModel(s = settings()) {
    const p = PROVIDERS[s.provider], m = modelOf(s);
    if (!p) return '';
    if (canSee(s.provider, m)) return m;
    if (s.provider === 'muse') return 'muse-spark-1.3';
    if (p.hosted) return p.models.some(([id]) => id === 'deepseek-flash') ? 'deepseek-flash' : '';
    return s.provider === 'deepseek' || s.provider === 'proxy' ? 'deepseek-flash' : '';
  }
  /**
   * A photo or screenshot as a JPEG data URL, at most `max` px on the long side (DeepSeek scales images to about
   * 1300 px anyway), plus a small thumbnail for the page. Transparent areas turn white.
   * @returns {Promise<{url:string, thumb:string, width:number, height:number}>}
   */
  async function readImage(file, { max = 1280, quality = 0.82, thumb = 160 } = {}) {
    if (!file || !/^image\//i.test(file.type || '') && !/\.(jpe?g|png|gif|webp|heic|heif|bmp)$/i.test(file.name || '')) throw new Error('这不是图片文件');
    if (file.size > 40 * 1024 * 1024) throw new Error('图片太大（超过 40 MB）');
    let img;
    try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {
      img = await new Promise((resolve, reject) => {
        const el = new Image(), u = URL.createObjectURL(file);
        el.onload = () => { URL.revokeObjectURL(u); resolve(el); };
        el.onerror = () => { URL.revokeObjectURL(u); reject(new Error('这张图片读不出来，换成 JPEG 或 PNG 试试')); };
        el.src = u;
      });
    }
    const w0 = img.width || img.naturalWidth, h0 = img.height || img.naturalHeight;
    if (!w0 || !h0) throw new Error('这张图片读不出来，换成 JPEG 或 PNG 试试');
    const draw = (side, q) => {
      const k = Math.min(1, side / Math.max(w0, h0)), w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
      g.drawImage(img, 0, 0, w, h);
      return { url: c.toDataURL('image/jpeg', q), width: w, height: h };
    };
    let out = draw(max, quality);
    // Keep each photo under ~600 000 characters so a request with four of them stays small for the account service.
    for (let side = max, q = quality; out.url.length > 600000 && side > 480;) { side = Math.round(side * 0.8); q = Math.max(0.6, q - 0.06); out = draw(side, q); }
    const small = draw(thumb, 0.7).url;
    img.close?.();
    return { ...out, thumb: small };
  }
  /** Image files from a paste or drop (screenshots, photos copied from the Photos app). */
  function imageFiles(dt) {
    const files = [...(dt?.files || [])].filter((f) => /^image\//i.test(f.type));
    return files.length ? files : [...(dt?.items || [])].filter((it) => it.kind === 'file' && /^image\//i.test(it.type)).map((it) => it.getAsFile()).filter(Boolean);
  }
  /** Every file from a paste or drop. */
  function droppedFiles(dt) {
    const files = [...(dt?.files || [])];
    return files.length ? files : [...(dt?.items || [])].filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter(Boolean);
  }

  // ── files ───────────────────────────────────────────────────────────────
  // Documents are read in the browser and go to the model as text, inside the question (public/ai/files-core.js
  // has the rules; tools/ai-files-test.mjs tests them). Nothing is uploaded anywhere but to the chosen AI service.
  // PDF needs pdf.js (Apache-2.0), loaded from jsDelivr the first time a PDF is attached; a scanned PDF (no text
  // layer) becomes photos of its first pages instead, for a model that reads images.
  let filesCore = null;
  function loadFilesCore() {
    if (window.MOLASTRIA_AI_FILES) return Promise.resolve(window.MOLASTRIA_AI_FILES);
    return filesCore || (filesCore = new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = link('ai/files-core.js');
      el.onload = () => (window.MOLASTRIA_AI_FILES ? resolve(window.MOLASTRIA_AI_FILES) : reject(new Error('文件模块没有载入，请刷新页面')));
      el.onerror = () => { filesCore = null; reject(new Error('文件模块没有载入，请刷新页面')); };
      document.head.append(el);
    }));
  }
  const PDFJS_VERSION = '6.4.299';
  const PDFJS = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/`;
  let pdfLib = null;
  function loadPdf() {
    return pdfLib || (pdfLib = import(`${PDFJS}pdf.min.mjs`).then((m) => { m.GlobalWorkerOptions.workerSrc = `${PDFJS}pdf.worker.min.mjs`; return m; }, () => { pdfLib = null; throw new Error('PDF 阅读器载入失败（需要联网访问 cdn.jsdelivr.net）'); }));
  }
  const MAX_PDF_PAGES = 300, RAW_TEXT = 400000;
  /** A PDF's text layer, page by page; a scan comes back as up to MAX_IMAGES page photos. */
  async function pdfText(file) {
    const lib = await loadPdf();
    const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
    let doc;
    try { doc = await task.promise; } catch (err) {
      task.destroy?.();
      throw new Error(err?.name === 'PasswordException' ? '这个 PDF 设了密码，先在别的软件里去掉密码再附上' : '这个 PDF 读不出来，可能已损坏');
    }
    const pages = doc.numPages, parts = [];
    let chars = 0;
    for (let i = 1; i <= Math.min(pages, MAX_PDF_PAGES) && chars < RAW_TEXT; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      const t = tc.items.map((it) => (it.str || '') + (it.hasEOL ? '\n' : '')).join('').trim();
      parts.push(`[第 ${i} 页]\n${t}`);
      chars += t.length;
      page.cleanup();
    }
    let images = [];
    if (chars < 40 * Math.min(pages, MAX_PDF_PAGES)) {
      // no text layer (a scan or a photographed handout): look at the first pages instead
      for (let i = 1; i <= Math.min(pages, MAX_IMAGES); i++) {
        const page = await doc.getPage(i);
        const v1 = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(3, 1600 / Math.max(v1.width, v1.height)) });
        const c = document.createElement('canvas');
        c.width = Math.ceil(viewport.width); c.height = Math.ceil(viewport.height);
        const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: g, canvas: c, viewport }).promise;
        const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
        images.push(await readImage(new File([blob], `page-${i}.jpg`, { type: 'image/jpeg' })));
        page.cleanup();
      }
    }
    task.destroy?.();
    return { text: images.length ? '' : parts.join('\n\n'), pages, images };
  }
  /**
   * A document attached to a question, read into text.
   * @returns {Promise<{name, kind, label, text, total, pages?, images?}>} text is tidied, at most RAW_TEXT characters
   *   (the share for one question is cut at send time); images only for a scanned PDF.
   */
  async function readFile(file) {
    const F = await loadFilesCore();
    const k = F.kindOf(file.name, file.type);
    const name = String(file.name || T('未命名文件')).replace(/^.*[\\/]/, '').slice(0, 120);
    if (k.kind === 'old-office') throw new Error(T(`“${name}”是旧版 Office 格式，先另存为 .${k.want} 再附上`));
    if (k.kind === 'image') throw new Error('图片请用照片的方式附上');
    if (file.size > F.LIMITS.rawBytes) throw new Error(T(`“${name}”太大（超过 25 MB）`));
    let text = '', pages, images;
    if (k.kind === 'pdf') ({ text, pages, images } = await pdfText(file));
    else if (k.kind === 'docx' || k.kind === 'xlsx' || k.kind === 'pptx') {
      try { text = await F.officeText(k.kind, await file.arrayBuffer()); } catch { throw new Error(T(`“${name}”读不出来，可能已损坏或加了密码`)); }
    } else {
      text = F.decode(await file.slice(0, RAW_TEXT * 4).arrayBuffer());
      if (!F.sniffText(text)) throw new Error(T(`“${name}”看起来不是文本文件，读不了`));
      if (/\.ipynb$/i.test(name)) text = F.notebookText(text) ?? text;
    }
    text = F.tidy(text).slice(0, RAW_TEXT);
    if (!text && !images?.length) throw new Error(T(`“${name}”里没有读到文字`));
    const out = { name, kind: k.kind, label: k.label, text, total: text.length };
    if (pages) out.pages = pages;
    if (images?.length) out.images = images;
    return out;
  }
  /** Cut the documents of one question to its share of `budget` characters. → [{name, label, text, total, clipped, pages}] */
  function fitFiles(docs, budget) {
    const F = window.MOLASTRIA_AI_FILES;
    const withText = docs.filter((d) => d.text);
    const limits = F.share(withText.map((d) => d.text.length), budget);
    return withText.map((d, i) => { const c = F.clip(d.text, limits[i]); return { name: d.name, label: d.label, text: c.text, total: d.total, clipped: c.clipped, ...(d.pages ? { pages: d.pages } : {}) }; });
  }
  const fileBudget = (provider = settings().provider) => (PROVIDERS[provider]?.hosted ? window.MOLASTRIA_AI_FILES?.LIMITS.hosted : window.MOLASTRIA_AI_FILES?.LIMITS.own) || 30000;

  // ── voice ───────────────────────────────────────────────────────────────
  // Speech to text with the browser's own recognizer (Web Speech API): Chrome and Edge send the audio to their
  // vendor's servers, Safari (macOS, iPhone, iPad) to Apple's and needs Siri / Dictation turned on. Firefox has none.
  // The desktop app does not use it (the system web views either lack it or need permissions the app does not ask
  // for); there, and wherever the API is missing, the button explains the system's own dictation instead, which
  // types into any text box.
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const inDesktopApp = () => !!(window.__TAURI_INTERNALS__ || window.__TAURI__);
  const canListen = () => !!Recognition && !inDesktopApp();
  function systemDictation() {
    const ua = navigator.userAgent || '', touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
    if (/iPhone|iPad|iPod/.test(ua) || touchMac) return T('可以点键盘上的麦克风键说话，系统会把话打成字。');
    if (/Android/.test(ua)) return T('可以用输入法上的麦克风键说话。');
    if (/Mac/.test(ua)) return T('可以用 macOS 的听写：在输入框里按两下 Fn（地球仪）键，说完再按一下。');
    if (/Windows/.test(ua)) return T('可以用 Windows 的语音输入：在输入框里按 Win + H。');
    return T('可以用系统或输入法自带的语音输入。');
  }
  /**
   * Dictation into a text box. → {toggle(), stop(), active()}
   * Spoken words go in at the caret; what is still being recognized shows live and is replaced as it firms up.
   * @param {HTMLTextAreaElement|HTMLInputElement|(() => HTMLTextAreaElement)} target - the box, or a function that finds it
   *   (for pages that redraw their forms)
   * @param {{button?: Element|(() => Element), onNote?: (text: string) => void, lang?: () => string}} o
   */
  function dictation(target, o = {}) {
    const box = () => (typeof target === 'function' ? target() : target);
    const btn = () => (typeof o.button === 'function' ? o.button() : o.button);
    let rec = null, before = '', after = '', finals = '', dropped = false;
    const note = (t) => o.onNote?.(t);
    const paint = (interim = '') => {
      const input = box();
      if (!input) return;
      const said = (finals + interim).trim();
      const gap = (a, b) => (a && b && !/\s$/.test(a) && !/^[\s，。,.!?！？]/.test(b) && /[A-Za-z0-9]$/.test(a) && /^[A-Za-z0-9]/.test(b) ? ' ' : '');
      input.value = before + gap(before, said) + said + gap(said, after) + after;
      const caret = (before + gap(before, said) + said).length;
      try { input.setSelectionRange(caret, caret); } catch {}
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const setState = (on) => { const b = btn(); if (b) { b.dataset.listening = on ? 'true' : 'false'; b.setAttribute('aria-pressed', String(on)); } };
    const stop = () => { try { rec?.stop(); } catch {} };
    // the text box was sent or cleared: forget what is still coming
    const cancel = () => { if (!rec) return; dropped = true; try { rec.abort(); } catch {} };
    function start() {
      if (!canListen()) { note(systemDictation()); return; }
      rec = new Recognition();
      rec.lang = o.lang?.() || (document.documentElement.lang === 'en' ? 'en-US' : 'zh-CN');
      rec.interimResults = true;
      rec.continuous = true;
      const input = box();
      if (!input) return;
      const v = input.value, a = input.selectionStart ?? v.length, b = input.selectionEnd ?? v.length;
      before = v.slice(0, a); after = v.slice(b); finals = ''; dropped = false;
      rec.onresult = (e) => {
        if (dropped) return;
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) finals += r[0].transcript; else interim += r[0].transcript;
        }
        paint(interim);
      };
      rec.onerror = (e) => {
        const why = {
          'not-allowed': T('没有拿到麦克风权限。在浏览器地址栏左边的网站设置里允许麦克风，再点一次。'),
          'service-not-allowed': T('这个浏览器现在不让网页用语音识别（Safari 要在系统设置里打开 Siri 或听写）。') + ' ' + systemDictation(),
          'audio-capture': T('没有找到麦克风。'),
          network: T('语音识别要连接浏览器厂商的服务器，现在连不上。') + ' ' + systemDictation(),
          'no-speech': T('没有听到声音，再点一次麦克风试试。'),
          'language-not-supported': T('这个浏览器的语音识别不支持当前语言。') + ' ' + systemDictation()
        }[e.error];
        if (why) note(why);
      };
      rec.onend = () => { if (!dropped) paint(); rec = null; setState(false); };
      try { rec.start(); setState(true); note(''); } catch { rec = null; note(systemDictation()); }
    }
    return { toggle: () => (rec ? stop() : start()), stop, cancel, active: () => !!rec };
  }

  // The hosted quota counts a long request as several answers (see deploy/account-worker.js), so a long
  // conversation sends only as much of its history as one answer allows. The system prompt and the newest message stay.
  function fitHosted(messages, maxChars = 12000) {
    const kept = [...messages];
    const size = () => kept.reduce((n, m) => n + charsOf(m.content), 0);
    while (size() > maxChars && kept.length > 2) kept.splice(kept[0].role === 'system' ? 1 : 0, 1);
    return kept;
  }

  /**
   * One chat completion, streamed.
   * @param {object} o - {messages, json, effort, maxTokens, temperature, signal, onDelta(text, full), onReasoning(text, full), provider, model}
   * @returns {Promise<{text, reasoning, usage, model, provider, cost, ms}>}
   */
  async function chat(o) {
    const s = settings();
    const provider = o.provider || s.provider;
    if (!PROVIDERS[provider]) throw new Error('未知的 AI 服务');
    const conf = { ...s, provider };
    if (!isReady(conf)) throw Object.assign(new Error('还没有配置 API key。点右上角「AI 助手」→ 设置，填入 DeepSeek 或 Muse 的 key。'), { code: 'no-key' });
    const images = hasImages(o.messages);
    let model = o.model || modelOf(conf);
    if (images && !canSee(provider, model)) {
      model = o.model ? '' : visionModel(conf);
      if (!model) throw Object.assign(new Error(PROVIDERS[provider].hosted ? '托管额度现在的模型不能看图。可以在 AI 设置里换成 DeepSeek（自己的 key）或 Meta Muse Spark。' : '现在选的模型不能看图。在 AI 设置里换成 DeepSeek V4.1 Flash-1017 或 Meta Muse Spark 再试。'), { code: 'no-vision' });
    }
    const effort = o.effort || s.effort[provider];
    const messages = PROVIDERS[provider].hosted ? fitHosted(o.messages) : o.messages;
    const body = { model, messages, stream: true, stream_options: { include_usage: true }, max_tokens: o.maxTokens || 4096 };
    if (o.temperature !== undefined) body.temperature = o.temperature;
    const optional = { ...effortParams(provider, effort) };
    if (o.json && PROVIDERS[provider].json) optional.response_format = { type: 'json_object' };
    if (PROVIDERS[provider].proxy) body.provider = model.startsWith('muse') ? 'muse' : 'deepseek';
    const headers = { 'Content-Type': 'application/json' };
    const key = PROVIDERS[provider].hosted ? proToken() : keyFor(conf);
    if (key) headers.Authorization = `Bearer ${key}`;
    if (provider === 'custom') Object.assign(headers, extraHeaders(conf.customBase));
    const url = endpoint(conf);
    const started = performance.now();
    let payload = { ...body, ...optional };
    let response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal: o.signal });
    // Gateways differ: some reject the reasoning / JSON-mode fields, newer OpenAI-style models want
    // max_completion_tokens instead of max_tokens, or accept only their default temperature. Retry as they ask.
    for (let tries = 0; response.status === 400 && tries < 3; tries++) {
      const message = await response.clone().json().then((d) => d?.error?.message || d?.message || '', () => '');
      const next = { ...payload };
      if (/max_completion_tokens/i.test(message) && 'max_tokens' in next) { next.max_completion_tokens = next.max_tokens; delete next.max_tokens; }
      else if (/temperature/i.test(message) && 'temperature' in next) delete next.temperature;
      else if (Object.keys(optional).some((k) => k in next)) for (const k of Object.keys(optional)) delete next[k];
      else if (/stream_options/i.test(message) && next.stream_options) delete next.stream_options;
      else break;
      payload = next;
      response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal: o.signal });
    }
    if (!response.ok) {
      const detail = await response.json().catch(() => null);
      const message = detail?.error?.message || detail?.message || '';
      // The account service writes its own plain-language errors (quota used up, signed out…).
      if (PROVIDERS[provider].hosted && message) throw Object.assign(new Error(T(message)), { status: response.status });
      if (images && response.status === 400 && provider === 'custom') throw Object.assign(new Error(`这个模型可能不能看图（400）。换一个能看图的模型，或去掉图片再试。${String(message).slice(0, 200)}`), { status: 400, code: 'no-vision' });
      throw Object.assign(new Error(friendly(response.status, message)), { status: response.status });
    }
    const used = response.headers.get('X-MolAstria-Usage');
    if (used) noteUsage(used);
    let text = '', reasoning = '', usage = null, served = model;
    const type = response.headers.get('content-type') || '';
    if (!type.includes('event-stream')) {
      const j = await response.json();
      text = j.choices?.[0]?.message?.content || '';
      reasoning = j.choices?.[0]?.message?.reasoning_content || j.choices?.[0]?.message?.reasoning || '';
      usage = j.usage || null; served = j.model || model;
      o.onDelta?.(text, text);
    } else {
      for await (const chunk of sse(response)) {
        if (chunk.error) throw new Error(chunk.error.message || '服务端返回错误');
        if (chunk.model) served = chunk.model;
        if (chunk.usage) usage = chunk.usage;
        const d = chunk.choices?.[0]?.delta;
        if (!d) continue;
        const r = d.reasoning_content ?? d.reasoning;
        if (r) { reasoning += r; o.onReasoning?.(r, reasoning); }
        if (d.content) { text += d.content; o.onDelta?.(d.content, text); }
      }
    }
    return { text, reasoning, usage, model: served, provider, cost: costOf(served, usage), ms: Math.round(performance.now() - started) };
  }

  /** Pull the first JSON object or array out of a model reply (code fences and prose tolerated). */
  function parseJSON(text) {
    const t = String(text || '').replace(/^﻿/, '');
    try { return JSON.parse(t); } catch {}
    const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) try { return JSON.parse(fenced[1]); } catch {}
    const start = t.search(/[[{]/);
    if (start < 0) throw new Error('回复中没有 JSON');
    const open = t[start], close = open === '{' ? '}' : ']';
    for (let end = t.lastIndexOf(close); end > start; end = t.lastIndexOf(close, end - 1)) {
      try { return JSON.parse(t.slice(start, end + 1)); } catch {}
    }
    throw new Error('无法解析模型返回的 JSON');
  }

  // ── retrieval over the site catalog and the site's own chapters ─────────
  let catalogPromise = null;
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src; el.onload = resolve; el.onerror = () => reject(new Error(`无法载入 ${src}`));
      document.head.append(el);
    });
  }
  function ensureCatalog() {
    if (window.CHEMRESEARCH_DATA?.items) return Promise.resolve(window.CHEMRESEARCH_DATA);
    if (!catalogPromise) catalogPromise = loadScript(link('merged-data.js')).then(() => window.CHEMRESEARCH_DATA).catch((e) => { catalogPromise = null; throw e; });
    return catalogPromise;
  }
  let index = null;
  function buildIndex(data) {
    const names = new Map(data.sources.map((s) => [s.id, s.name]));
    return data.items.map((i) => ({
      item: i,
      sources: i.sourceIds.map((id) => names.get(id) || id),
      title: String(i.title || '').toLowerCase(),
      tags: [...(i.tags || []), i.category || '', ...(i.atlasRecords || []).map((r) => r.category)].join(' ').toLowerCase(),
      body: [i.excerpt, ...(i.atlasRecords || []).flatMap((r) => [r.name, r.description, r.detail])].join(' ').toLowerCase()
    }));
  }
  /** Latin words plus CJK bigrams, so "怎么分析静电势" still meets "静电势". */
  function terms(query) {
    const q = String(query || '').toLowerCase();
    const out = new Set(q.match(/[a-z0-9][a-z0-9+#.\-]{1,}/g) || []);
    for (const run of q.match(/[㐀-鿿]+/g) || []) {
      if (run.length <= 2) out.add(run);
      for (let i = 0; i + 2 <= run.length; i++) out.add(run.slice(i, i + 2));
      if (run.length >= 3) for (let i = 0; i + 3 <= run.length; i++) out.add(run.slice(i, i + 3));
    }
    // Known terms also search in the other language; short Latin synonyms such as “md” are too noisy here.
    for (const g of window.MolAstriaTerms?.groupsIn(q) || []) for (const t of g) if (t.length > 3 || /[㐀-鿿]/.test(t)) out.add(t);
    const stop = new Set(['怎么', '如何', '什么', '哪些', '可以', '一个', '我们', '用什么', '推荐', '的是', '是什', '有哪', 'the', 'and', 'for', 'how', 'what', 'with']);
    return [...out].filter((t) => !stop.has(t));
  }
  let termsPromise = null;
  const ensureTerms = () => (window.MolAstriaTerms ? Promise.resolve() : (termsPromise ||= loadScript(link('search-terms.js')).catch(() => { termsPromise = null; }))); // optional: search still works without it
  // The site's own chapters, demos and tools: the index behind Ctrl + K (../search/), loaded with the first question to the
  // catalogue. Without it (offline, the single-file edition) the catalogue alone answers, as before.
  let sitePromise = null;
  function ensureSite() {
    if (window.__CHEM_LINK__) return Promise.resolve(null);
    sitePromise ||= Promise.all([
      window.MOLASTRIA_SITE_SEARCH || loadScript(link('search/site-search.js')),
      window.MOLASTRIA_SITE_INDEX || loadScript(link(`search/site-index-${isEn() ? 'en' : 'zh'}.js`)),
      ensureTerms()
    ]).then(() => window.MOLASTRIA_SITE_SEARCH.prepare(window.MOLASTRIA_SITE_INDEX)).catch(() => { sitePromise = null; return null; });
    return sitePromise;
  }
  const SITE_KINDS = ['section', 'tool', 'chapter', 'demo', 'method', 'table', 'handbook', 'theory'];
  /** Where this site itself explains what the question is about. `page` is the address from the site root, for the links in
   *  the panel; `url` is what the model reads, so the desktop app gives the public address and not its own tauri:// one. */
  async function siteRefs(question, k = 4) {
    const site = await ensureSite();
    if (!site) return [];
    return window.MOLASTRIA_SITE_SEARCH.ask(site, question, { lang: isEn() ? 'en' : 'zh', terms: window.MolAstriaTerms, kinds: SITE_KINDS, limit: k, perSection: 2 })
      .map((r) => ({
        id: `site:${r.href}`, title: r.title, page: r.href, url: window.__MOLASTRIA_DESKTOP__ ? `https://molastria.com/${r.href}` : link(r.href), type: r.kindName, date: '',
        sources: [isEn() ? `This site · ${r.sectionName}` : `本站 · ${r.sectionName}`], excerpt: r.sum
      }));
  }
  /** The k best catalogue entries for the query. With o.site (the question as the visitor put it), the chapters, demos and
   *  tools of this site that explain it come first, on top of the k. */
  async function retrieve(query, k = 12, { site = '' } = {}) {
    const [data, here] = await Promise.all([ensureCatalog(), site ? siteRefs(site) : [], ensureTerms()]);
    if (!index) index = buildIndex(data);
    const ts = terms(query);
    if (!ts.length) return here;
    const scored = [];
    for (const row of index) {
      let score = 0;
      for (const t of ts) {
        const w = t.length >= 3 ? 1.6 : 1;
        if (row.title.includes(t)) score += 5 * w;
        if (row.tags.includes(t)) score += 2.5 * w;
        if (row.body.includes(t)) score += 1 * w;
      }
      if (score > 0) {
        if (row.item.origins?.includes('atlas')) score *= 1.15;
        scored.push({ score, row });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return [...here, ...scored.slice(0, k).map(({ row }) => ({
      id: row.item.id, title: row.item.title, url: row.item.url, type: row.item.type, date: row.item.date || '',
      sources: row.sources, excerpt: String(row.item.excerpt || row.item.atlasRecords?.[0]?.description || '').slice(0, 260)
    }))];
  }

  // ── tiny, safe markdown ─────────────────────────────────────────────────
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeURL = (v) => { try { const u = new URL(v); return ['http:', 'https:'].includes(u.protocol) ? u.href : '#'; } catch { return '#'; } };
  // A page of this site is linked from the site root, so it also opens in the desktop app (tauri://), where a new window would not.
  const refURL = (r) => (r.page ? (/^[\w./-]+(\?[\w=&-]*)?(#[\w-]+)?$/.test(r.page) ? link(r.page) : '#') : safeURL(r.url));
  const refTarget = (r) => (r.page && window.__MOLASTRIA_DESKTOP__ ? '' : ' target="_blank" rel="noopener noreferrer"');
  function inline(text, refs) {
    let h = esc(text);
    h = h.replace(/`([^`]+)`/g, '<code>$1</code>');
    h = h.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => `<a href="${esc(safeURL(u.replace(/&amp;/g, '&')))}" target="_blank" rel="noopener noreferrer">${t}</a>`);
    if (refs) h = h.replace(/\[(\d{1,2}(?:\s*[,，]\s*\d{1,2})*)\]/g, (m, list) => list.split(/[,，]/).map((n) => {
      const r = refs[Number(n.trim()) - 1];
      return r ? `<a class="cai-cite" href="${esc(refURL(r))}"${refTarget(r)} title="${esc(r.title)}">${Number(n)}</a>` : esc(`[${n.trim()}]`);
    }).join(''));
    return h;
  }
  function markdown(src, refs) {
    const lines = String(src || '').replace(/\r/g, '').split('\n');
    let html = '', list = null, code = null;
    const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
    for (const line of lines) {
      if (code !== null) {
        if (/^```/.test(line)) { html += `<pre><code>${esc(code)}</code></pre>`; code = null; } else code += (code ? '\n' : '') + line;
        continue;
      }
      if (/^```/.test(line)) { closeList(); code = ''; continue; }
      const h = line.match(/^(#{1,4})\s+(.*)/);
      if (h) { closeList(); html += `<h4>${inline(h[2], refs)}</h4>`; continue; }
      const ul = line.match(/^\s*[-*•]\s+(.*)/), ol = line.match(/^\s*\d+[.)]\s+(.*)/);
      if (ul || ol) {
        const tag = ul ? 'ul' : 'ol';
        if (list !== tag) { closeList(); html += `<${tag}>`; list = tag; }
        html += `<li>${inline((ul || ol)[1], refs)}</li>`;
        continue;
      }
      closeList();
      if (line.trim()) html += `<p>${inline(line, refs)}</p>`;
    }
    if (code !== null) html += `<pre><code>${esc(code)}</code></pre>`;
    closeList();
    return html;
  }

  // ── styles ──────────────────────────────────────────────────────────────
  const CSS = `
.cai-drawer{--cai-raise:var(--surface);position:fixed;top:0;right:0;bottom:0;z-index:80;width:min(var(--cai-w,460px),var(--cr-layout-width,100vw));display:flex;flex-direction:column;background:var(--surface);color:var(--ink);border-left:1px solid var(--line);box-shadow:-24px 0 60px rgb(0 0 0/.14);font:14px/1.7 var(--font-sans);transform:translateX(102%);transition:transform .22s ease;visibility:hidden}
:root[data-theme=dark] .cai-drawer{--cai-raise:var(--surface-3)}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]) .cai-drawer{--cai-raise:var(--surface-3)}}
.cai-drawer [hidden]{display:none!important}
.cai-drawer[data-open=true]{transform:none;visibility:visible}
.cai-drawer[data-resizing]{transition:none;user-select:none}
.cai-drawer :is(button,a):focus-visible{outline:2px solid var(--accent-2);outline-offset:2px}
.cai-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}
.cai-grip{position:absolute;left:-6px;top:0;bottom:0;width:12px;cursor:ew-resize;touch-action:none;z-index:3}
.cai-grip::after{content:"";position:absolute;left:4px;top:50%;width:4px;height:48px;margin-top:-24px;border-radius:3px;background:var(--line-strong);opacity:0;transition:opacity .15s}
.cai-grip:hover::after,.cai-grip:focus-visible::after,.cai-drawer[data-resizing] .cai-grip::after{opacity:1}
.cai-grip:focus-visible{outline:2px solid var(--accent-2);outline-offset:-2px}
.cai-head{display:flex;align-items:center;gap:11px;padding:14px 10px 10px 16px}
.cai-orb{flex:none;width:34px;height:34px;border-radius:11px;display:grid;place-items:center;font-size:15px;line-height:1;color:var(--gold);background:radial-gradient(130% 130% at 22% 12%,var(--gold-soft),var(--accent-soft) 72%);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--gold) 20%,transparent)}
.cai-id{flex:1;min-width:0;display:grid;justify-items:start}
.cai-head h2{margin:0;max-width:100%;font-size:15px;line-height:1.35;font-weight:650;letter-spacing:-.1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cai-chip{max-width:100%;min-width:0;display:inline-flex;align-items:center;gap:3px;margin:0 0 0 -5px;padding:0 5px;border:0;border-radius:6px;background:transparent;color:var(--muted);font:12px/1.6 var(--font-sans);cursor:pointer;transition:background .15s,color .15s}
.cai-chip span{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cai-chip svg{flex:none;opacity:.75}
.cai-chip:hover{background:var(--surface-2);color:var(--ink)}
.cai-tools{flex:none;display:flex;gap:1px}
.cai-ib{width:34px;height:34px;display:grid;place-items:center;border:0;border-radius:10px;background:transparent;color:var(--muted);cursor:pointer;transition:background .15s,color .15s}
.cai-ib:hover{background:var(--surface-2);color:var(--ink)}
.cai-modes{display:flex;gap:2px;margin:4px 16px 0;padding:3px;border-radius:12px;background:var(--surface-2)}
.cai-modes button{flex:1;min-width:0;font:600 12.5px/1.35 var(--font-sans);padding:7px 10px;border:0;border-radius:9px;background:transparent;color:var(--muted);cursor:pointer;transition:background .18s,color .18s,box-shadow .18s}
.cai-modes button:hover{color:var(--ink)}
.cai-modes button[aria-selected=true]{background:var(--cai-raise);color:var(--ink);box-shadow:0 1px 2px rgb(0 0 0/.08),0 2px 8px rgb(0 0 0/.06)}
.cai-panel{flex:1;min-height:0;display:flex;flex-direction:column}
.cai-log{flex:1;overflow-y:auto;padding:18px 16px 12px;display:flex;flex-direction:column;gap:18px;overscroll-behavior:contain;scrollbar-width:thin}
.cai-msg{max-width:100%}
.cai-msg.user{align-self:flex-end;max-width:85%;background:var(--accent);color:var(--accent-ink);border-radius:18px 18px 6px 18px;padding:9px 14px;white-space:pre-wrap;overflow-wrap:anywhere;box-shadow:0 2px 10px color-mix(in srgb,var(--accent) 20%,transparent)}
.cai-msg.bot{align-self:stretch;overflow-wrap:anywhere}
.cai-bubble{background:var(--surface-2);border-radius:6px 18px 18px 18px;padding:11px 15px 12px}
.cai-bubble .cai-body>:last-child{margin-bottom:0}
.cai-msg.bot p{margin:0 0 8px}.cai-msg.bot ul,.cai-msg.bot ol{margin:0 0 8px;padding-left:20px}.cai-msg.bot li{margin:2px 0}
.cai-msg.bot h4{margin:10px 0 6px;font-size:14px}
.cai-msg.bot pre{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:10px 12px;overflow:auto;font:12px/1.6 var(--font-mono)}
.cai-msg.bot code{font-family:var(--font-mono);font-size:.92em;background:color-mix(in srgb,var(--ink) 7%,transparent);padding:0 5px;border-radius:5px}
.cai-msg.bot pre code{background:none;padding:0}
.cai-msg.bot a{color:var(--accent-text)}
.cai-who{font-size:11.5px;color:var(--faint);margin:0 0 6px 1px;display:flex;gap:7px;align-items:center}
.cai-who .cai-orb{width:22px;height:22px;border-radius:7px;font-size:10px}
.cai-orb svg{width:82%;height:82%;overflow:visible}
.cai-orb .mz-s{fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.cai-orb .mz-thin{stroke-width:1.4}
.cai-orb .mz-soft{fill:currentColor;opacity:.2}
.cai-orb .mz-solid{fill:currentColor}
.cai-orb .mz-ink{fill:var(--ink)}
.cai-orb .mz-shine{fill:var(--surface)}
.cai-orb .mz-eye{fill:var(--surface)}
.cai-orb .mz-mouth{fill:none;stroke:var(--surface);stroke-width:1.4;stroke-linecap:round}
.cai-orb .mz-blush{fill:var(--danger);opacity:.3}
.cai-orb-btn{padding:0;border:0;cursor:pointer;transition:transform .2s cubic-bezier(.2,.9,.25,1.2),box-shadow .2s}
.cai-orb-btn:hover{transform:scale(1.06) rotate(-3deg);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--gold) 45%,transparent)}
.cai-orb-btn:focus-visible{outline:3px solid var(--gold);outline-offset:2px}
.cai-head{position:relative}
.cai-mascots{position:absolute;left:14px;top:calc(100% - 4px);z-index:5;width:min(330px,calc(100% - 28px));padding:12px;border:1px solid var(--line-strong);border-radius:16px;background:var(--surface);box-shadow:var(--shadow),0 18px 40px -18px rgb(0 0 0/.35);animation:cai-pop .18s ease-out}
@keyframes cai-pop{from{opacity:0;transform:translateY(-4px) scale(.98)}}
.cai-mascots-h{margin:0 2px 10px;font-size:12.5px;color:var(--muted)}
.cai-mascots-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.cai-mascots-grid button{display:flex;flex-direction:column;align-items:center;gap:4px;padding:10px 4px 8px;border:1px solid var(--line);border-radius:12px;background:var(--paper);color:var(--ink);cursor:pointer;font:inherit}
.cai-mascots-grid button:hover{border-color:var(--accent-2)}
.cai-mascots-grid button[aria-checked=true]{border-color:var(--gold);background:var(--gold-soft)}
.cai-mascots-grid button:focus-visible{outline:2px solid var(--accent-text);outline-offset:2px}
.cai-mascots-grid .cai-orb{width:40px;height:40px;border-radius:13px}
.cai-mascots-grid b{font-size:12.5px;font-weight:600}
.cai-mascots-grid small{font-size:11px;color:var(--muted)}
.cai-intro-row{display:flex;align-items:center;gap:10px;margin-top:12px;padding-top:10px;border-top:1px solid var(--line)}
.cai-intro-row label{flex:1;display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--ink-2);cursor:pointer}
.cai-intro-row input{width:16px;height:16px;accent-color:var(--accent)}
.cai-intro-row button{min-height:30px;padding:0 12px;border:1px solid var(--line-strong);border-radius:999px;background:var(--paper);color:var(--ink);font:500 12px/1 var(--font-sans);cursor:pointer}
.cai-intro-row button:hover{border-color:var(--accent-2)}
.cai-name{font-family:"Snell Roundhand","Apple Chancery","Segoe Script","Brush Script MT","URW Chancery L",cursive;font-size:16px;line-height:1;color:var(--ink-2);letter-spacing:.01em}
@media (prefers-reduced-motion:reduce){.cai-orb-btn,.cai-mascots{transition:none;animation:none}}
.cai-film[hidden]{display:none}
.cai-cite{display:inline-grid;place-items:center;min-width:17px;height:17px;padding:0 4px;margin:0 1px;border-radius:9px;background:var(--accent-soft);color:var(--accent-text)!important;font-size:10.5px;font-weight:700;text-decoration:none;vertical-align:2px}
.cai-cite:hover{background:var(--accent);color:var(--accent-ink)!important}
.cai-think{font-size:12px;color:var(--muted);border-left:2px solid var(--line-strong);border-radius:1px;padding-left:10px;margin-bottom:10px}
.cai-think summary{cursor:pointer;color:var(--faint)}
.cai-think div{white-space:pre-wrap;max-height:180px;overflow:auto}
.cai-refs{margin-top:10px;border-top:1px solid color-mix(in srgb,var(--ink) 9%,transparent);padding-top:8px;display:grid;gap:1px;font-size:12px}
.cai-refs a{color:var(--ink-2);text-decoration:none;display:flex;align-items:baseline;gap:8px;padding:4px 7px;margin:0 -7px;border-radius:8px;transition:background .15s,color .15s}
.cai-refs a:hover{background:color-mix(in srgb,var(--ink) 5%,transparent);color:var(--accent-text)}
.cai-refs b{flex:none;display:inline-grid;place-items:center;min-width:18px;height:18px;border-radius:9px;background:var(--accent-soft);color:var(--accent-text);font-size:10.5px}
.cai-refs small{color:var(--faint);margin-left:auto;white-space:nowrap}
.cai-usage{font-size:11px;color:var(--faint);margin:6px 0 0 2px}
.cai-err{color:var(--danger);font-size:13px;border:1px solid color-mix(in srgb,var(--danger) 18%,transparent);background:color-mix(in srgb,var(--danger) 8%,var(--surface));padding:10px 14px;border-radius:14px}
.cai-welcome{display:grid;gap:16px;padding-top:4px;color:var(--muted);font-size:13px}
.cai-intro{display:flex;gap:12px;align-items:flex-start}
.cai-intro .cai-orb{width:40px;height:40px;border-radius:13px;font-size:17px}
.cai-intro strong{display:block;color:var(--ink);font-size:14.5px;line-height:1.5}
.cai-intro p{margin:2px 0 0;line-height:1.6}
.cai-intro .cai-btn{margin-top:12px}
.cai-sugs{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:8px}
.cai-sugs button{display:flex;align-items:center;gap:10px;min-width:0;padding:9px 12px 9px 9px;border:1px solid transparent;border-radius:14px;background:color-mix(in srgb,var(--surface-2) 72%,var(--surface));color:var(--ink-2);font:13px/1.5 var(--font-sans);text-align:left;cursor:pointer;transition:background .15s,border-color .15s,color .15s}
.cai-sugs button:hover{background:var(--surface-2);border-color:var(--line);color:var(--ink)}
.cai-sugs i{flex:none;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;background:var(--accent-soft);color:var(--accent-text)}
.cai-sugs span{flex:1;min-width:0}
.cai-sugs b{flex:none;display:grid;color:var(--faint);opacity:0;transition:opacity .15s,transform .15s}
.cai-sugs button:hover b,.cai-sugs button:focus-visible b{opacity:1;transform:translateX(2px)}
.cai-compose{padding:8px 14px max(14px,env(safe-area-inset-bottom))}
.cai-box{border:1px solid var(--line-strong);border-radius:18px;background:var(--cai-raise);box-shadow:0 1px 2px rgb(0 0 0/.04),0 6px 22px rgb(0 0 0/.06);transition:border-color .15s,box-shadow .15s}
.cai-box:focus-within{border-color:var(--accent-2);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent-2) 22%,transparent),0 6px 22px rgb(0 0 0/.06)}
.cai-box textarea{display:block;width:100%;box-sizing:border-box;resize:none;min-height:52px;max-height:200px;margin:0;border:0;outline:none;background:transparent;color:var(--ink);font:14px/1.6 var(--font-sans);padding:11px 15px 2px}
.cai-box textarea::placeholder{color:var(--faint)}
.cai-row{display:flex;align-items:flex-end;gap:8px;padding:2px 7px 7px 9px}
.cai-attach{flex:none;width:34px;height:34px;margin-bottom:1px;display:grid;place-items:center;border-radius:50%;color:var(--muted);cursor:pointer;transition:background .15s,color .15s}
.cai-attach:hover,.cai-attach:focus-within{background:color-mix(in srgb,var(--accent) 12%,transparent);color:var(--ink)}
.cai-attach:focus-within{outline:2px solid var(--accent-2);outline-offset:1px}
.cai-tray{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 12px 0}
.cai-tray[hidden]{display:none}
.cai-thumb{position:relative;width:58px;height:58px;border-radius:12px;overflow:hidden;border:1px solid var(--line-strong);background:var(--soft,rgb(127 127 127/.12))}
.cai-thumb img{display:block;width:100%;height:100%;object-fit:cover}
.cai-thumb button{position:absolute;top:3px;right:3px;width:22px;height:22px;display:grid;place-items:center;padding:0;border:0;border-radius:50%;background:rgb(0 0 0/.62);color:#fff;cursor:pointer}
.cai-busy::after{content:"";position:absolute;inset:0;margin:auto;width:20px;height:20px;border-radius:50%;border:2px solid var(--line-strong);border-top-color:var(--accent);animation:cai-spin .8s linear infinite}
@keyframes cai-spin{to{transform:rotate(360deg)}}
.cai-tray-note{flex-basis:100%;color:var(--muted);font-size:12px;line-height:1.45}
.cai-tray-status{color:var(--muted);font-size:12px;line-height:1.45;padding:0 4px 6px}
.cai-tray-status:empty{padding:0;min-height:0}
.cai-drawer[data-drop] .cai-box{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 30%,transparent)}
.cai-doc{position:relative;display:flex;align-items:center;gap:8px;max-width:100%;min-width:0;height:58px;box-sizing:border-box;padding:0 34px 0 11px;border-radius:12px;border:1px solid var(--line-strong);background:var(--soft,rgb(127 127 127/.12));color:var(--muted)}
.cai-doc>span{display:grid;min-width:0}
.cai-doc b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ink);font:600 12.5px/1.35 var(--font-sans);max-width:220px}
.cai-doc small{color:var(--muted);font-size:11px;line-height:1.4;white-space:nowrap}
.cai-doc button{position:absolute;top:50%;right:6px;width:22px;height:22px;margin-top:-11px;display:grid;place-items:center;padding:0;border:0;border-radius:50%;background:color-mix(in srgb,var(--ink) 14%,transparent);color:var(--ink);cursor:pointer}
.cai-doc button:hover{background:color-mix(in srgb,var(--ink) 24%,transparent)}
.cai-mic{border:0;padding:0;background:transparent;font:inherit}
.cai-mic[data-listening=true]{background:color-mix(in srgb,var(--danger) 14%,transparent);color:var(--danger);animation:cai-listen 1.4s ease-in-out infinite}
@keyframes cai-listen{50%{box-shadow:0 0 0 6px color-mix(in srgb,var(--danger) 16%,transparent)}}
@media (prefers-reduced-motion:reduce){.cai-mic[data-listening=true]{animation:none}}
.cai-attach + .cai-attach{margin-left:-6px}
.cai-files{display:flex;flex-wrap:wrap;gap:6px;margin:2px 0 7px}
.cai-files>span{display:inline-flex;align-items:center;gap:5px;max-width:100%;padding:4px 9px;border-radius:9px;background:color-mix(in srgb,var(--accent-ink) 12%,transparent);font-size:12px}
.cai-files b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cai-files small{opacity:.8}
.cai-pics{display:flex;flex-wrap:wrap;gap:6px;margin:2px 0 7px}
.cai-pics img{width:84px;height:84px;object-fit:cover;border-radius:10px;border:1px solid color-mix(in srgb,var(--accent-ink) 35%,transparent)}
@media (prefers-reduced-motion:reduce){.cai-busy::after{animation:none}}
.cai-row small{color:var(--faint);font-size:11px;line-height:1.45;margin-right:auto;padding-bottom:7px}
.cai-send{flex:none;width:36px;height:36px;display:grid;place-items:center;padding:0;border:0;border-radius:50%;background:var(--accent);color:var(--accent-ink);cursor:pointer;transition:background .15s}
.cai-send:hover{background:var(--accent-hover)}
.cai-stop{flex:none;height:32px;margin-bottom:2px;padding:0 13px;border:1px solid color-mix(in srgb,var(--danger) 40%,transparent);border-radius:999px;background:transparent;color:var(--danger);font:600 12px/1 var(--font-sans);cursor:pointer}
.cai-stop:hover{background:color-mix(in srgb,var(--danger) 8%,transparent)}
.cai-drawer .cai-btn{border-radius:10px}
.cai-film{position:absolute;inset:0;z-index:2;display:grid;place-items:center;overflow:hidden;cursor:pointer;background:radial-gradient(120% 80% at 50% 42%,var(--gold-soft),var(--paper) 74%);transition:opacity .45s ease}
.cai-stage{position:relative;width:280px;height:320px;display:grid;place-items:center}
.cai-film .cai-hero{width:132px;height:132px;border-radius:40px;font-size:40px;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--gold) 30%,transparent),0 18px 40px -16px color-mix(in srgb,var(--gold) 55%,transparent);animation:cai-hop 5s cubic-bezier(.3,.7,.3,1) both}
.cai-floor{position:absolute;left:50%;top:calc(50% + 80px);width:112px;height:16px;margin-left:-56px;border-radius:50%;background:radial-gradient(closest-side,rgb(0 0 0/.22),transparent);animation:cai-floor 5s cubic-bezier(.3,.7,.3,1) both}
.cai-star{position:absolute;left:50%;top:44%;width:14px;height:14px;margin:-7px;background:var(--gold);clip-path:polygon(50% 0,61% 39%,100% 50%,61% 61%,50% 100%,39% 61%,0 50%,39% 39%);opacity:0;animation:cai-star 5s ease-out both}
.cai-star.s1{--x:-100px;--y:-74px}.cai-star.s2{--x:96px;--y:-86px;width:18px;height:18px;margin:-9px}.cai-star.s3{--x:-118px;--y:18px;width:10px;height:10px;margin:-5px}.cai-star.s4{--x:112px;--y:10px}.cai-star.s5{--x:-56px;--y:-124px;width:10px;height:10px;margin:-5px}.cai-star.s6{--x:60px;--y:-128px;width:12px;height:12px;margin:-6px}
.cai-hello{position:absolute;left:0;right:0;bottom:0;margin:0;text-align:center;opacity:0;animation:cai-hello 5s ease-out both}
.cai-hello .cai-name{font-size:32px;color:var(--ink)}
.cai-hello small{display:block;margin-top:8px;font-size:13px;color:var(--ink-2)}
.cai-skip{position:absolute;right:16px;bottom:max(14px,env(safe-area-inset-bottom));padding:6px 12px;border:1px solid var(--line-strong);border-radius:999px;background:var(--surface);color:var(--muted);font:500 12px/1.2 var(--font-sans);cursor:pointer}
.cai-skip:hover{color:var(--ink);border-color:var(--accent-2);background:var(--surface-2)}
.cai-skip:focus-visible{outline:2px solid var(--accent-2);outline-offset:2px}
/* hop in three times (squash on landing), spin once, then tilt into a pose */
@keyframes cai-hop{0%{transform:translate(-170px,40px) scale(.5) rotate(-24deg);opacity:0}8%{transform:translate(-96px,-74px) scale(.78) rotate(-10deg);opacity:1}14%{transform:translate(-44px,0) scale(1.07,.86)}20%{transform:translate(-14px,-62px) scale(.95,1.06)}26%{transform:translate(8px,0) scale(1.07,.88)}31%{transform:translate(14px,-34px) scale(.97,1.04)}36%{transform:translate(0,0) scale(1.05,.93)}41%{transform:translate(0,0) scale(1)}45%{transform:translate(0,-28px) rotate(0)}61%{transform:translate(0,-28px) rotate(360deg)}67%{transform:translate(0,0) scale(1.07,.9) rotate(360deg)}73%,100%{transform:translate(0,0) scale(1.08) rotate(352deg)}}
@keyframes cai-floor{0%{opacity:0;transform:translateX(-170px) scale(.4)}8%{opacity:.5;transform:translateX(-96px) scale(.5)}14%{opacity:1;transform:translateX(-44px) scale(1.1)}20%{transform:translateX(-14px) scale(.6)}26%{transform:translateX(8px) scale(1.1)}31%{transform:translateX(14px) scale(.78)}36%,41%{transform:translateX(0) scale(1.06)}45%,61%{transform:scale(.74)}67%{transform:scale(1.12)}73%,100%{opacity:1;transform:scale(1)}}
@keyframes cai-star{0%,66%{opacity:0;transform:translate(0,0) scale(.2)}74%{opacity:1;transform:translate(var(--x),var(--y)) scale(1) rotate(30deg)}90%{opacity:1;transform:translate(var(--x),var(--y)) scale(.9) rotate(70deg)}100%{opacity:0;transform:translate(var(--x),var(--y)) scale(.6) rotate(90deg)}}
@keyframes cai-hello{0%,70%{opacity:0;transform:translateY(10px)}80%,100%{opacity:1;transform:none}}
.cai-film[data-state=out]{opacity:0;pointer-events:none}
.cai-btn{font:600 12.5px/1 var(--font-sans);height:34px;padding:0 14px;border-radius:4px;border:1px solid var(--line-strong);background:var(--surface);color:var(--ink);cursor:pointer;display:inline-flex;align-items:center;gap:6px;text-decoration:none}
.cai-btn:hover{background:var(--surface-2)}
.cai-btn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.cai-btn.primary:hover{background:var(--accent-hover)}
.cai-btn.danger{color:var(--danger)}
.cai-btn:disabled{opacity:.5;cursor:default}
.cai-settings{border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--ink);padding:0;width:min(560px,calc(var(--cr-layout-width,100vw) - 24px));max-height:calc(var(--cr-layout-height,100vh) - 32px);font:14px/1.7 var(--font-sans)}
.cai-settings::backdrop{background:rgb(10 20 15/.45);backdrop-filter:blur(2px)}
.cai-settings form{padding:22px 24px 20px;display:grid;gap:16px}
.cai-settings h2{margin:0;font-size:18px}
.cai-settings p.cai-note{margin:-8px 0 0;font-size:12.5px;color:var(--muted)}
.cai-prov{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px}
.cai-prov label{border:1px solid var(--line);border-radius:6px;padding:10px 12px;cursor:pointer;background:var(--paper);display:grid;gap:2px}
.cai-prov label:has(input:checked){border-color:var(--accent-2);background:var(--accent-soft);box-shadow:inset 0 0 0 1px var(--accent-2)}
.cai-prov input{position:absolute;opacity:0;pointer-events:none}
.cai-prov b{font-size:13.5px}.cai-prov small{font-size:11px;color:var(--muted)}
.cai-prov label:focus-within{outline:2px solid var(--gold);outline-offset:2px}
.cai-field{display:grid;gap:5px;font-size:12.5px;color:var(--muted)}
.cai-field input[type=text],.cai-field input[type=password],.cai-field input[type=url],.cai-field select{font:14px var(--font-sans);color:var(--ink);background:var(--paper);border:1px solid var(--line-strong);border-radius:4px;padding:9px 11px;min-height:40px;width:100%;box-sizing:border-box}
.cai-two{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.cai-key{display:flex;gap:6px}.cai-key input{flex:1}
.cai-check{display:flex;gap:8px;align-items:flex-start;font-size:12.5px;color:var(--muted)}
.cai-check input{margin-top:4px}
.cai-status{font-size:12.5px;min-height:20px}
.cai-status[data-tone=ok]{color:var(--ok)}.cai-status[data-tone=err]{color:var(--danger)}
.cai-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.cai-actions .cai-sp{flex:1}
.cai-fineprint{font-size:11.5px;color:var(--faint);line-height:1.7;border-top:1px solid var(--line);padding-top:12px}
@media(max-width:560px){.cai-two{grid-template-columns:1fr}.cai-drawer{width:var(--cr-layout-width,100vw)}.cai-grip,.cai-width-btn{display:none}}
@media(prefers-reduced-motion:reduce){.cai-drawer,.cai-drawer *{transition:none!important}.cai-sugs button:hover b{transform:none}}
`;
  function installStyles() {
    if (document.getElementById('cai-style')) return;
    const style = document.createElement('style');
    style.id = 'cai-style';
    style.textContent = CSS;
    document.head.append(style);
  }

  // ── settings dialog ─────────────────────────────────────────────────────
  let dialog = null;
  function openSettings() {
    installStyles();
    endFilm({ focusInput: false });
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'cai-settings';
      dialog.setAttribute('aria-labelledby', 'cai-settings-title');
      document.body.append(dialog);
      dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
    }
    const s = settings();
    const providerCards = Object.entries(PROVIDERS).map(([id, p]) => `<label><input type="radio" name="provider" value="${id}" ${id === s.provider ? 'checked' : ''}><b>${esc(p.label)}</b><small>${id === 'deepseek' ? 'V4.1 Flash / V4 Pro' : id === 'muse' ? 'Spark / Wonder' : id === 'hosted' ? hostedLine() : id === 'proxy' ? '无需自备 key' : '填写接口地址'}</small></label>`).join('');
    dialog.innerHTML = `<form method="dialog" novalidate>
      <div><h2 id="cai-settings-title">AI 设置</h2></div>
      <p class="cai-note" data-note="own">选择服务商并填入你自己的 API key。key 只存在当前浏览器，请求从浏览器直接发往服务商，本站没有服务器经手。</p>
      <p class="cai-note" data-note="hosted" hidden>MolAstria 托管额度：不需要 key，请求经 MolAstria 账号服务转发给 DeepSeek，账号服务只计次数、不保存对话。托管额度使用 DeepSeek V4.1 Flash-1017。每次问答计 1 次；Pro 支持者每月 1 日重置，免费账号每天少量；AI 实验室一轮计 3 次，特别长的内容按长度多计。</p>
      <fieldset class="cai-prov" style="border:0;padding:0;margin:0"><legend class="cai-field" style="margin-bottom:6px">服务商</legend>${providerCards}</fieldset>
      <div class="cai-two">
        <label class="cai-field">模型<select name="model"></select></label>
        <label class="cai-field">思考强度<select name="effort"></select></label>
      </div>
      <label class="cai-field" data-for="custom">常用服务商<select name="vendor"><option value="">手动填写接口地址</option>${VENDORS.map(([id, label]) => `<option value="${id}" ${vendorOf(s.customBase)?.[0] === id ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
      <label class="cai-field" data-for="custom">接口地址（OpenAI 兼容，到 /v1 为止）<input type="url" name="customBase" placeholder="https://example.com/v1" value="${esc(s.customBase)}"></label>
      <div class="cai-field" data-for="custom"><label for="cai-custom-model">模型 ID</label><div class="cai-key"><input id="cai-custom-model" type="text" name="customModel" list="cai-models" placeholder="填好 key 后点「获取模型列表」" value="${esc(s.models.custom)}" autocomplete="off" spellcheck="false"><button type="button" class="cai-btn" data-act="models">获取模型列表</button></div><datalist id="cai-models"></datalist></div>
      <div class="cai-field" data-for="key"><label for="cai-api-key">API key</label><div class="cai-key"><input id="cai-api-key" type="password" name="key" autocomplete="off" spellcheck="false"><button type="button" class="cai-btn" data-act="reveal" aria-pressed="false">显示</button></div><a data-keyurl target="_blank" rel="noopener noreferrer" style="font-size:12px;color:var(--accent-text)"></a></div>
      <label class="cai-check" data-for="key"><input type="checkbox" name="remember" ${s.remember ? 'checked' : ''}><span>在这台设备上记住 key（存入本浏览器的 localStorage）。不勾选时，关掉标签页后 key 即清除。公用电脑请不要勾选。</span></label>
      <div class="cai-status" id="cai-settings-status" role="status" aria-live="polite"></div>
      <div class="cai-actions"><button type="button" class="cai-btn" data-act="test">测试连接</button><button type="button" class="cai-btn danger" data-act="clear">清除 key</button><span class="cai-sp"></span><button type="button" class="cai-btn" data-act="cancel">取消</button><button type="submit" class="cai-btn primary" data-act="save">保存</button></div>
      <div class="cai-fineprint">费用由你的服务商账户结算。参考价（美元 / 百万 token，输入 / 输出）：Muse Wonder 1.0 为 4 / 20，Muse Spark 1.3 为 1.25 / 4.25；DeepSeek 以官方价目为准。实验室里的「提出候选」每轮约 1 万 token。</div>
    </form>`;
    const f = dialog.querySelector('form');
    const status = dialog.querySelector('.cai-status');
    const setStatus = (text, tone = '') => { status.textContent = text; status.dataset.tone = tone; };
    const bindFieldError = (inputEl, msgEl, text, opts = {}) => {
      if (window.MolAstriaWidgets?.bindFieldError) {
        window.MolAstriaWidgets.bindFieldError(inputEl, msgEl, text, opts);
        return;
      }
      if (msgEl && text != null) msgEl.textContent = String(text);
      if (inputEl) {
        inputEl.setAttribute('aria-invalid', 'true');
        if (msgEl?.id) {
          const cur = (inputEl.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
          if (!cur.includes(msgEl.id)) cur.push(msgEl.id);
          inputEl.setAttribute('aria-describedby', cur.join(' '));
        }
        const onEdit = () => {
          inputEl.removeAttribute('aria-invalid');
          if (msgEl?.id) {
            const kept = (inputEl.getAttribute('aria-describedby') || '').split(/\s+/).filter((id) => id && id !== msgEl.id);
            if (kept.length) inputEl.setAttribute('aria-describedby', kept.join(' '));
            else inputEl.removeAttribute('aria-describedby');
          }
          inputEl.removeEventListener('input', onEdit);
          inputEl.removeEventListener('change', onEdit);
        };
        inputEl.addEventListener('input', onEdit);
        inputEl.addEventListener('change', onEdit);
        if (opts.focus) inputEl.focus();
      }
    };
    const clearFieldErrors = (formEl) => {
      if (window.MolAstriaWidgets?.clearFieldErrors) {
        window.MolAstriaWidgets.clearFieldErrors(formEl);
        return;
      }
      for (const el of formEl.querySelectorAll('[aria-invalid="true"]')) {
        el.removeAttribute('aria-invalid');
        if (status.id) {
          const kept = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter((id) => id && id !== status.id);
          if (kept.length) el.setAttribute('aria-describedby', kept.join(' '));
          else el.removeAttribute('aria-describedby');
        }
      }
    };
    const current = () => f.provider.value;
    const sync = () => {
      clearFieldErrors(f);
      const id = current(), p = PROVIDERS[id];
      f.model.innerHTML = p.models.map(([v, l]) => `<option value="${esc(v)}" ${v === s.models[id] ? 'selected' : ''}>${esc(l)}</option>`).join('') || '<option value="">（在下方填写模型 ID）</option>';
      f.model.disabled = !p.models.length;
      f.effort.innerHTML = p.efforts.map((e) => `<option value="${e}" ${e === s.effort[id] ? 'selected' : ''}>${EFFORT_LABEL[e]}</option>`).join('');
      dialog.querySelectorAll('[data-for=custom]').forEach((el) => { el.hidden = id !== 'custom'; });
      dialog.querySelectorAll('[data-for=key]').forEach((el) => { el.hidden = !!p.proxy; });
      dialog.querySelector('[data-act=clear]').hidden = !!p.proxy;
      dialog.querySelector('[data-note=own]').hidden = !!p.hosted;
      dialog.querySelector('[data-note=hosted]').hidden = !p.hosted;
      f.key.value = keyFor(s, id);
      f.key.placeholder = p.keyHint || '';
      keyLink();
      setStatus('');
    };
    // For the compatible-API provider the console link follows the chosen vendor preset.
    const keyLink = () => {
      const id = current(), p = PROVIDERS[id];
      const v = id === 'custom' ? VENDORS.find(([vid]) => vid === f.vendor.value) : null;
      const url = v ? v[3] : p.keyUrl, label = v ? v[1] : p.label;
      const a = dialog.querySelector('[data-keyurl]');
      a.hidden = !url; a.href = url || '#'; a.textContent = url ? `在 ${label} 控制台创建 key ` : ''; if (url) a.insertAdjacentHTML('beforeend', '<i class="ico-ext" aria-hidden="true"></i>');
    };
    const collect = () => {
      const id = current();
      s.provider = id;
      if (PROVIDERS[id].models.length) s.models[id] = f.model.value;
      if (id === 'custom') { s.customBase = f.customBase.value.trim(); s.models.custom = f.customModel.value.trim(); }
      s.effort[id] = f.effort.value;
      s.remember = f.remember.checked;
      return { [id]: PROVIDERS[id].proxy ? '' : f.key.value.trim() };
    };
    f.addEventListener('change', (e) => {
      if (e.target.name === 'provider') { collect(); sync(); }
      if (e.target.name === 'vendor') {
        const v = VENDORS.find(([vid]) => vid === f.vendor.value);
        if (v) f.customBase.value = v[2];
        dialog.querySelector('#cai-models').innerHTML = '';
        keyLink();
      }
    });
    f.customBase.addEventListener('input', () => { f.vendor.value = vendorOf(f.customBase.value)?.[0] || ''; keyLink(); });
    sync();
    f.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act || act === 'save') return;
      if (act === 'cancel') { dialog.close(); return; }
      if (act === 'reveal') { f.key.type = f.key.type === 'password' ? 'text' : 'password'; e.target.textContent = f.key.type === 'password' ? '显示' : '隐藏'; e.target.setAttribute('aria-pressed', String(f.key.type === 'text')); return; }
      if (act === 'clear') { f.key.value = ''; const id = current(); save(s, { [id]: '' }); setStatus('已清除这个服务商的 key。', 'ok'); return; }
      if (act === 'models') {
        clearFieldErrors(f);
        if (!f.customBase.value.trim()) {
          const errMsg = '先选服务商或填写接口地址。';
          setStatus(errMsg, 'err');
          bindFieldError(f.customBase, status, errMsg, { focus: true });
          return;
        }
        setStatus('正在获取模型列表…');
        try {
          const ids = await listModels(f.customBase.value, f.key.value.trim() || keyFor(s, 'custom'));
          dialog.querySelector('#cai-models').innerHTML = ids.map((m) => `<option value="${esc(m)}"></option>`).join('');
          setStatus(ids.length ? `找到 ${ids.length} 个模型，点「模型 ID」输入框即可选择。` : '没有拿到模型列表，请直接填写模型 ID。', ids.length ? 'ok' : '');
          if (ids.length) f.customModel.focus();
        } catch (err) { setStatus(`获取模型列表失败：${err.message}`, 'err'); }
        return;
      }
      if (act === 'test') {
        clearFieldErrors(f);
        save(s, collect());
        setStatus('正在测试…');
        try {
          const r = await chat({ messages: [{ role: 'user', content: 'Reply with the single word: ok' }], maxTokens: 40, effort: 'off' });
          setStatus(`连接成功：${r.model}，${r.ms} ms${r.usage ? `，用量 ${r.usage.total_tokens ?? '?'} token` : ''}。`, 'ok');
        } catch (err) { setStatus(err.message, 'err'); }
      }
    });
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      clearFieldErrors(f);
      const keys = collect();
      if (s.provider === 'custom' && (!s.customBase || !s.models.custom)) {
        const errMsg = '自定义接口需要填写接口地址和模型 ID。';
        setStatus(errMsg, 'err');
        let first = null;
        if (!s.customBase) { bindFieldError(f.customBase, status, errMsg); first = f.customBase; }
        if (!s.models.custom) { bindFieldError(f.customModel, status, errMsg, { announce: !first }); first = first || f.customModel; }
        first?.focus();
        return;
      }
      // With a Pro account a provider without a key would quietly fall back to the hosted quota on the next read
      // (see settings()), which looks like the switch did nothing: say so instead of saving.
      if (PROVIDERS.hosted && !PROVIDERS[s.provider].proxy && s.provider !== 'custom' && !keys[s.provider] && !keyFor(s)) {
        const errMsg = `${PROVIDERS[s.provider].label} 要用你自己的 API key。不想填 key，就选「MolAstria 托管」，托管额度使用 V4.1 Flash-1017。`;
        setStatus(errMsg, 'err');
        bindFieldError(f.key, status, errMsg, { focus: true });
        return;
      }
      save(s, keys);
      dialog.close();
      refreshDrawer();
    });
    dialog.showModal();
    (PROVIDERS[current()].proxy ? f.model : f.key).focus();
  }

  // ── drawer ──────────────────────────────────────────────────────────────
  let drawer = null, mode = 'catalog', busy = null, lastFocus = null;
  const HISTORY = 'chemhub-ai-history';
  let history = safe(() => JSON.parse(sessionStorage.getItem(HISTORY) || 'null'), null) || { catalog: [], free: [] };
  // Attached documents' text stays in memory for follow-up questions; the saved copy keeps only their names.
  const slim = (list) => list.slice(-20).map((m) => (m.files ? { ...m, files: m.files.map(({ text, ...rest }) => rest) } : m));
  const persist = () => safe(() => sessionStorage.setItem(HISTORY, JSON.stringify({ catalog: slim(history.catalog), free: slim(history.free) })));
  // Answers follow the page language; the catalogue itself is mostly Chinese, so English answers translate titles.
  const LANG_NOTE = () => isEn() ? '\n\nThe reader is using the English version of the site: answer in English (translate Chinese resource titles into English, keeping the [n] citations).' : '';
  const SUGGEST = {
    catalog: ['分析分子静电势用什么软件，有哪些教程？', '想查晶体结构，应该从哪些数据库开始？', '机器学习势函数有哪些开源训练数据集？', '过渡态理论是什么？站里哪一章讲它？'],
    free: ['电解液溶剂的氧化稳定性和 HOMO 有什么关系？', '解释 ωB97M-V 与 r²SCAN-3c 的差别和适用场景', '为什么 SCE 电位要换算到 Li/Li⁺？怎么换算？', '帮我写一段 RDKit 代码：按 InChIKey 去重 SMILES 列表']
  };
  const SYSTEM = {
    catalog: '你是 MolAstria（Integrated Chemical Research & Computing Foundry）的研究助手。用户提问后，系统会附上从本站目录检索到的条目，编号为 [1]、[2]…。\n规则：\n1. 推荐资源、教程、数据库、软件时，只能引用附上的条目，并在句末用 [编号] 标注出处；不要编造链接或条目。\n2. 附上的条目不足以回答时直接说明“本站目录里没有直接对应的条目”，可以补充一般性知识，但要标明“（目录外的一般知识）”。\n3. 用简体中文，先给结论，再分点说明；保持简洁，不超过 300 字，除非用户要求详细。',
    free: '你是一位严谨的计算化学与电化学研究助手，服务于 MolAstria 的访客。用简体中文回答；公式、方法名保留英文。给出可核查的依据，对不确定的数值明确说明不确定，不要编造文献、DOI 或数据。'
  };

  // Added to the catalogue prompt when the site itself explains the topic, so the answer sends the reader there.
  const SITE_RULE = '\n4. 来源写着“本站”（This site）的条目是本站自己的章节、演示和工具。问的是概念、原理或者怎么做时，先用它们回答，并告诉读者该看哪一章、用哪个工具，同样在句末标 [编号]；和问题无关的不要提。';

  const svgIcon = (d, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
  const ICON = {
    width: '<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4"/>',
    reset: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3.5 4.5v4.6h4.6"/>',
    tune: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    caret: '<path d="M7 10l5 5 5-5"/>',
    send: '<path d="M12 19V5.5M5.5 12 12 5.5 18.5 12"/>',
    catalog: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.6-4.6"/>',
    free: '<path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7.5L7 19.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/>',
    go: '<path d="M5 12h13M13 6.5l5.5 5.5-5.5 5.5"/>',
    image: '<rect x="3.5" y="5" width="17" height="14" rx="2.2"/><circle cx="9" cy="10" r="1.7"/><path d="M4 17.5l5-4.6 3.6 3.2 2.9-2.6L20 17.5"/>',
    clip: '<path d="M20 11.5l-7.6 7.6a5 5 0 0 1-7.1-7.1l8.1-8.1a3.4 3.4 0 0 1 4.8 4.8l-8 8a1.7 1.7 0 0 1-2.4-2.4l7.3-7.3"/>',
    mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"/>',
    doc: '<path d="M7 3.5h6.5L18 8v12.5H7z"/><path d="M13.5 3.5V8H18M9.5 12.5h6M9.5 16h6"/>'
  };

  // ── entrance ────────────────────────────────────────────────────────────
  // Each time the panel opens, the chosen mascot hops in, spins once and strikes a pose (5 s, CSS animation only, so it
  // also plays in the desktop app and the single-file build), then fades to reveal the panel. A click on it, Esc or any
  // key typed in the panel skips it. It is off under reduced motion, with the logo-animation switch off (backdrop.js sets
  // html[data-logo-motion=off]; pages without backdrop.js read the stored value), or with 进场动画 off in the mascot picker.
  const INTRO_KEY = 'molastria-ai-intro', FILM_MS = 5000;
  let film = null;
  const introOn = () => safe(() => localStorage.getItem(INTRO_KEY), null) !== 'off';
  const filmAllowed = () => introOn() && !matchMedia('(prefers-reduced-motion: reduce)').matches
    && document.documentElement.dataset.logoMotion !== 'off'
    && safe(() => localStorage.getItem('chemhub-logo-motion'), null) !== 'off';
  function setFilmInert(active) {
    if (!drawer) return;
    for (const child of drawer.children) {
      if (child.classList.contains('cai-film')) child.inert = !active;
      else child.inert = active;
    }
  }
  function playFilm(force = false) {
    if (film || (!force && !filmAllowed())) return false;
    let el = drawer.querySelector('.cai-film');
    if (!el) {
      el = document.createElement('div');
      el.className = 'cai-film';
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); endFilm(); });
      drawer.append(el);
    }
    const m = mascotOf(), en = document.documentElement.lang === 'en';
    // a fresh copy each time restarts every animation
    el.innerHTML = `<div class="cai-stage" translate="no"><i class="cai-floor" aria-hidden="true"></i>${[1, 2, 3, 4, 5, 6].map((n) => `<i class="cai-star s${n}" aria-hidden="true"></i>`).join('')}<span class="cai-orb cai-hero" data-mascot="${m.id}" aria-hidden="true">${mascotSvg()}</span><p class="cai-hello"><span class="cai-name">MolAstria</span><small>${en ? `${m.en} is here to help` : `${m.zh}来陪你做研究了`}</small></p></div><button type="button" class="cai-skip" translate="no">${en ? 'Click or press Esc to skip' : '点击或按 Esc 跳过'}</button>`;
    el.querySelector('.cai-skip').addEventListener('click', (e) => { e.stopPropagation(); endFilm(); });
    el.removeAttribute('aria-hidden');
    el.dataset.state = 'play';
    el.hidden = false;
    setFilmInert(true);
    const run = film = { el, timer: setTimeout(() => { if (film === run) endFilm(); }, FILM_MS - 450) };
    el.querySelector('.cai-skip')?.focus({ preventScroll: true });
    return true;
  }
  function endFilm({ focusInput = true } = {}) {
    const f = film;
    if (!f) return;
    film = null;
    clearTimeout(f.timer);
    f.el.dataset.state = 'out';
    f.el.setAttribute('aria-hidden', 'true');
    setFilmInert(false);
    if (focusInput && drawer?.dataset.open === 'true' && !document.querySelector('dialog[open]')) {
      drawer.querySelector('#cai-input')?.focus({ preventScroll: true });
    }
    setTimeout(() => { if (!film) { f.el.hidden = true; f.el.innerHTML = ''; } }, 480);
  }

  let drawerDlg = null, mascotsDlg = null;
  function ensureDrawerDialog() {
    const DC = window.MolAstriaDialogController || window.MolAstriaDialog;
    if (drawerDlg || !DC?.create) return drawerDlg;
    drawerDlg = DC.create({
      getPanel: () => drawer,
      isOpen: () => !!drawer && drawer.dataset.open === 'true',
      onClose: (focusBack) => closeDrawer(focusBack),
      modal: true,
      trigger: () => document.getElementById('cr-ai'),
      controlsId: 'cai-drawer',
      dismissOnOutsideClick: false,
      dismissOnFocusOut: false,
      onEscape: (e) => {
        if (document.querySelector('dialog[open]')) return false;
        if (film) { e.preventDefault(); endFilm(); return false; }
        if (voice.active()) { e.preventDefault(); voice.stop(); return false; }
        return true;
      },
    });
    return drawerDlg;
  }
  function ensureMascotsDialog() {
    const DC = window.MolAstriaDialogController || window.MolAstriaDialog;
    if (mascotsDlg || !DC?.create || !drawer) return mascotsDlg;
    mascotsDlg = DC.create({
      getPanel: () => drawer?.querySelector('.cai-mascots'),
      isOpen: () => {
        const m = drawer?.querySelector('.cai-mascots');
        return !!m && !m.hidden;
      },
      onClose: (focusBack) => toggleMascots(false, focusBack),
      modal: true,
      trigger: () => drawer?.querySelector('.cai-orb-btn'),
      controlsId: 'cai-mascots',
      dismissOnOutsideClick: false,
      dismissOnFocusOut: false,
    });
    return mascotsDlg;
  }

  function buildDrawer() {
    installStyles();
    drawer = document.createElement('div');
    drawer.id = 'cai-drawer';
    drawer.className = 'cai-drawer';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-modal', 'true');
    drawer.setAttribute('aria-labelledby', 'cai-title');
    drawer.innerHTML = `<div class="cai-grip" role="separator" aria-orientation="vertical" aria-label="拖动调整宽度" title="拖动调整宽度，双击恢复默认" tabindex="0"></div><div class="cai-head"><button type="button" class="cai-orb cai-orb-btn" data-act="mascot" data-mascot="${mascotOf().id}" aria-haspopup="dialog" aria-expanded="false" aria-controls="cai-mascots" title="更换助手的形象" aria-label="更换助手的形象">${mascotSvg()}</button><div class="cai-mascots" id="cai-mascots" role="dialog" aria-modal="true" aria-labelledby="cai-mascots-title" hidden translate="no"></div><div class="cai-id"><h2 id="cai-title">AI 研究助手</h2><button type="button" class="cai-chip" data-act="settings" title="切换服务商或模型"><span></span>${svgIcon(ICON.caret, 14)}</button></div><div class="cai-tools"><button type="button" class="cai-ib cai-width-btn" data-act="width" title="切换窗口宽度" aria-label="切换窗口宽度">${svgIcon(ICON.width)}</button><button type="button" class="cai-ib" data-act="clear" title="清空对话" aria-label="清空对话">${svgIcon(ICON.reset)}</button><button type="button" class="cai-ib" data-act="settings" title="AI 设置" aria-label="AI 设置">${svgIcon(ICON.tune)}</button><button type="button" class="cai-ib" data-act="close" title="关闭" aria-label="关闭">${svgIcon(ICON.close)}</button></div></div>
      <div class="cai-modes" role="tablist" aria-label="提问方式"><button type="button" role="tab" id="cai-tab-catalog" data-mode="catalog" aria-controls="cai-panel" aria-selected="true" tabindex="0">问目录（带出处）</button><button type="button" role="tab" id="cai-tab-free" data-mode="free" aria-controls="cai-panel" aria-selected="false" tabindex="-1">自由提问</button></div>
      <div class="cai-panel" id="cai-panel" role="tabpanel" aria-labelledby="cai-tab-catalog"><div class="cai-log" id="cai-log" role="log" aria-live="off"></div></div>
      <div class="cai-log-status cai-sr" role="status" aria-live="polite" aria-atomic="true"></div>
      <form class="cai-compose"><div class="cai-tray-status cai-tray-note" role="status" aria-live="polite" aria-atomic="true"></div><label class="cai-sr" for="cai-input">输入问题</label><div class="cai-box"><div class="cai-tray" hidden></div><textarea id="cai-input" rows="2" placeholder="输入问题，回车发送，Shift+回车换行；可以粘贴图片、拖进文件"></textarea><div class="cai-row"><label class="cai-attach" title="附上文件或照片：PDF、Word、Excel、PPT、文本、代码、结构和计算输出（拍照、相册，或直接粘贴、拖进来）"><input type="file" multiple data-attach class="cai-sr"><span class="cai-sr">附上文件或照片</span>${svgIcon(ICON.clip, 18)}</label><button type="button" class="cai-attach cai-mic" data-act="mic" aria-pressed="false" title="${canListen() ? '语音输入：点一下开始说，再点一下停' : '语音输入'}"><span class="cai-sr">语音输入</span>${svgIcon(ICON.mic, 18)}</button><small data-hint></small><button type="button" class="cai-stop" data-act="stop" hidden>停止</button><button type="submit" class="cai-send" title="发送" aria-label="发送">${svgIcon(ICON.send)}</button></div></div></form>`;
    document.body.append(drawer);
    setupGrip(drawer.querySelector('.cai-grip'));
    // Typing in the panel while the film plays skips it (Esc is handled below, so it skips instead of closing).
    drawer.addEventListener('keydown', (e) => {
      if (!film || e.key === 'Escape' || e.key === 'Tab' || e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
      if (e.key === 'Enter' || e.key === ' ') e.preventDefault();
      endFilm();
    });
    addEventListener('molastria:logo-motion', (e) => { if (!e.detail?.on) endFilm(); });
    drawer.querySelector('.cai-modes').addEventListener('keydown', (e) => {
      const tabs = [...drawer.querySelectorAll('.cai-modes [role="tab"]')];
      const i = tabs.indexOf(document.activeElement);
      if (i < 0) return;
      let next = -1;
      if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tabs.length - 1;
      if (next < 0) return;
      e.preventDefault();
      mode = tabs[next].dataset.mode;
      renderLog();
      tabs[next].focus();
    });
    drawer.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'close') { voice.cancel(); closeDrawer(); }
      else if (act === 'mascot') toggleMascots();
      else if (act === 'settings') openSettings();
      else if (act === 'stop') busy?.abort();
      else if (act === 'width') cycleDrawerWidth();
      else if (act === 'clear') { history[mode] = []; persist(); renderLog(); }
      else if (act === 'unattach') { attached.splice(Number(e.target.closest('[data-act]').dataset.i), 1); renderTray(); }
      else if (act === 'undoc') { docs.splice(Number(e.target.closest('[data-act]').dataset.i), 1); renderTray(); }
      else if (act === 'mic') voice.toggle();
      const m = e.target.closest('[data-mode]')?.dataset.mode;
      if (m) { mode = m; renderLog(); }
      const sug = e.target.closest('[data-sug]');
      if (sug) ask(sug.dataset.sug);
      const pick = e.target.closest('[data-mascot-pick]');
      if (pick) chooseMascot(pick.dataset.mascotPick);
      else if (e.target.closest('[data-intro-play]')) { toggleMascots(false); playFilm(true); }
      else if (act !== 'mascot' && !e.target.closest('.cai-mascots')) toggleMascots(false);
    });
    drawer.addEventListener('change', (e) => {
      if (e.target.matches?.('[data-intro-toggle]')) safe(() => (e.target.checked ? localStorage.removeItem(INTRO_KEY) : localStorage.setItem(INTRO_KEY, 'off')));
    });
    drawer.addEventListener('keydown', (e) => {
      const menu = drawer.querySelector('.cai-mascots');
      if (menu.hidden) return;
      if (!mascotsDlg) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); toggleMascots(false, true); return; }
        if (e.key === 'Tab') {
          const focusables = [...menu.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter((el) => !el.hidden && el.offsetParent !== null);
          if (focusables.length) {
            const idx = focusables.indexOf(document.activeElement);
            if (idx < 0 || (e.shiftKey ? idx === 0 : idx === focusables.length - 1)) {
              e.preventDefault();
              focusables[e.shiftKey ? focusables.length - 1 : 0].focus({ preventScroll: true });
            }
          }
          return;
        }
      }
      const opts = [...menu.querySelectorAll('[data-mascot-pick]')], i = opts.indexOf(document.activeElement);
      if (i < 0) return;
      let nextIdx = -1;
      const k = { ArrowRight: 1, ArrowDown: 3, ArrowLeft: -1, ArrowUp: -3 }[e.key];
      if (k) nextIdx = (i + k + opts.length) % opts.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = opts.length - 1;
      if (nextIdx >= 0) {
        e.preventDefault();
        opts.forEach((o, idx) => o.setAttribute('tabindex', idx === nextIdx ? '0' : '-1'));
        opts[nextIdx].focus();
      }
    });
    const input = drawer.querySelector('textarea');
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); drawer.querySelector('form').requestSubmit(); } });
    input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = `${Math.min(200, input.scrollHeight)}px`; });
    drawer.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      if (busy || attaching) return;
      voice.cancel();
      const q = input.value.trim();
      if (!q && !attached.length && !docs.length) return;
      const pics = attached.splice(0), files = docs.splice(0);
      input.value = ''; input.style.height = '';
      renderTray();
      const ask0 = files.length ? T(files.length > 1 ? '请读一下这几个文件：先概括内容，再指出要点，有问题或错误也请指出。' : '请读一下这个文件：先概括内容，再指出要点，有问题或错误也请指出。')
        : T(pics.length > 1 ? '请看这几张图：说明图里是什么，再讲解其中的概念或解答其中的问题。' : '请看这张图：说明图里是什么，再讲解其中的概念或解答其中的问题。');
      ask(q || ask0, pics, files);
    });
    voice = dictation(input, { button: drawer.querySelector('[data-act=mic]'), onNote: (t) => renderTray(t) });
    loadFilesCore().then((F) => { drawer.querySelector('[data-attach]').accept = F.ACCEPT; }, () => {});
    // Photos: the picture button (camera or photo library on a phone or iPad), paste, or drop onto the panel.
    input.addEventListener('paste', (e) => {
      const files = droppedFiles(e.clipboardData);
      if (!files.length) return;
      if (!e.clipboardData.getData('text/plain')) e.preventDefault();
      attach(files);
    });
    drawer.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.items || [])].some((it) => it.kind === 'file')) { e.preventDefault(); drawer.dataset.drop = ''; } });
    drawer.addEventListener('dragleave', (e) => { if (!drawer.contains(e.relatedTarget)) delete drawer.dataset.drop; });
    drawer.addEventListener('drop', (e) => { delete drawer.dataset.drop; const files = droppedFiles(e.dataTransfer); if (files.length) { e.preventDefault(); attach(files); } });
    drawer.addEventListener('change', (e) => { if (e.target.matches?.('[data-attach]')) { attach([...e.target.files]); e.target.value = ''; } });
    document.addEventListener('keydown', (e) => { if (!drawerDlg && e.key === 'Escape' && drawer.dataset.open === 'true' && !document.querySelector('dialog[open]')) { if (film) endFilm(); else if (voice.active()) voice.stop(); else closeDrawer(true); } });
    document.addEventListener('chemhub:ai-config', refreshDrawer);
  }
  // Photos waiting to go with the next question: {url (sent), thumb (shown and kept in the conversation)}.
  // Documents waiting likewise: {name, kind, label, text, total, pages?}.
  const attached = [], docs = [];
  let attaching = 0, voice = { toggle() {}, stop() {}, cancel() {}, active: () => false };
  const isImage = (f) => /^image\//i.test(f.type || '') || /\.(jpe?g|png|gif|webp|heic|heif|bmp|avif)$/i.test(f.name || '');
  async function attach(files) {
    const beforeCount = attached.length + docs.length;
    const pics = files.filter(isImage), rest = files.filter((f) => !isImage(f));
    const room = MAX_IMAGES - attached.length, docRoom = 4 - docs.length;
    let note = pics.length > room ? T(`一次最多附 ${MAX_IMAGES} 张图。`) : rest.length > docRoom ? T('一次最多附 4 个文件。') : '';
    attaching++;
    renderTray();
    for (const f of pics.slice(0, Math.max(0, room))) {
      try { attached.push(await readImage(f)); } catch (err) { note = T(err.message); }
    }
    for (const f of rest.slice(0, Math.max(0, docRoom))) {
      try {
        const d = await readFile(f);
        // a scanned PDF: its pages go as photos
        if (d.images) { const free = MAX_IMAGES - attached.length; attached.push(...d.images.slice(0, free)); note = T(`“${d.name}”没有文字层（像是扫描件），改为把前 ${Math.min(free, d.images.length)} 页当图片发给能看图的模型。`); }
        if (d.text) docs.push(d);
      } catch (err) { note = T(err.message); }
    }
    attaching--;
    renderTray(note);
    if (attached.length && !canSee(settings().provider, modelOf(settings()))) {
      const v = visionModel();
      renderTray(note || (v ? T(`现在的模型不能看图，这一问会改用 ${v}。`) : T('现在选的模型不能看图。在 AI 设置里换成 DeepSeek V4.1 Flash-1017 或 Meta Muse Spark 再发送。')));
    }
    if (attached.length + docs.length > beforeCount && !note) drawer.querySelector('textarea').focus({ preventScroll: true });
  }
  /** What the attached documents will cost: cut to fit, and (hosted allowance) how many answers they count as. */
  function filesNote() {
    const F = window.MOLASTRIA_AI_FILES;
    if (!F || !docs.length) return '';
    const budget = fileBudget(), total = docs.reduce((n, d) => n + d.text.length, 0);
    const sent = Math.min(total, budget);
    const cut = total > budget ? T(`文件合计约 ${total.toLocaleString()} 字，超过一次能发的 ${budget.toLocaleString()} 字，长的只发开头和结尾。`) : '';
    const units = PROVIDERS[settings().provider]?.hosted && sent > 9000 ? T(`这一问连同文件约 ${sent.toLocaleString()} 字，托管额度按 ${F.hostedUnits(sent + 2000)} 次回答计。`) : '';
    return [cut, units].filter(Boolean).join(' ');
  }
  function renderTray(note = '') {
    const tray = drawer?.querySelector('.cai-tray');
    if (!tray) return;
    if (!note && docs.length) note = filesNote();
    tray.hidden = !attached.length && !docs.length && !attaching;
    tray.innerHTML = docs.map((d, i) => `<span class="cai-doc" title="${esc(d.name)}">${svgIcon(ICON.doc, 16)}<span><b translate="no">${esc(d.name)}</b><small>${esc(T(d.label))} · ${esc(T(`共 ${d.total.toLocaleString()} 字`))}${d.pages ? ` · ${esc(T(`共 ${d.pages} 页`))}` : ''}</small></span><button type="button" data-act="undoc" data-i="${i}" title="${esc(T('移除这个文件'))}" aria-label="${esc(T('移除这个文件'))}">${svgIcon(ICON.close, 12)}</button></span>`).join('')
      + attached.map((a, i) => `<span class="cai-thumb"><img src="${a.thumb}" alt="${esc(T(`附图 ${i + 1}`))}"><button type="button" data-act="unattach" data-i="${i}" title="${esc(T('移除这张图'))}" aria-label="${esc(T('移除这张图'))}">${svgIcon(ICON.close, 12)}</button></span>`).join('')
      + (attaching ? `<span class="cai-thumb cai-busy" role="status" aria-label="${esc(T('正在读取文件'))}"></span>` : '');
    const status = drawer.querySelector('.cai-tray-status');
    if (status) status.textContent = note || '';
  }
  function toggleMascots(open, restoreFocus = false) {
    const menu = drawer?.querySelector('.cai-mascots'), btn = drawer?.querySelector('.cai-orb-btn');
    if (!menu) return;
    const show = open ?? menu.hidden;
    if (show === !menu.hidden) return;
    if (show) {
      const en = document.documentElement.lang === 'en';
      menu.innerHTML = `<p class="cai-mascots-h" id="cai-mascots-title">${en ? 'Who keeps you company?' : '选一位陪你做研究的伙伴'}</p><div class="cai-mascots-grid" role="radiogroup" aria-labelledby="cai-mascots-title">${MASCOTS.map((m) => `<button type="button" role="radio" aria-checked="${m.id === mascot}" tabindex="${m.id === mascot ? '0' : '-1'}" data-mascot-pick="${m.id}"><span class="cai-orb" data-mascot="${m.id}" aria-hidden="true">${mascotSvg(m.id)}</span><b>${en ? m.en : m.zh}</b><small>${m.note[en ? 1 : 0]}</small></button>`).join('')}</div><div class="cai-intro-row"><label><input type="checkbox" data-intro-toggle ${introOn() ? 'checked' : ''}><span>${en ? 'Entrance animation when the panel opens' : '打开面板时的进场动画'}</span></label><button type="button" data-intro-play>${en ? 'Play once' : '看一遍'}</button></div>`;
    }
    menu.hidden = !show;
    const mDlg = ensureMascotsDialog();
    if (show) {
      const target = menu.querySelector('[aria-checked=true]') || menu.querySelector('button');
      if (mDlg) mDlg.open(btn, target);
      else {
        btn?.setAttribute('aria-expanded', 'true');
        target?.focus({ preventScroll: true });
      }
    } else if (mDlg) {
      mDlg.close(restoreFocus);
    } else {
      btn?.setAttribute('aria-expanded', 'false');
      if (restoreFocus && btn?.isConnected) btn.focus({ preventScroll: true });
    }
  }
  function chooseMascot(id) {
    mascot = mascotOf(id).id;
    safe(() => (mascot === 'astra' ? localStorage.removeItem(MASCOT_KEY) : localStorage.setItem(MASCOT_KEY, mascot)));
    // every face in the panel changes at once
    for (const el of drawer.querySelectorAll('.cai-orb:not(.cai-mascots .cai-orb)')) { el.dataset.mascot = mascot; el.innerHTML = mascotSvg(); }
    toggleMascots(false, true);
  }
  // Drag the left edge (or use ←/→ on it, or the header width button) to change the drawer's width; double-click restores 460 px.
  const WIDTH_KEY = 'chemhub-ai-width', DEFAULT_W = 460, MIN_W = 340, WIDTH_PRESETS = [360, 460, 680, 920];
  // Store widths in the drawer's CSS pixels, convert viewport coordinates at the boundary.
  const drawerZoom = () => parseFloat(document.documentElement.style.zoom) || 1;
  const maxDrawerWidth = () => Math.max(MIN_W, Math.min(1100, Math.floor((innerWidth - 120) / drawerZoom())));
  const widthAt = x => (innerWidth - x) / drawerZoom();
  function currentDrawerWidth() {
    const raw = parseFloat(drawer?.style.getPropertyValue('--cai-w'));
    if (Number.isFinite(raw) && raw > 0) return Math.round(raw);
    const rectW = drawer?.getBoundingClientRect().width;
    return Number.isFinite(rectW) && rectW > 0 ? Math.round(rectW / drawerZoom()) : DEFAULT_W;
  }
  function updateWidthButton(w) {
    const btn = drawer?.querySelector('.cai-width-btn');
    if (!btn) return;
    const label = T(`切换窗口宽度（当前 ${w} px）`);
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
  }
  function applyDrawerWidth(w, keep = false) {
    if (!drawer) return DEFAULT_W;
    const hi = maxDrawerWidth();
    w = Math.round(Math.min(hi, Math.max(MIN_W, w)));
    drawer.style.setProperty('--cai-w', `${w}px`);
    const grip = drawer.querySelector('.cai-grip');
    if (grip) {
      grip.setAttribute('aria-valuemin', String(MIN_W));
      grip.setAttribute('aria-valuemax', String(hi));
      grip.setAttribute('aria-valuenow', String(w));
    }
    updateWidthButton(w);
    if (keep) safe(() => w === DEFAULT_W ? localStorage.removeItem(WIDTH_KEY) : localStorage.setItem(WIDTH_KEY, String(w)));
    return w;
  }
  function cycleDrawerWidth() {
    const hi = maxDrawerWidth();
    const presets = [...new Set(WIDTH_PRESETS.map((p) => Math.round(Math.min(hi, Math.max(MIN_W, p)))))].sort((a, b) => a - b);
    if (!presets.length) return applyDrawerWidth(DEFAULT_W, true);
    const now = currentDrawerWidth();
    const next = presets.find((p) => p > now) ?? presets[0];
    const applied = applyDrawerWidth(next, true);
    announceLog(T(`窗口宽度已调整为 ${applied} px`));
    return applied;
  }
  function setupGrip(grip) {
    const fit = () => {
      if (!drawer?.hasAttribute('data-resizing')) applyDrawerWidth(Number(safe(() => localStorage.getItem(WIDTH_KEY), 0)) || DEFAULT_W);
    };
    fit();
    window.addEventListener('molastria:zoom', fit);
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      drawer.dataset.resizing = '';
      const move = (ev) => applyDrawerWidth(widthAt(ev.clientX));
      const end = (ev) => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', end);
        grip.removeEventListener('pointercancel', end);
        delete drawer.dataset.resizing;
        applyDrawerWidth(widthAt(ev.clientX), true);
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', end);
      grip.addEventListener('pointercancel', end);
    });
    grip.addEventListener('dblclick', () => applyDrawerWidth(DEFAULT_W, true));
    grip.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 120 : 40, now = currentDrawerWidth();
      if (e.key === 'ArrowLeft') applyDrawerWidth(now + step, true);
      else if (e.key === 'ArrowRight') applyDrawerWidth(now - step, true);
      else return;
      e.preventDefault();
    });
  }
  function refreshDrawer() {
    if (!drawer) return;
    const s = settings();
    const chip = drawer.querySelector('.cai-chip span');
    chip.textContent = isReady(s) ? `${PROVIDERS[s.provider].label} · ${modelOf(s)}` : '未配置 · 点此设置';
    drawer.querySelector('[data-hint]').textContent = mode === 'catalog' ? '先检索本站目录，再由 AI 作答并标注出处' : '直接与模型对话，不检索目录';
    renderLog();
  }
  function announceLog(text) {
    const el = drawer?.querySelector('.cai-log-status');
    if (!el) return;
    el.textContent = '';
    requestAnimationFrame(() => { el.textContent = text; });
  }
  function renderLog() {
    if (!drawer) return;
    drawer.querySelectorAll('[data-mode]').forEach((b) => {
      const active = b.dataset.mode === mode;
      b.setAttribute('aria-selected', String(active));
      b.setAttribute('tabindex', active ? '0' : '-1');
    });
    const panel = drawer.querySelector('.cai-panel');
    if (panel) panel.setAttribute('aria-labelledby', `cai-tab-${mode}`);
    drawer.querySelector('[data-hint]').textContent = mode === 'catalog' ? '先检索本站目录，再由 AI 作答并标注出处' : '直接与模型对话，不检索目录';
    const log = drawer.querySelector('.cai-log');
    const ready = isReady();
    const intro = ready
      ? `<strong>${mode === 'catalog' ? '问目录' : '自由提问'}</strong><p>${mode === 'catalog' ? '从本站的章节、工具和 2,600 多条资源里找出处，再让 AI 组织回答。' : '直接向模型提问，适合概念与方法问题。'}</p>`
      : '<strong>先配置一个 AI 服务。</strong><p>支持 DeepSeek、Meta Muse 或任意 OpenAI 兼容接口，key 只保存在你的浏览器。</p><button type="button" class="cai-btn primary" data-act="settings">配置 API key</button>';
    const welcome = `<div class="cai-welcome"><div class="cai-intro">${orb()}<div>${intro}</div></div><div class="cai-sugs">${SUGGEST[mode].map((q) => `<button type="button" data-sug="${esc(T(q))}"><i>${svgIcon(ICON[mode], 15)}</i><span>${esc(T(q))}</span><b>${svgIcon(ICON.go, 15)}</b></button>`).join('')}</div></div>`;
    log.innerHTML = history[mode].length ? history[mode].map(renderMsg).join('') : welcome;
    log.scrollTop = log.scrollHeight;
  }
  /** What was found and whether the answer is still coming. Each piece is translated on its own: together they match no entry. */
  function metaLine(m) {
    const here = (m.refs || []).filter((r) => r.page).length, n = (m.refs || []).length - here;
    const found = m.refs && (here ? `· 检索到本站 ${here} 处、目录资源 ${n} 条` : `· 检索到 ${n} 条目录资源`);
    return [found, m.pending && '· 生成中…'].filter(Boolean).map((x) => ` ${T(x)}`).join('');
  }
  function usageLine(m) {
    if (!m.usage) return '';
    const cost = m.cost != null ? ` · 约 $${m.cost < 0.01 ? m.cost.toFixed(4) : m.cost.toFixed(3)}` : '';
    return `<div class="cai-usage">${esc(m.model || '')} · 输入 ${m.usage.prompt_tokens ?? '?'} / 输出 ${m.usage.completion_tokens ?? '?'} token${cost}${m.ms ? ` · ${(m.ms / 1000).toFixed(1)} s` : ''}</div>`;
  }
  function citedRefs(m) {
    const cited = new Set([...String(m.content).matchAll(/\[(\d{1,2}(?:\s*[,，]\s*\d{1,2})*)\]/g)].flatMap((x) => x[1].split(/[,，]/).map((n) => Number(n.trim()))));
    return (m.refs || []).map((r, i) => ({ ...r, n: i + 1 })).filter((r) => cited.has(r.n));
  }
  function refsMarkup(refs) {
    return refs.map((r) => `<a href="${esc(refURL(r))}"${refTarget(r)}><b>${r.n}</b><span>${esc(r.title)}</span><small>${esc(r.sources[0] || '')}</small></a>`).join('');
  }
  function renderMsg(m) {
    if (m.role === 'user') return `<div class="cai-msg user">${m.thumbs?.length ? `<span class="cai-pics">${m.thumbs.map((t, i) => `<img src="${esc(safeImg(t))}" alt="${esc(T(`附图 ${i + 1}`))}">`).join('')}</span>` : ''}${m.files?.length ? `<span class="cai-files">${m.files.map((f) => `<span>${svgIcon(ICON.doc, 14)}<b translate="no">${esc(f.name)}</b>${f.clipped ? `<small>${esc(T('（只发了首尾）'))}</small>` : ''}</span>`).join('')}</span>` : ''}${esc(m.content)}</div>`;
    if (m.error) return `<div class="cai-err">${esc(m.error)}${m.code === 'no-key' ? ' <button type="button" class="cai-btn" data-act="settings" style="margin-left:6px;height:28px">去设置</button>' : ''}</div>`;
    const refs = citedRefs(m);
    return `<div class="cai-msg bot"><div class="cai-who">${orb()}<span class="cai-name" translate="no">MolAstria</span><span class="cai-meta">${esc(metaLine(m))}</span></div><div class="cai-bubble">${m.reasoning ? `<details class="cai-think"><summary>思考过程（${m.reasoning.length} 字）</summary><div class="cai-body">${esc(m.reasoning)}</div></details>` : ''}<div class="cai-body">${markdown(m.content || (m.pending ? '…' : ''), m.refs)}</div>${refs.length ? `<div class="cai-refs">${refsMarkup(refs)}</div>` : ''}</div>${usageLine(m)}</div>`;
  }
  function updateStreamingMsg(node, m) {
    if (!node || !node.isConnected) return;
    const meta = node.querySelector('.cai-meta');
    if (meta) meta.textContent = metaLine(m);
    const bubble = node.querySelector('.cai-bubble');
    if (bubble) {
      const body = bubble.querySelector(':scope > .cai-body');
      if (m.reasoning) {
        let think = bubble.querySelector(':scope > .cai-think');
        if (!think) {
          think = document.createElement('details');
          think.className = 'cai-think';
          think.innerHTML = '<summary></summary><div class="cai-body"></div>';
          bubble.insertBefore(think, body);
        }
        think.querySelector('summary').textContent = `思考过程（${m.reasoning.length} 字）`;
        think.querySelector('.cai-body').textContent = m.reasoning;
      }
      if (body) body.innerHTML = markdown(m.content || (m.pending ? '…' : ''), m.refs);
      const refs = citedRefs(m);
      let refsEl = bubble.querySelector(':scope > .cai-refs');
      if (refs.length) {
        if (!refsEl) {
          refsEl = document.createElement('div');
          refsEl.className = 'cai-refs';
          bubble.append(refsEl);
        }
        refsEl.innerHTML = refsMarkup(refs);
      } else if (refsEl) {
        refsEl.remove();
      }
    }
    const existingUsage = node.querySelector(':scope > .cai-usage');
    if (m.usage) {
      const html = usageLine(m);
      if (existingUsage) existingUsage.outerHTML = html;
      else node.insertAdjacentHTML('beforeend', html);
    } else if (existingUsage) {
      existingUsage.remove();
    }
    const log = drawer?.querySelector('.cai-log');
    if (log) log.scrollTop = log.scrollHeight;
  }
  // Earlier turns go back to the model as text; their photos are sent only once, with the question they came with.
  // Their documents go again (as sent) with your own key while they fit; with the hosted allowance only their names do.
  function priorText(m, room) {
    let text = m.content;
    if (m.files?.length) {
      const size = m.files.reduce((n, f) => n + (f.text?.length || 0), 0);
      if (room && room.left >= size && m.files.every((f) => f.text)) { room.left -= size; text = window.MOLASTRIA_AI_FILES.compose(text, m.files); }
      else text += `\n${window.MOLASTRIA_AI_FILES?.mention(m.files) || ''}`;
    }
    return m.thumbs?.length ? `${text}\n（这一问附了 ${m.thumbs.length} 张图，模型当时看过）` : text;
  }
  /** Earlier turns, newest documents first in line for the room left. */
  function priorTurns(turns, room) {
    return turns.slice().reverse().map((m) => ({ role: m.role, content: priorText(m, room) })).reverse();
  }
  const safeImg = (u) => (/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(String(u)) ? u : '');
  async function ask(question, pics = [], files = []) {
    if (busy) return;
    const askMode = mode;
    const list = history[askMode];
    const images = pics.map((p) => p.url);
    const budget = fileBudget(), sent = files.length ? fitFiles(files, budget) : [];
    const user = { role: 'user', content: question };
    if (pics.length) user.thumbs = pics.map((p) => p.thumb);
    if (sent.length) user.files = sent;
    list.push(user);
    const hosted = !!PROVIDERS[settings().provider]?.hosted;
    const room = hosted ? null : { left: budget * 1.5 - sent.reduce((n, f) => n + f.text.length, 0) };
    const asked = (q) => (sent.length ? window.MOLASTRIA_AI_FILES.compose(q, sent) : q);
    const bot = { role: 'assistant', content: '', pending: true };
    list.push(bot);
    renderLog();
    const botNode = drawer.querySelector('.cai-log')?.lastElementChild || null;
    const controller = new AbortController();
    busy = controller;
    const stop = drawer.querySelector('[data-act=stop]');
    stop.hidden = false;
    let frame = 0, aborted = false, errEntry = null;
    const paint = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        if (mode === askMode && botNode?.isConnected) updateStreamingMsg(botNode, bot);
      });
    };
    try {
      let messages;
      if (askMode === 'catalog') {
        // The catalogue is mostly Chinese: an English question first gets bilingual search keywords.
        let query = question;
        if (!/[㐀-鿿]/.test(question)) {
          try {
            const k = await chat({ json: true, effort: 'off', maxTokens: 300, signal: controller.signal, messages: [{ role: 'system', content: 'Return JSON {"keywords":[...]} with 4-10 short search keywords for a Chinese computational-chemistry resource catalogue: Chinese terms plus English software/method names. No other text.' }, { role: 'user', content: question }] });
            const kw = parseJSON(k.text).keywords;
            if (Array.isArray(kw)) query = `${question} ${kw.join(' ')}`;
          } catch (e) { if (e.name === 'AbortError') throw e; }
        }
        const refs = await retrieve(query, 12, { site: question });
        bot.refs = refs;
        paint();
        const context = refs.length ? refs.map((r, i) => `[${i + 1}] ${r.title}\n来源：${r.sources.join(' / ')}${r.date ? ` · ${r.date}` : ''}\n链接：${r.url}\n摘要：${r.excerpt}`).join('\n\n') : '（没有检索到相关条目）';
        const prior = priorTurns(list.slice(0, -2).filter((m) => !m.error).slice(-6), room);
        messages = [{ role: 'system', content: SYSTEM.catalog + (refs.some((r) => r.page) ? SITE_RULE : '') + LANG_NOTE() }, ...prior, { role: 'user', content: withImages(`${asked(`问题：${question}${images.length ? `\n（问题附了 ${images.length} 张图，先看图）` : ''}`)}\n\n本站目录检索结果：\n${context}`, images) }];
      } else {
        const prior = priorTurns(list.slice(0, -2).filter((m) => !m.error && !m.pending).slice(-9), room);
        messages = [{ role: 'system', content: SYSTEM.free + LANG_NOTE() }, ...prior, { role: 'user', content: withImages(asked(question), images) }];
      }
      const r = await chat({ messages, signal: controller.signal, maxTokens: 4096, onDelta: (_, full) => { bot.content = full; paint(); }, onReasoning: (_, full) => { bot.reasoning = full; paint(); } });
      Object.assign(bot, { content: r.text || '（模型没有返回正文，可以把思考强度调低后重试）', reasoning: r.reasoning, usage: r.usage, cost: r.cost, model: r.model, ms: r.ms });
    } catch (err) {
      if (err.name === 'AbortError') { aborted = true; bot.content = (bot.content || '') + '\n\n（已停止）'; }
      else { errEntry = { role: 'assistant', error: err.message, code: err.code }; list.pop(); list.push(errEntry); }
    } finally {
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
      delete bot.pending;
      busy = null;
      stop.hidden = true;
      persist();
      if (mode === askMode && botNode?.isConnected) {
        if (errEntry) {
          const tpl = document.createElement('template');
          tpl.innerHTML = renderMsg(errEntry);
          botNode.replaceWith(tpl.content);
          const log = drawer.querySelector('.cai-log');
          if (log) log.scrollTop = log.scrollHeight;
        } else {
          updateStreamingMsg(botNode, bot);
        }
      }
      const en = document.documentElement.lang === 'en';
      if (errEntry) announceLog(en ? `Error: ${errEntry.error}` : `回答失败：${errEntry.error}`);
      else if (aborted) announceLog(en ? 'Generation stopped.' : '已停止生成。');
      else announceLog(en ? 'Response ready.' : '回答已生成。');
    }
  }
  function openDrawer(opts = {}) {
    if (!drawer) buildDrawer();
    if (opts.mode) mode = opts.mode;
    // e.g. the account page's quota card asks for the hosted quota even when an own key is saved
    if (PROVIDERS[opts.provider]) { const s = settings(); if (s.provider !== opts.provider) { s.provider = opts.provider; save(s); } }
    const opening = drawer.dataset.open !== 'true';
    if (opening || !drawer.contains(document.activeElement)) lastFocus = document.activeElement;
    drawer.dataset.open = 'true';
    const dlg = ensureDrawerDialog();
    const aiTrigger = document.getElementById('cr-ai');
    if (dlg) {
      dlg.open(lastFocus || aiTrigger);
    } else if (aiTrigger) {
      aiTrigger.setAttribute('aria-expanded', 'true');
      aiTrigger.setAttribute('aria-controls', 'cai-drawer');
    }
    refreshDrawer();
    if (opening) playFilm();
    const input = drawer.querySelector('textarea');
    if (opts.question) {
      if (opts.autoSend && isReady()) ask(opts.question); else input.value = opts.question;
    }
    if (!isReady() && opts.question) openSettings();
    else if (film) setTimeout(() => { if (film) drawer.querySelector('.cai-skip')?.focus({ preventScroll: true }); }, 60);
    else setTimeout(() => input.focus(), 60);
  }
  function closeDrawer(restoreFocus = true) {
    if (!drawer || drawer.dataset.open !== 'true') return;
    toggleMascots(false, false);
    endFilm({ focusInput: false });
    drawer.dataset.open = 'false';
    if (drawerDlg) {
      drawerDlg.close(restoreFocus);
    } else {
      document.getElementById('cr-ai')?.setAttribute('aria-expanded', 'false');
      if (restoreFocus && lastFocus?.isConnected) lastFocus.focus();
    }
  }

  window.ChemAI = { chat, parseJSON, retrieve, openDrawer, closeDrawer, openSettings, settings, isReady: () => isReady(), providers: PROVIDERS, markdown, costOf, readImage, imageFiles, droppedFiles, withImages, visionModel: () => visionModel(), canSee, MAX_IMAGES, readFile, loadFilesCore, dictation, canListen, systemDictation };
  document.dispatchEvent(new Event('chemhub:ai-ready'));
})();
