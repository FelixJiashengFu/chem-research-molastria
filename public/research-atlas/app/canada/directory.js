/* Canada directory: one national corpus, with separate scopes for names and topics. */
(async () => {
  "use strict";
  const { $, all, en, L, esc, num, norm, label, fids, fields, condition, evidence, groups,
    params, pNames, prov, url, external, segmented, options, pills, icon, tiny, pager, stats,
    sources, updateQuery, language, footer, zoomControls, motion } = CA;
  const pageSize = 24;
  const get = (key, values, def = "") => values.includes(params.get(key)) ? params.get(key) : def;
  const [data, geo] = await Promise.all([CA.load("data/index.json"), CA.load("data/provinces.json")]);
  const {schools,totals} = data;
  const values = Object.values(schools);
  let query = params.get("q") || "";
  let mode = get("mode", ["schools","people","works"], "schools");
  let region = get("province", Object.keys(pNames));
  let subject = get("field", fids);
  let scope = get("scope", ["new","members","active","university","other","north","external","all"], "all");
  let proof = get("evidence", ["D","G","I","DG","quantum"]);
  let sort = get("sort", ["papers","name","people","grants","province"], "papers");
  let page = Math.max(1, parseInt(params.get("page"), 10) || 1);
  let focus = schools[params.get("focus")]?.xy ? params.get("focus") : "ucalgary";
  let scholars, downloading, last = [], version = 0, wait = 0;
  let worksKey = "", worksTotal = 0, worksComplete = false;
  let year = get("year", data.years.map(String));
  let paperSort=get("order",["newest","oldest","cited"],"newest");
  const currentWorksKey=()=>JSON.stringify([year,region,subject,scope,query,paperSort]);
  const generic = L("全部学科","All subjects");
  const fieldMenu = [["",generic],...fids.map(f=>[f,fields[f]])];
  const typeMenu = [
    ["all", L("全部院校与项目", "All entries")],
    ["new",L("本次新增院校","New institutions")+" · "+(totals.university-totals.legacy)],["university", groups.university],
    ["members", L("成员院校", "Universities Canada") + " · " + totals.members],
    ["active", L("有论文记录", "With publications")],["north", groups.north],
    ["other", groups.other],["external", groups.external],
  ];
  const title = L("加拿大高校数理化研究网络","Canadian university science networks");
  const tableTitle = L("全国检索","Search Canada");
  const sortMenu = [["papers",L("按论文数","Works")],["people",L("按档案数","Profiles")],
    ["grants",L("按资助项目数","Projects")],["name",L("按名称 A–Z","Name A–Z")],["province",L("按省区","Region")]];
  document.title = title + " · Research Atlas";
  const origin = values.filter(s => s.group==="university");
  const one = origin.filter(s=>s.core).length;
  const standalone = s => s && s.group === "university";
  const inScope = s => scope==="all" || (scope==="members" ? s.member :
    scope==="active" ? s.core>0 : scope==="new" ? standalone(s)&&!s.legacy : scope===s.group);
  $("#content").innerHTML = `
    <header class="mast home-head">
      <div class="atlas-top"><a class="back" href="../schools/">← ${L("大学研究网络","University networks")}</a><div class="links">
        ${language()}<a href="#methods" id="how">${L("收录口径","Coverage")}</a>
        <a class="download" href="data/canada.zip" download>${icon("down")}${L("下载数据","Download")}</a></div></div>
      <div class="title-row"><div><div class="kicker">${icon("leaf")} CANADA <i></i> RESEARCH ATLAS</div>
        <h1>${title}</h1></div><a href="#directory" class="primary search-jump">${icon("search")}${L("找学校、研究人员或课题","Find schools, researchers or topics")}</a>
      </div>
      ${stats([
        [num(totals.university),L("大学及相关学院", "Universities & related colleges")],
        [num(totals.profiles),L("校内研究档案", "Institutional profiles")],
        [num(totals.core),L("三科主分类文献", "Works in the three fields")],
        [num(totals.grants),L("NSERC 资助项目", "NSERC projects")],
        [num(totals.pairs),L("有合著的院校组合", "Institution pairs")],
      ])}
    </header>
    <section class="map-box panel" aria-labelledby="map-heading">
      <div class="map-body">
        <div class="panel-head"><div><h2 id="map-heading">${L("跨校合著地图","Inter-university coauthorship")}</h2>
          <span class="note">2019 – 2026</span></div>
          <div class="segments" id="map-fields">${segmented(fieldMenu,subject,"subject")}</div></div>
        <div id="geo-board"><svg id="map" role="img" aria-label="${L("选择地图上的学校，或使用下方院校目录的定位按钮。","Choose a point, or use a locate button in the directory below.")}" viewBox="0 0 800 475"></svg>
          ${zoomControls("map")}<div class="tip" id="map-tip" hidden></div>
        </div>
        <div class="plot-key"><span><i class="mark active"></i>${L("所选院校","Selected")}</span>
          <span><i class="mark linked"></i>${L("合著院校","Coauthoring")}</span>
          <span><i class="mark subdued"></i>${L("其他位置","Other locations")}</span>
          <span>${L("线越粗，共同署名的论文越多。","Thicker lines mean more shared works.")}</span></div>
      </div>
      <aside id="map-card" aria-live="polite" class="map-card"></aside>
    </section>
    <section id="directory" class="directory" aria-labelledby="find-heading">
      <div class="section-row">
        <h2 id="find-heading">${tableTitle}</h2><div id="mode" class="segments plus">
          ${segmented([["schools",L("院校","Institutions")],["people",L("研究人员","Researchers")],["works",L("文献","Works")]],mode,"mode")}</div>
      </div>
      <div class="tools">
        <label class="searchbox">${icon("search")}<input type="search" id="query" value="${esc(query)}"
          aria-label="${L("搜索学校名称、研究人员或研究主题","Find an institution, researcher or topic")}" autocomplete="off"></label>
        <select id="province" aria-label="${L("所在省区","Province or territory")}">${options([["",L("全部省区","All regions")],...Object.keys(pNames).map(k=>[k,k+" · "+prov(k)])],region)}</select>
        <select id="field" aria-label="${L("按学科筛选","Subject filter")}">${options(fieldMenu,subject)}</select>
        <select id="scope" aria-label="${L("院校范围","Scope")}">${options(typeMenu,scope)}</select>
        <select id="year" aria-label="${L("发表年份","Year")}">${options([["",L("全部年份","All years")],...data.years.slice().reverse().map(y=>[String(y),y])],year)}</select>
        <select id="proof" aria-label="${L("证据来源","Source")}">${options([["",L("全部来源","All sources")],["D",L("有院系列名","Department listing")],["G",L("有资助项目","Funded project")],["DG",evidence.DG],["I",evidence.I],["quantum",L("北美量化地图收录","N. America chemistry map")]],proof)}</select>
      </div>
      <div class="index-context"><button id="recent-only" type="button" aria-pressed="false">${L("只看新增的","Show only the")} ${totals.university-totals.legacy} ${L("所院校","new institutions")}</button><a href="#methods">${L("范围与数据说明","Scope and methods")}</a></div>
      <div class="table-meta">
        <div><b id="count" aria-live="polite"></b><button class="plain" id="reset" type="button">${L("清除筛选","Reset")}</button></div>
        <div><select id="sort" aria-label="${L("排序","Sort")}"></select>
        <button class="plain" type="button" id="export">${icon("down")}CSV</button></div>
      </div>
      <div id="list"></div>
    </section>
    <section id="methods" class="methods">
      <div class="kicker">DATA &amp; METHODS</div>
      <h2>${L("这些数字是怎么算的","How to read the numbers")}</h2>
      <div class="method-grid">
        <div><h3>${L("收录范围","Directory coverage")}</h3>
        <p>${L(`收齐 Universities Canada 的 ${totals.members} 所成员，并对照 CICIC“大学”检索的 ${totals.records} 条记录。合并同校的跨省登记和部分校区，保留附属学院及各条来源。${totals.university} 所大学及相关学院中，${one} 所有三科主分类文献。`,
          `All ${totals.members} Universities Canada members are included. The ${totals.records} CICIC results for universities include campuses, affiliated colleges and multiple provincial authorizations. Of the ${totals.university} universities and related colleges, ${one} have core works here.`)}</p>
        <p>${L(`另列其他教育机构、北部学院和境外在加项目，目录共 ${totals.entries} 项。没有匹配到论文的学校仍可查阅官网或登记资料。`,
          `The ${totals.entries} entries include separately labelled specialist schools, northern colleges and international providers. Missing publications here do not imply an absence of research.`)}</p>
        ${external(sources.members,"Universities Canada")} · ${external(sources.directory,"CICIC")}</div>
        <div><h3>${L("研究档案与资助","People & funding")}</h3>
        <p>${L(`档案按人和学校计数，跨校人员可能多次出现。院系名录可能包含教学岗和交叉聘任。资助记录反映获资助时的单位。另有 ${num(totals.evidence.I)} 份档案依据持续署名、作者顺序和最近机构等条件推断，未核实职称。`,
          `Profiles count people within institutions. A researcher can appear at multiple schools. Directories may include teaching or cross-appointed staff. Grants record affiliations at the time of funding. ${num(totals.evidence.I)} profiles are inferred from publication patterns and recent affiliations. Their titles have not been verified.`)}</p>
        <p>${L(`NSERC 2022–2025 财年共 ${num(totals.grantLinks)} 条项目与院校关联。按申请编号合并跨年拨款和跨校记录后，全国有 ${num(totals.grants)} 个项目。`,
          `Across fiscal years 2022–2025, ${num(totals.grantLinks)} NSERC project–institution records correspond to ${num(totals.grants)} distinct applications.`)}</p>
        ${external(sources.nserc,"NSERC")}</div>
        <div><h3>${L("论文与合作","Works & links")}</h3>
        <p>${L(`2019-01-01 至 ${data.through}，按 OpenAlex 主分类选取数学、物理与天文、化学的论文、综述、预印本及短文。另有 ${num(totals.extra)} 条其他学科的本校署名补充记录。全国按作品 ID 和 DOI 去重，各校分别计入。不同版本可能分开计数。`,
         `From 2019-01-01 to ${data.through}, the core covers articles, reviews, preprints and letters in mathematics, physics and astronomy, and chemistry by OpenAlex primary field. A separate ${num(totals.extra)} works extend named profiles to other fields. National totals deduplicate by work ID and DOI. Distinct versions can remain separate.`)}</p>
        <p>${L("地图按三科主分类统计。每条线都要求两校有不同的署名作者，排除作者列表达到 100 人的论文。点位是代表性位置。自动消歧和学科分类可能有误。","Map arcs use core works with distinct authors at two institutions and fewer than 100 listed authors. Locations are representative. Automatic name matching and topic classification can be imperfect.")}</p>
        ${external(sources.works,"OpenAlex")} · ${external(sources.geo,"Natural Earth")}</div>
      </div>
    </section>
    ${footer()}`;

  const map = CA.makeMap(geo, data, choose);
  function choose(slug, locate = false) {
    if (!schools[slug]?.xy) return;
    focus = slug;
    map.render(focus, subject, locate);
    updateQuery({ focus: focus === "ucalgary" ? "" : focus });
    all(".row-pick").forEach(node=>node.setAttribute("aria-pressed",node.dataset.locate===focus));
    if (locate) $(".map-box").scrollIntoView({block:"start",behavior:motion});
  }
  choose(focus);
  $("#map-card").addEventListener("click", event => {
    const btn = event.target.closest("button[data-pick]");
    if (btn) choose(btn.dataset.pick);
  });
  function schoolText(s) {
    return norm([s.name,s.zh,s.aliases,s.slug,s.city,s.province,...(pNames[s.province]||[]),s.affiliation,
      ...s.directory.flatMap(r => [r.name,r.city,r.province])].join(" "));
  }
  const texts = Object.fromEntries(values.map(s=>[s.slug,schoolText(s)]));
  const corpus=CA.publications(data,texts);
  function filters() {
    $("#year").hidden = mode!=="works";
    $("#year").value=year;
    $("#proof").hidden = mode !== "people";
    $("#query").placeholder = mode === "schools" ? L("输入校名、简称、旧名或城市","Name, acronym, former name or city") :
      mode==="works"?L("论文标题、DOI、院校或研究主题","Title, DOI, institution or topic"):
      L("姓名、院校、研究主题或资助课题","Name, institution, topic or project");
    $("#sort").innerHTML = mode==="works"? options([["newest",L("最新发表","Newest")],["oldest",L("最早发表","Oldest")],["cited",L("按被引数","Citations")]],paperSort):options(sortMenu.filter(([k])=>k!=="people"||mode==="schools"),sort);
    all("[data-mode]").forEach(b=>b.setAttribute("aria-pressed",b.dataset.mode===mode));
    all("[data-subject]").forEach(b=>b.setAttribute("aria-pressed",b.dataset.subject===subject));
    $("#province").value=region;
    $("#field").value=subject;
    $("#scope").value=scope;
    $("#recent-only").setAttribute("aria-pressed",scope==="new");
    $("#proof").value=proof;
  }
  const translations = {
    "计算化学":["computationalchemistry","densityfunctionaltheory","quantumchemistry"],
    "量子化学":["quantumchemistry","electronicstructure","densityfunctionaltheory","molecularelectronic"],
    "量子":["quantum"],"化学":["chemistry","chemical"],"催化":["catalysis","catalyst","catalytic"],
    "有机":["organic"],"无机":["inorganic"],"材料":["material"],"光谱":["spectroscop"],
    "分子":["molecular","molecule"],"核磁共振":["nmr","nuclearmagneticresonance"],"质谱":["massspectrom"],
    "电化学":["electrochemi"],"凝聚态":["condensedmatter"],"几何":["geometry","geometric"],
    "拓扑":["topolog"],"数论":["numbertheor"],"概率":["probabilit"],"统计":["statistic"],
    "偏微分方程":["partialdifferential"],"代数":["algebra"],"天文":["astronom","astrophys"],
    "粒子":["particle"],"宇宙":["cosmolog","universe"],"机器学习":["machinelearning"],
    "人工智能":["artificialintelligence"],"高分子":["polymer"],"光学":["optic"],"电池":["batter"],
  };
  async function getPeople() {
    if (!downloading) downloading = Promise.all([CA.load("data/search.json"),CA.load("data/topics.json")])
      .then(([rows,topics]) => rows.map(([k,id,name,fs,ev,n,tt,gr,campus,quantum]) => {
        const tags = tt.map(t=>topics[t]?.[0]).filter(Boolean);
        if (quantum) tags.unshift(CA.quantum[quantum]);
        const topicTerms = tt.map(t=>topics[t]?.[2] || "");
        return {school:schools[k],id,name,fs,ev,n,tags,gr,campus,quantum,
          text:norm([name,id,...tags,...topicTerms,...gr,campus,quantum?"computational chemistry 计算化学":""].join(" "))};
      }));
    return downloading;
  }
  const value = (s, col) => col==="papers" ? (subject ? s.fields[subject][0] : s.core) : s[col];
  function sortRows(a,b) {
    const aa=a.school || a, bb=b.school || b;
    const alphabet=(a.name || aa.name).localeCompare(b.name || bb.name,"en",{sensitivity:"base"});
    if (sort==="name") return alphabet;
    if (sort==="province") return aa.province.localeCompare(bb.province)||alphabet;
    if (a.school) return (sort==="grants" ? b.gr.length-a.gr.length : b.n-a.n) || alphabet;
    if (scope==="all" && standalone(aa)!==standalone(bb)) return standalone(aa) ? -1 : 1;
    return value(bb,sort)-value(aa,sort) || bb.core-aa.core || alphabet;
  }
  function fmtSchools(rows) {
    return `<div class="records inst-records">
      <div class="table-header"><span>${L("院校","Institution")}</span><span>${L("位置","Location")}</span>
      <span>${L("档案","Profiles")}</span><span>${subject?fields[subject]:L("三科文献","Core works")}</span><span>${L("项目","Grants")}</span><span>${L("收录内容","Coverage")}</span><span></span></div>
      ${rows.map(s=>`<article class="record" data-slug="${s.slug}">
        <div class="record-name"><a href="${url(s.slug)}">${esc(label(s))}</a>
          <small>${esc(en ? groups[s.group] : s.name)}</small></div>
        <div class="record-place"><b>${s.province}</b> ${esc(s.city||prov(s.province))}</div>
        <span class="metric" data-unit="${L("档案","profiles")}">${s.people?num(s.people):"–"}</span>
        <span class="metric" data-unit="${L("文献","works")}">${s.core?num(subject?s.fields[subject][0]:s.core):"–"}</span>
        <span class="metric" data-unit="${L("项目","grants")}">${s.grants?num(s.grants):"–"}</span>
        <div class="status">${tiny(condition(s),s.status)}</div>
        ${s.xy?`<button type="button" class="row-pick" data-locate="${s.slug}" aria-pressed="${s.slug===focus}" title="${L("在地图上定位","Locate on map")}" aria-label="${esc(label(s))} · ${L("在地图上定位","Locate on map")}">${icon("target")}</button>`:"<span></span>"}
      </article>`).join("")}</div>`;
  }
  function fmtPeople(rows, terms) {
    return `<div class="records researcher-records">${rows.map(p=>{
      const lead=[...p.tags,...p.gr].find(s=>terms.some(q=>norm(s).includes(q))) || p.tags[0] || p.gr[0];
      return `<article class="record"><div class="record-name">
        <a href="${url(p.school.slug,{person:p.id})}">${esc(p.name)}</a>
        <small>${esc(label(p.school))} ${esc(p.campus)}</small></div>
        <div class="field-pills">${pills(p.fs)}</div>
        <div class="theme-text">${esc(lead || L("见院系名录","See department directory"))}</div>
        <div class="status">${tiny(evidence[p.ev])}</div>
        <span class="metric" data-unit="${L("文献","works")}">${num(p.n)}</span></article>`;
    }).join("")}</div>`;
  }
  function renderPage(terms) {
    const total=mode==="works"?worksTotal:last.length;
    page=Math.max(1,Math.min(page,Math.ceil(total/pageSize)));
    const rows=last.slice((page-1)*pageSize,page*pageSize);
    $("#count").textContent=mode==="schools" ?
      L(`${num(last.length)} 条院校资料 · ${num(last.filter(s=>s.core).length)} 项含文献`,`${num(last.length)} entries · ${num(last.filter(s=>s.core).length)} with works`) :
      mode==="works"?L(`${num(total)} 篇文献`,`${num(total)} works`):
      L(`${num(last.length)} 份校内档案`,`${num(last.length)} institutional profiles`);
    $("#list").innerHTML=total?(mode==="schools"?fmtSchools(rows):mode==="works"?corpus.format(rows,region,inScope):fmtPeople(rows,terms))+pager(total,page,pageSize):
      `<div class="empty"><b>${L("没有符合条件的结果","No matching entries")}</b><p>${L("可放宽省区或学科限制，也可以试试原文校名和英文研究方向。","Try a different region, subject or spelling.")}</p>
      <button class="soft" data-alternate>${mode==="schools"?L("改查研究人员","Search researchers"):L("改查院校","Search institutions")}</button> <button class="soft" data-clear>${L("清除筛选","Clear filters")}</button></div>`;
    $("#export").disabled=!total;
    updateQuery({q:query,mode:mode==="schools"?"":mode,year:mode==="works"?year:"",order:mode==="works"&&paperSort!=="newest"?paperSort:"",province:region,field:subject,sort:sort==="papers"?"":sort,
      page:page===1?"":page,scope:scope!=="all"?scope:"",evidence:mode==="people"?proof:""});
  }
  async function render() {
    const seq=++version;
    filters();
    if (mode==="people" && !scholars) {
      $("#list").innerHTML=`<div class="wait" role="status">${L("正在读取研究人员和课题…","Loading profiles and topics…")}</div>`;
      $("#export").disabled=true;
      try { scholars=await getPeople(); }
      catch(e){ downloading=null; if(mode==="people") CA.fail(e,$("#list")); return; }
      if (seq!==version) return;
    }
    const q=norm(query);
    const terms=q?[q,...(translations[query.trim()]||[])]:[];
    const geoOk = s => !region || s.province===region;
    const matchText = text => !q || terms.some(t=>text.includes(t));
    if (mode==="schools") {
      worksKey=""; worksTotal=0; worksComplete=false;
      last=values.filter(s=>geoOk(s) && (!subject || s.fields[subject].some(Boolean)) &&
        inScope(s) &&
        matchText(texts[s.slug]));
    } else if(mode==="works"){
      const key=currentWorksKey();
      const knownTotal=!year&&!region&&scope==="all"&&!terms.length
        ?(subject?totals.fields?.[subject]:totals.papers):null;
      const progressive=knownTotal!=null&&paperSort!=="cited";
      if(progressive) page=Math.max(1,Math.min(page,Math.ceil(knownTotal/pageSize)));
      const need=page*pageSize;
      if(key!==worksKey||(!worksComplete&&last.length<need)){
        $("#export").disabled=true;
        $("#count").textContent=L("正在检索文献…","Searching works…");
        $("#list").innerHTML='<div class="wait" role="status">'+L("正在读取文献索引…","Loading publication index…")+'</div>';
        try {
          const result=await corpus.find(progressive
            ?{year,region,field:subject,terms,sort:paperSort,inScope,limit:need}
            :{year,region,field:subject,terms,sort:paperSort,inScope});
          if(seq!==version)return;
          last=result;
          worksKey=key;
          worksTotal=progressive?knownTotal:result.length;
          worksComplete=!progressive||result.length>=knownTotal;
        } catch(e) {
          if(seq===version){ worksKey=""; worksTotal=0; worksComplete=false; CA.fail(e,$("#list")); }
          return;
        }
      }
    } else {
      worksKey=""; worksTotal=0; worksComplete=false;
      last=scholars.filter(p=>geoOk(p.school) && inScope(p.school) && (!subject||p.fs.includes(subject)) &&
        (!proof||(proof==="quantum"?p.quantum:p.ev.includes(proof))) && (matchText(p.text)||matchText(texts[p.school.slug])));
    }
    if(mode!=="works")last.sort(sortRows);
    renderPage(terms);
  }
  function change() {clearTimeout(wait);page=1; render();}
  function setSubject(f){subject=f; map.render(focus,subject);change();}
  function reset(){
    year="";paperSort="newest";query=""; $("#query").value=""; region=proof=subject=""; scope="all"; sort="papers"; setSubject("");
  }
  $("#mode").onclick=e=>{
    const v=e.target.closest("[data-mode]")?.dataset.mode;
    if(!v||v===mode)return;
    mode=v; if (sort==="people") sort="papers";
    change();
  };
  $("#map-fields").onclick=e=>{
    const b=e.target.closest("[data-subject]"); if(b)setSubject(b.dataset.subject);
  };
  $("#query").oninput=e=>{
    query=e.target.value;
    if(mode!=="works"){change();return;}
    clearTimeout(wait); ++version; $("#export").disabled=true;
    wait=setTimeout(change,180);
  };
  $("#year").onchange=e=>{year=e.target.value;change();};
  $("#field").onchange=e=>setSubject(e.target.value);
  $("#province").onchange=e=>{region=e.target.value;change();};
  $("#scope").onchange=e=>{scope=e.target.value;change();};
  $("#recent-only").onclick=()=>{scope=scope==="new"?"all":"new";change();};
  $("#proof").onchange=e=>{proof=e.target.value;change();};
  $("#sort").onchange=e=>{if(mode==="works")paperSort=e.target.value;else sort=e.target.value;change();};
  $("#reset").onclick=reset;
  $("#list").onclick=e=>{
    const b=e.target.closest("button");if(!b)return;
    if(b.dataset.locate)choose(b.dataset.locate,true);
    if(b.dataset.page){
      page=Number(b.dataset.page);
      if(mode==="works"&&currentWorksKey()===worksKey&&(worksComplete||last.length>=page*pageSize)){
        renderPage([]);
      } else {
        render();
      }
      $("#directory").scrollIntoView({block:"start",behavior:motion});
    }
    if(b.hasAttribute("data-alternate")){mode=mode==="schools"?"people":"schools";sort="papers";change();}
    if(b.hasAttribute("data-clear"))reset();
  };
  $("#export").onclick=async()=>{
    if(mode==="schools")CA.csv("canada-institutions",["name","zh","region","city","group","profiles","core","extended","grants","homepage","atlas"],
      last.map(s=>[s.name,s.zh,s.province,s.city,s.group,s.people,s.core,s.extra,s.grants,s.home,new URL(url(s.slug),location).href]));
    else if(mode==="works"){
      if(worksComplete&&currentWorksKey()===worksKey){corpus.download(last);return;}
      const seq=version, key=currentWorksKey();
      const q=norm(query), terms=q?[q,...(translations[query.trim()]||[])]:[];
      $("#export").disabled=true;
      try {
        const allRows=await corpus.find({year,region,field:subject,terms,sort:paperSort,inScope});
        if(seq!==version||mode!=="works"||currentWorksKey()!==key)return;
        last=allRows; worksKey=key; worksTotal=allRows.length; worksComplete=true;
        $("#export").disabled=!last.length;
        corpus.download(last);
      } catch(e) {
        if(seq===version) CA.fail(e,$("#list"));
      }
    }
    else CA.csv("canada-profiles",["name","institution","fields","evidence","works","topics","projects","profile"],
      last.map(p=>[p.name,p.school.name,p.fs.join("|"),p.ev,p.n,p.tags.join("|"),p.gr.join("|"),new URL(url(p.school.slug,{person:p.id}),location).href]));
  };
  $(".search-jump").onclick=()=>requestAnimationFrame(()=>$("#query").focus({preventScroll:true}));
  await render();
  if (location.hash==="#directory"||location.hash==="#methods") $(location.hash).scrollIntoView({block:"start"});
})().catch(e=>CA.fail(e));
