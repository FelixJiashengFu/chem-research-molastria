// Fill the empty English values in i18n/en.json with DeepSeek, then write public/i18n/en.js.
//   DEEPSEEK_API_KEY=... deno run --allow-read --allow-write --allow-net --allow-env tools/i18n-translate.ts
//   ... tools/i18n-translate.ts --offline   only rebuild public/i18n/en.js from what en.json has (hand-filled values), no DeepSeek
// Only empty values are sent; hand edits in en.json are never overwritten. Every answer must keep the
// same {0} {1} … slots as its key, or it is retried on its own.
import { CORE_SOURCES, CORE_HAND_FILES, SECTION_SOURCES, chunkForPage } from "./i18n-sections.mjs";

const repo = new URL("../", import.meta.url);
const enUrl = new URL("i18n/en.json", repo);
const en: Record<string, string> = JSON.parse(await Deno.readTextFile(enUrl));
const offline = Deno.args.includes("--offline");
const key = offline ? undefined : Deno.env.get("DEEPSEEK_API_KEY");
const todo = Object.keys(en).filter((k) => !en[k]);

const SYSTEM = `You translate the user interface of MolAstria (molastria.com), a Chinese website for computational chemistry: a searchable catalogue of databases, software, tutorials, papers and open-source tools; an interactive resource network; a 25-chapter Chinese guide; a journal directory with a publishing guide; and an "AI Lab" for closed-loop discovery of lithium-battery electrolyte solvent molecules (LLM proposes molecules → RDKit filter → UMA machine-learned potential on Rowan → reliability layer → DFT verification).
Translate each Chinese string into concise, natural English as it would appear in a polished scientific web app.
Rules:
- Keep every placeholder such as {0} {1} exactly once each; move them if English word order needs it.
- Keep product, method and data names as they are: MolAstria, DeepSeek, Muse, Muse Wonder, Meta, RDKit, RDKit.js, Rowan, UMA, UMA-S, UMA-M, OMol25, ωB97M-V, r²SCAN-3c, GFN2-xTB, PubChem, InChIKey, SMILES, Pareto, Tier 1/2/3, ChemDB Atlas, ChemVis Hub, Sobereva, Multiwfn, ORCA, VASP, CCL, X-MOL, arXiv, Crossref, GitHub, MCP, SCE, Li/Li⁺, IP, EA.
- Glossary: 统一搜索=Search; 网状查询=Network; 说明讲解手册=Explainer Handbook; 讲解手册=handbook; 中英双语讲解手册=bilingual handbook (Chinese & English); 讲解手册与数据库=Handbook & databases; 数据库=Databases; 期刊发表=Journals; 更多=More; 论文与社区=Papers & community; AI 实验室=AI Lab; Agent 工程=Agent engineering; AI 助手=AI assistant; 问目录（带出处）=Ask the catalogue (cited); 自由提问=Open question; 收藏=Save/Saved; 来源=Source; 条目=entries; 资源=resources; 快照=snapshot; 原站=original site; 计算化学公社=Keinsci forum (计算化学公社); 种子溶剂=seed solvents; 参考集=reference set; 轮=round; 前沿=front; Pareto 前沿=Pareto front; 超体积=hypervolume; 可靠性层=reliability layer; 可信=trusted; 存疑=doubtful; 不可信=untrusted; 先验误差=prior error; 模型分歧=model disagreement; 适用域=applicability domain; 电离能=ionization energy; 电子亲和能=electron affinity; Li⁺ 结合能=Li⁺ binding energy; 氧化还原电位=redox potential; 合成复杂度=synthetic complexity; 演示数据=demo data; 合成值=synthetic values; 过滤=filter; 通过=passed; 未通过=rejected; 浓淡=Strength; 背景=Background.
- Short labels stay short (buttons, tabs, table headers). Keep punctuation style English (no full-width punctuation). Keep arrows (→ ↗ ↓), ★/☆, ·, and leading/trailing symbols.
- If a string is code, a SMILES, or already English, return it unchanged.
Return JSON: {"t":[{"i":<index>,"en":"<translation>"}]} covering every input index.`;

