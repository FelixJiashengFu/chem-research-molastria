/* Shared rendering helpers for the national and institutional views. */
(() => {
  "use strict";
  const params = new URLSearchParams(location.search);
  const html = document.documentElement;
  const en = html.lang === "en" || (!html.dataset.embed && params.get("lang") === "en");
  if (en) html.lang = "en";
  const L = (zh, eng) => en ? eng : zh;
  const root = document.body.dataset.school ? "../" : "./";
  const $ = sel => document.querySelector(sel);
  const all = sel => [...document.querySelectorAll(sel)];
  const esc = val => String(val ?? "").replace(/[&<>"']/g,
    ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  const norm = s => String(s || "").normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "")
    .replace(/[’'·“”’‐‑‒–—.?,:/_\-\s]+/gu, "").replace(/ø/g, "o").replace(/ł/g, "l");
  const num = n => Number(n || 0).toLocaleString("en-CA");
  const fids = ["26", "31", "16"];
  const fields = {
    26: L("数学", "Mathematics"), 31: L("物理", "Physics"),
    16: L("化学", "Chemistry"), other: L("跨学科补充", "Other fields"),
  };
  const groups = {
    university: L("大学及相关学院", "Universities & related colleges"),
    other: L("其他教育机构", "Other institutions"), north: L("北部学院", "Northern colleges"),
    external: L("境外院校在加项目", "International providers"),
  };
  const evidence = {
    DG: L("院系名录与资助", "Department & grant"),
    D: L("院系名录", "Department directory"),
    G: L("资助记录", "Grant record"), I: L("论文推断", "Publication inference"),
    A: L("论文署名", "Byline only"),
  };
  const quantum = {
    es: L("电子结构与量子化学方法", "Electronic structure and quantum chemistry"),
    ex: L("激发态、光谱与非绝热动力学", "Excited states, spectroscopy and nonadiabatic dynamics"),
    rd: L("反应动力学与速率理论", "Reaction dynamics and rate theory"),
    md: L("分子动力学与统计力学", "Molecular dynamics and statistical mechanics"),
    mat: L("计算材料与密度泛函", "Computational materials and density functional theory"),
    ml: L("机器学习与数据驱动化学", "Machine learning and data-driven chemistry"),
  };
  const pNames = {
    AB: ["阿尔伯塔省", "Alberta"], BC: ["不列颠哥伦比亚省", "British Columbia"],
    MB: ["曼尼托巴省", "Manitoba"], NB: ["新不伦瑞克省", "New Brunswick"],
    NL: ["纽芬兰与拉布拉多省", "Newfoundland and Labrador"], NS: ["新斯科舍省", "Nova Scotia"],
    ON: ["安大略省", "Ontario"], PE: ["爱德华王子岛省", "Prince Edward Island"],
    QC: ["魁北克省", "Québec"], SK: ["萨斯喀彻温省", "Saskatchewan"],
    NT: ["西北地区", "Northwest Territories"], NU: ["努纳武特地区", "Nunavut"], YT: ["育空地区", "Yukon"],
  };
  const prov = code => pNames[code]?.[en ? 1 : 0] || code;
  const label = s => en ? s.name : s.zh;
  const condition = s => s.papers ? (s.people ? L("研究网络", "Profiles & works") : L("论文网络", "Works & topics")) :
    s.people ? L("院系列名", "Directory profiles") : L("院校资料", "Institution info");
  const url = (slug, values = {}) => {
    const query = new URLSearchParams();
    if (en && !html.dataset.embed) query.set("lang", "en");
    Object.entries(values).forEach(([k, v]) => { if (v != null && v !== "") query.set(k, v); });
    return root + (slug ? encodeURIComponent(slug) + "/" : "") + (query.size ? "?" + query : "");
  };
  function external(href, name, extra = "") {
    if (!/^https?:\/\//i.test(href || "")) return "";
    return `<a class="out ${extra}" target="_blank" rel="noopener noreferrer" href="${esc(href)}">${esc(name)}<span aria-hidden="true"> ↗</span></a>`;
  }
  const OA = id => "https://openalex.org/" + encodeURIComponent(id);
  const doi = value => value ? "https://doi.org/" + value.split("/").map(encodeURIComponent).join("/") : "";
  const icon = key => {
    const p = {
      search: '<circle cx="10.5" cy="10.5" r="6.4"/><path d="m15.5 15.5 5 5"/>',
      down: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',
      arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
      fit: '<path d="M3 9V3h6M15 3h6v6m0 6v6h-6m-6 0H3v-6"/>',
      target: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
      close: '<path d="m5 5 14 14M5 19 19 5"/>',
      pin: '<path d="M19 10c0 5.5-7 11-7 11s-7-5.5-7-11a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.4"/>',
      list: '<path d="M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1"/>',
      full: '<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M7 17 17 7m-6 0h6v6"/>',
      leaf: '<path fill="currentColor" stroke="none" d="m12 1 2.45 4.55 2.75-1.4-1.1 7 3.1-3.3.65 2.1 3.25-.6-1.15 3.3 1.35.7-5.85 4.55.5 2.1-5.42-.9.23 4.2h-1.5l.23-4.2-5.42.9.5-2.1-5.85-4.55 1.35-.7L.9 9.35l3.25.6.65-2.1 3.1 3.3-1.1-7 2.75 1.4Z"/>',
    };
    return `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p[key] || ""}</svg>`;
  };
  const pill = f => `<span class="subject f${esc(f)}"><i></i>${fields[f] || fields.other}</span>`;
  const tiny = (text, type = "") => `<span class="badge ${type}">${esc(text)}</span>`;
  const pills = fs => fs.map(pill).join("");
  const segmented = (list, active, attr) => list.map(([k, text]) =>
    `<button type="button" data-${attr}="${esc(k)}" aria-pressed="${active === k}">${esc(text)}</button>`).join("");
  const options = (list, val) => list.map(([v, text]) =>
    `<option value="${esc(v)}"${v === val ? " selected" : ""}>${esc(text)}</option>`).join("");
  function updateQuery(values) {
    const loc = new URL(location.href);
    for (const [k, val] of Object.entries(values)) {
      if (val == null || val === "") loc.searchParams.delete(k);
      else loc.searchParams.set(k, val);
    }
    history.replaceState({}, "", loc);
    const languageLink = $(".atlas-top .lang");
    if (languageLink) {
      if (en) loc.searchParams.delete("lang"); else loc.searchParams.set("lang","en");
      languageLink.href = loc.href;
    }
  }
  async function load(name) {
    const res = await fetch(name);
    if (!res.ok) throw new Error(name + " (HTTP " + res.status + ")");
    return res.json();
  }
  function fail(error, node = $("#content")) {
    console.error(error);
    node.innerHTML = `<div class="empty"><h2>${L("暂时无法读取资料", "Data unavailable")}</h2><p>${esc(error.message)}</p>
      <a href="${esc(location.href)}">${L("重新加载", "Try again")}</a> · <a href="${root}data/canada.zip">${L("下载数据", "Download the data")}</a></div>`;
  }
  function csv(name, header, rows) {
    const cell = v => {
      const txt = String(v ?? "");
      return '"' + (/^\s*[-=+@]/.test(txt) ? "'" : "") + txt.replace(/"/g, '""') + '"';
    };
    const text = [header, ...rows].map(row => row.map(cell).join(",")).join("\r\n");
    const href = URL.createObjectURL(new Blob(["\ufeff", text], {type: "text/csv;charset=utf-8;"}));
    const a = document.createElement("a");
    a.href = href; a.download = name + ".csv"; a.click();
    setTimeout(() => URL.revokeObjectURL(href), 3000);
  }
  const pager = (n, page, size) => {
    if (n <= size) return "";
    const pages = Math.ceil(n / size);
    return `<div class="pager"><button type="button" data-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>← ${L("上一页", "Previous")}</button>
      <span>${page} / ${pages}</span><button type="button" data-page="${page + 1}" ${page >= pages ? "disabled" : ""}>${L("下一页", "Next")} →</button></div>`;
  };
  const language = () => {
    if (html.dataset.embed) return "";
    const href = new URL(location.href);
    if (en) href.searchParams.delete("lang");
    else href.searchParams.set("lang", "en");
    return `<a class="lang" href="${esc(href)}" hreflang="${en ? "zh-CN" : "en"}">${L("EN", "中文")}</a>`;
  };
  const stats = arr => `<div class="counters">${arr.map(([n, title]) =>
    `<div><strong>${esc(n)}</strong><span>${esc(title)}</span></div>`).join("")}</div>`;
  const sources = {
    members: "https://univcan.ca/about-universities-canada/our-members/",
    directory: "https://www.cicic.ca/869/do_an_advanced_search_in_the_directory_of_educational_institutions_in_canada.canada?t=1",
    nserc: "https://open.canada.ca/data/en/dataset/c1b0f627-8c29-427c-ab73-33968ad9176e",
    works: "https://help.openalex.org/data/authorships/",
    geo: "https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-1-states-provinces/",
    repo: "https://github.com/FelixJiashengFu/university-science-research-network/tree/main/canada",
  };
  const footer = () => `<footer class="foot"><span>${L("加拿大高校数理化研究网络", "Canadian science networks")} · 2026-12-26</span>
    <div>${external(sources.repo, L("数据与方法", "Data & methods"))}<a href="${root}data/canada.zip" download>${icon("down")}${L("下载全国数据", "Download national data")}</a></div></footer>`;
  const motion = matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
  function zoomControls(prefix) {
    return `<div class="zoom"><button type="button" id="${prefix}-in" aria-label="${L("放大","Zoom in")}">+</button>
      <button type="button" id="${prefix}-out" aria-label="${L("缩小","Zoom out")}">−</button>
      <button type="button" id="${prefix}-fit" title="${L("还原视图","Reset view")}" aria-label="${L("还原视图","Reset view")}">${icon("fit")}</button></div>`;
  }
  window.CA = { quantum, L, $, all, icon, en, num, esc, norm, label, condition, root, params, fids, fields, groups,
    evidence, pNames, prov, url, external, OA, doi, pill, tiny, pills, segmented, options, updateQuery,
    load, fail, csv, pager, language, stats, sources, footer, motion, zoomControls };
})();