const slots = (s: string) => (s.match(/\{\d\}/g) || []).sort().join("");
async function ask(items: { i: number; zh: string }[], attempt = 0): Promise<Map<number, string>> {
  const res = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: "deepseek-v4-pro", reasoning_effort: "low", max_tokens: 16000, response_format: { type: "json_object" },
      messages: [{ role: "system", content: SYSTEM }, { role: "user", content: JSON.stringify({ strings: items }) }],
    }),
  });
  if (!res.ok) {
    if (attempt < 3) { await new Promise((r) => setTimeout(r, 2000 * (attempt + 1))); return ask(items, attempt + 1); }
    throw new Error(`DeepSeek ${res.status}: ${await res.text()}`);
  }
  const j = await res.json();
  const out = new Map<number, string>();
  try { for (const t of JSON.parse(j.choices[0].message.content).t || []) if (typeof t.en === "string") out.set(Number(t.i), t.en.trim()); } catch { /* retried below */ }
  return out;
}

if (Deno.args.includes("--offline")) console.log(`--offline: ${todo.length} strings stay untranslated`);
else if (!todo.length) console.log("nothing to translate");
else if (!key) { console.error("DEEPSEEK_API_KEY is not set"); Deno.exit(2); }
else {
  const batches: string[][] = [];
  for (let i = 0; i < todo.length; i += 45) batches.push(todo.slice(i, i + 45));
  let done = 0;
  const run = async (batch: string[]) => {
    const items = batch.map((zh, i) => ({ i, zh }));
    let got = await ask(items);
    let bad = items.filter((x) => !got.has(x.i) || slots(got.get(x.i)!) !== slots(x.zh));
    for (const x of bad) { // one more try, alone
      const single = await ask([{ i: 0, zh: x.zh }]);
      const v = single.get(0);
      if (v && slots(v) === slots(x.zh)) got.set(x.i, v); else got.delete(x.i);
    }
    for (const x of items) if (got.has(x.i)) en[x.zh] = got.get(x.i)!;
    done += batch.length;
    console.log(`${done}/${todo.length}`);
  };
  for (let i = 0; i < batches.length; i += 5) await Promise.all(batches.slice(i, i + 5).map(run));
  await Deno.writeTextFile(enUrl, JSON.stringify(en, null, 1) + "\n");
}

const filled = Object.fromEntries(Object.entries(en).filter(([, v]) => v));
const sources: Record<string, string[]> = JSON.parse(await Deno.readTextFile(new URL("i18n/sources.json", repo)));
const escJson = (obj: Record<string, string>) => JSON.stringify(obj).replace(/<\//g, "<\\/");
const sortedObj = (entries: [string, string][]) => Object.fromEntries(entries.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

// Verify every source recorded in i18n/sources.json is mapped to core or at least one section.
const coreSourceSet = new Set(CORE_SOURCES);
const allMappedSources = new Set<string>([...CORE_SOURCES, ...Object.values(SECTION_SOURCES).flat()]);
const unmappedSources = new Set<string>();
for (const list of Object.values(sources)) {
  for (const s of list) if (!allMappedSources.has(s)) unmappedSources.add(s);
}
if (unmappedSources.size) {
  throw new Error(`Unmapped i18n/sources.json entries: ${[...unmappedSources].sort().join(", ")}`);
}

// Helper to match hand-added entries (in i18n/en.json but absent from i18n/sources.json) against source files.
const handKeys = Object.keys(filled).filter((k) => !(k in sources));
const matchesText = (k: string, text: string) => {
  const parts = k.split(/\{\d\}/).filter((p) => p.length > 0);
  return parts.length > 0 && parts.every((p) => text.includes(p));
};
const readTextSafe = async (rel: string) => {
  try { return await Deno.readTextFile(new URL(rel, repo)); } catch { return ""; }
};

// 1. Core bundle: entries from CORE_SOURCES plus hand-added entries referenced by CORE_HAND_FILES.
const coreHandText = (await Promise.all(CORE_HAND_FILES.map(readTextSafe))).join("\n");
const coreEntries: [string, string][] = [];
const coreKeys = new Set<string>();
for (const [k, v] of Object.entries(filled)) {
  const srcs = sources[k];
  if (srcs ? srcs.some((s) => coreSourceSet.has(s)) : matchesText(k, coreHandText)) {
    coreEntries.push([k, v]);
    coreKeys.add(k);
  }
}
const coreDict = sortedObj(coreEntries);

// Cross-section strings assembled dynamically, including labels passed from Models to Code Desk.
const extraKeys: Record<string, Set<string>> = {
  review: new Set(["1 天后", "1 小时后", "1 个月后", "1 年后"]),
  code: new Set(["许可", "直接受力型", ...Object.keys(filled).filter((k) => k.endsWith(" 直接受力型"))]),
};

// 2. Per-section bundles: entries from SECTION_SOURCES[section] not in core, plus matching hand-added entries.
const sectionDicts: Record<string, Record<string, string>> = {};
for (const [section, srcList] of Object.entries(SECTION_SOURCES)) {
  const srcSet = new Set(srcList);
  const filePaths = srcList.filter((s) => /\.(?:html|js|mjs|ts)$/.test(s)).map((s) => s.startsWith("tools/") || s.startsWith("deploy/") ? s : `public/${s}`);
  const secHandText = (await Promise.all(filePaths.map(readTextSafe))).join("\n");
  const entries: [string, string][] = [];
  for (const [k, v] of Object.entries(filled)) {
    if (coreKeys.has(k)) continue;
    const srcs = sources[k];
    if (extraKeys[section]?.has(k) || (srcs ? srcs.some((s) => srcSet.has(s)) : (secHandText && matchesText(k, secHandText)))) {
      entries.push([k, v]);
    }
  }
  sectionDicts[section] = sortedObj(entries);
}

// 3. Build-time coverage check: every translated key from each page or its scripts in i18n/sources.json
//    must be present in en-core.js or that page's section chunk.
const coveredByChunk = (chunk: string | null, k: string) => (k in coreDict) || Boolean(chunk && sectionDicts[chunk] && (k in sectionDicts[chunk]));
const missingCoverage: string[] = [];
for (const [k, srcs] of Object.entries(sources)) {
  if (!(k in filled)) continue;
  for (const s of srcs) {
    if (!s.endsWith(".html")) continue;
    const chunk = chunkForPage(s);
    if (!coveredByChunk(chunk, k)) {
      missingCoverage.push(`${s} (chunk=${chunk ?? "core-only"}): ${k.slice(0, 60)}`);
    }
  }
}
if (missingCoverage.length) {
  throw new Error(`i18n bundle coverage check failed (${missingCoverage.length} missing):\n${missingCoverage.slice(0, 10).join("\n")}`);
}

// 4. Write public/i18n/en.js (compatibility aggregate), en-core.js, and en-<section>.js chunks.
await Deno.mkdir(new URL("public/i18n/", repo), { recursive: true });
await Deno.writeTextFile(
  new URL("public/i18n/en.js", repo),
  `/* Generated from i18n/en.json by tools/i18n-translate.ts. ${Object.keys(filled).length} strings. */\nwindow.CHEMHUB_I18N_EN=${escJson(filled)};\n`,
);
await Deno.writeTextFile(
  new URL("public/i18n/en-core.js", repo),
  `/* Generated from i18n/en.json and i18n/sources.json by tools/i18n-translate.ts. ${Object.keys(coreDict).length} core strings. */\n(window.__CHEM_I18N_CHUNKS__=window.__CHEM_I18N_CHUNKS__||[]).push(${escJson(coreDict)});\n`,
);
for (const [section, dict] of Object.entries(sectionDicts)) {
  await Deno.writeTextFile(
    new URL(`public/i18n/en-${section}.js`, repo),
    `/* Generated from i18n/en.json and i18n/sources.json by tools/i18n-translate.ts. ${Object.keys(dict).length} ${section} strings. */\n(window.__CHEM_I18N_CHUNKS__=window.__CHEM_I18N_CHUNKS__||[]).push(${escJson(dict)});\n`,
  );
}
console.log(`public/i18n/en.js: ${Object.keys(filled).length} of ${Object.keys(en).length} strings translated; en-core.js: ${Object.keys(coreDict).length}; ${Object.keys(sectionDicts).length} section chunks`);
