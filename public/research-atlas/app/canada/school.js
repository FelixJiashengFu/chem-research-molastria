/* School detail entry point. Data never depends on the reader's API credentials. */
(async () => {
  "use strict";
  const { $, all, L, en, esc, num, label, prov, url, external, icon, fields, fids, segmented, options, tiny,
    params, stats, language, footer, zoomControls, sources, groups, networkNames, updateQuery, motion }=CA;
  const slug=document.body.dataset.school;
  const [data,detail]=await Promise.all([CA.load("../data/index.json"),CA.load("profile.json")]);
  const {schools}=data;
  const school=schools[slug], s=school;
  const {people,networks,topics,orgs}=detail;
  const back=url("",{focus:school.xy?slug:""});
  const directory=url("",{province:s.province})+"#directory";
  let worksPromise=null;
  function links(){
    const list=[external(s.home,L("学校官网","Website")),external(s.research,L("科研入口","Research"))].filter(Boolean);
    if(s.legacy)list.push(`<a href="../../${s.slug}/">${L("原版校级图谱","Original network")} →</a>`);
    return list.join("");
  }
  function sourcesCard(){
    const unique = new Map();
    for(const [u,fs] of detail.departments){
      const item=new URL(u);
      for(const key of [...item.searchParams.keys()]){
        if(/page/i.test(key))item.searchParams.delete(key);
      }
      const ref=item.href;
      if(!unique.has(ref))unique.set(ref,{link:u,fs:new Set()});
      fs.forEach(f=>unique.get(ref).fs.add(f));
    }
    const depts=[...unique.values()].map((r,i)=>{
      const nm=[...r.fs].map(f=>fields[f]).join(" / ");
      const direct = Object.values(people).filter(p=>p.sources.includes(r.link));
      return external(r.link,direct.length===1&&direct[0].url===r.link ?
        `${nm} · ${direct[0].name}` : `${nm} · ${new URL(r.link).hostname.replace(/^www\./,"")}`);
    });
    const rawLinks=s.directory.map(r=>`<div class="source-row"><div>
      ${external(r.url,r.name)} <span class="tag-id">CICIC ${esc(r.id)}</span>
      <small>${esc([r.city,prov(r.province)].filter(Boolean).join(" · "))}</small></div>
      <div class="links">${external(r.programs,L("课程与专业","Programs"))}${external(r.graduate,L("研究生项目","Graduate studies"))}</div></div>`);
    if(!rawLinks.length && s.source)rawLinks.push(`<div class="source-row">${external(s.source,L("院校与主管机构资料","Institutional reference"))}</div>`);
    const base=[s.member?external(sources.members,"Universities Canada"):"",
      s.oa?external(CA.OA(s.oa),"OpenAlex · "+s.oa):"",external(s.ror,"ROR"),
      s.grants?external(sources.nserc,L("NSERC 资助数据","NSERC awards")):""].filter(Boolean);
    return `<section id="sources" class="sources-card">
      <div class="section-row"><h2>${L("院校与资料来源","Institution & sources")}</h2>
        <a href="${url("")}#methods">${L("查看全国收录口径","Coverage & methods")} →</a></div>
      <div class="source-grid">
        <div><h3>${L("学校登记与项目","Listings & programs")}</h3>
        ${s.affiliation ? `<p class="note">${L("相关院校","Associated institution")} · ${esc(s.affiliation)}</p>` : ""}
        ${rawLinks.join("")}<div class="links indent">${base.join("")}</div></div>
        <div><h3>${depts.length?L("院系名录","Department directories"):L("收录说明","Coverage")}</h3>
        ${depts.length?`<div class="source-links">${depts.join("")}</div>`:""}
        <p class="note">${depts.length?L("名录含联合院系、教学和交叉聘任。未能可靠匹配的姓名保留名录入口，不分配论文。","Directories may include joint departments, teaching faculty and cross-appointments. Names without reliable matches retain directory links only."):
          s.papers?L("本校的公开记录按论文署名或资助项目整理。没有可核实名单时，不将全部署名作者称为教授。","Publications and grants supply the evidence here. Publication bylines alone do not identify professors."):
          L("当前快照未能匹配三科文献。课程设置、任职和招生情况请以学校最新公告为准。","No core works were matched in this snapshot. Consult the institution for current programs and appointments.")}</p>
        ${s.legacy?`<p class="note">${L("本页使用全国统一口径。原版图谱保留原名单、专题网络及不同的论文时间范围。","This standardized view is separate from the earlier roster, specialist networks and publication window.")}</p>`:""}
        <p class="note">${L("数据快照","Snapshot")} · ${data.snapshot}</p></div>
      </div>
    </section>`;
  }
  const related=()=>`<section class="related"><div class="section-row"><h2>${L("附近的研究网络","Explore other research networks")}</h2>
    <a href="${directory}">${esc(prov(s.province))} →</a></div>
    ${Object.values(schools).filter(t=>t.core && t.slug!==s.slug).sort((a,b)=>{
      const distance=t=>s.xy&&t.xy?Math.hypot((t.xy[0]-s.xy[0])*.65,t.xy[1]-s.xy[1]):1000;
      return Number(b.province===s.province)-Number(a.province===s.province) || distance(a)-distance(b) || b.core-a.core;
    }).slice(0,5).map(t=>`<a class="neighbor" href="${url(t.slug)}"><b>${esc(label(t))}</b>
      <span>${esc(t.city)} · ${t.province}</span><i>${num(t.core)} ${L("篇文献","works")} →</i></a>`).join("")}
    </section>`;
  const available=networks.length>0;
  const heading=`<header class="mast school-head">
    <div class="atlas-top"><a class="back" href="${back}">← ${L("加拿大高校研究网络","Canadian research networks")}</a>
    <div class="links">${language()}<a href="#sources">${L("资料来源","Sources")}</a>
    <a class="download" href="../data/canada.zip" download>${icon("down")} ${L("全国数据","Dataset")}</a></div></div>
    <div class="title-row"><div>
      <div class="kicker">${icon("leaf")} ${esc(s.province)} <i></i> ${esc(prov(s.province))} <span class="city">${esc(s.city)}</span></div>
      <h1>${esc(label(s))}</h1><p class="subhead">${esc(en ? groups[s.group] : s.name)}
      ${s.member?tiny("Universities Canada","profiles"):tiny(groups[s.group])}</p>
    </div><div class="links green">${links()}</div></div>
    ${available?stats([[num(s.people),L("研究档案","Profiles")],[num(s.core),L("三科主分类文献","Core works")],
      [num(s.extra),L("跨学科补充","Other fields")],[num(s.grants),L("资助项目","Projects")],
      [num(s.partnerships),L("合著院校","Partner schools")]]):""}
  </header>`;
  const alt=s.group==="external"?L("仅列出在加拿大的授权项目，不将境外母校的全球成果计入。","Only the Canadian offering is included. Publications of the foreign home institution are excluded."):
    s.group==="north"?L("本条收录北部地区的学院及其科研入口，单列于大学统计之外。","This northern college has a separate listing outside the university count."):
    L("这里保留可查的院校资料。未匹配到研究记录的原因可能包括学校类型、署名方式、学科分类或数据库覆盖。","Institutional sources are available here. The institution type, affiliations, subject labels and database coverage can all affect matching.");
  document.title=label(s)+" · "+L("加拿大数理化研究网络","Canadian science networks");
  const board=`<section class="workspace panel" id="workspace" aria-label="${L("校内网络","Research graph")}">
    <div class="viz">
      <div class="panel-head"><div><h2>${L("研究网络","Network")}</h2>
        <span class="note" id="net-count"></span></div>
        <select id="network" aria-label="${L("网络视图","Graph view")}">${options(networks.map(k=>[k,networkNames[k]]),"main")}</select></div>
      <div class="view-shortcuts"><div id="quick-nets" class="segments"></div>
        <div class="links"><button type="button" id="net-export" class="plain" title="${L("导出当前网络连线","Download current links")}">${icon("down")}CSV</button>
        <button type="button" id="net-full" class="plain" aria-pressed="false" aria-label="${L("展开网络","Expand network")}">${icon("full")}</button></div></div>
      <div id="graph-board">
        <svg id="net" viewBox="0 0 780 494" class="net-svg" aria-label="${L("研究关系图。可用左右方向键切换节点，回车查看，也可通过下方列表查找。","Use left and right arrows to move between nodes and Enter to inspect one, or browse the lists below.")}"></svg>
        ${zoomControls("net")}<div class="tip" id="network-tip" hidden></div>
      </div>
      <div class="plot-key" id="net-legend"></div><p id="net-caption" class="note"></p>
    </div>
    <aside class="inspector" id="panel">
      <label class="searchbox">${icon("search")}<input id="lookup" type="search" aria-label="${L("查找人物或图中节点","Find people or nodes")}" placeholder="${L("查找研究人员或节点","Find people or nodes")}"></label>
      <div class="inspector-inner" id="info"></div>
    </aside>
  </section>`;
  const ac=detail.people && Object.values(detail.people);
  const noNet=`<section class="source-intro panel">
    <div class="kicker">${L("院校资料","Institution details")}</div>
    <h2>${L("本次未匹配到数理化论文","No core works matched")}</h2>
    <p>${alt}</p>${ac?.length ? `<p>${L("可查阅的院系列名","Department listings")} · ${ac.map(p=>external(p.url||p.sources[0],p.name)).join(" · ")}</p>` : ""}
    <a class="soft" href="${directory}">${L("查看同省区院校","Browse this region")} ${icon("arrow")}</a>
    </section>`;
  $("#content").innerHTML=heading+(available?`<p class="wait" id="loading" role="status">${L("正在载入论文与作者署名…","Loading works and bylines…")}</p>
    ${board}<section id="catalog" class="directory"></section>`:noNet)+sourcesCard()+(!available?related():"")+footer();
  if(!available)return;
  const model={
    school,schools,detail,
    works:s.papers?null:[],
    worksLoaded:!s.papers,
    ensureWorks(){
      if(model.worksLoaded)return Promise.resolve(model.works);
      if(!worksPromise){
        worksPromise=CA.load("papers.json").then(rows=>{
          model.works=rows;
          model.worksLoaded=true;
          return rows;
        },err=>{
          worksPromise=null;
          throw err;
        });
      }
      return worksPromise;
    },
    localName:id=>people[id]?.name||detail.bylines[id]||L("未消歧作者","Unresolved author"),
  };
  const tabs=CA.catalog(model,onPick);
  const inspector=CA.inspector(model,onPick,tabs);
  const graph=CA.graph(model,onPick,verts=>inspector.nodes(verts));
  $("#loading").remove();
  let view=networks.includes(params.get("view"))?params.get("view"):networks[0];
  function onPick(node,fromSearch=false){
    if(!node)return;
    graph.select(node.id,true);
    inspector.show(node);
    updateQuery({person:["person","byline"].includes(node.type)?node.id:"",item:["person","byline"].includes(node.type)?"":node.id});
    if(fromSearch)$("#lookup").value="";
    if ($("#panel").getBoundingClientRect().top > innerHeight-130 || $("#panel").getBoundingClientRect().bottom<130)
      $("#panel").scrollIntoView({block:"start",behavior:motion});
  }
  function renderNet(reset=true){
    $("#network").value=view;
    const quick=["main","26","31","16","coauthor","companies"].filter(k=>networks.includes(k));
    $("#quick-nets").innerHTML=segmented(quick.map(k=>[k,k==="main"?L("主网","Main"):k==="companies"?L("产业","Industry"):k==="coauthor"?L("合著","Coauthors"):fields[k]]),view,"net");
    graph.paint(view);
    inspector.nodes(graph.nodes());
    if(reset){graph.select("");inspector.home();$("#lookup").value="";updateQuery({view:view==="main"?"":view,person:"",item:""});}
  }
  $("#network").onchange=e=>{view=e.target.value;renderNet();};
  $("#quick-nets").onclick=e=>{const b=e.target.closest("[data-net]");if(b){view=b.dataset.net;renderNet();}};
  $("#net-export").onclick=graph.download;
  function expand(on){
    $("#workspace").classList.toggle("wideview",on);
    $("#net-full").setAttribute("aria-pressed",on);
    $("#net-full").innerHTML=icon(on?"close":"full");
    $("#net-full").setAttribute("aria-label",on?L("收起网络","Collapse network"):L("展开网络","Expand network"));
    document.body.classList.toggle("net-open",on);
  }
  $("#net-full").onclick=()=>expand(!$("#workspace").classList.contains("wideview"));
  document.addEventListener("keydown",e=>{if(e.key==="Escape")expand(false);});
  $("#lookup").oninput=e=>inspector.results(e.target.value);
  $("#info").addEventListener("click",e=>{
    const b=e.target.closest("[data-home]");
    if(b){graph.select("");inspector.home();$("#lookup").value="";updateQuery({person:"",item:""});}
  });
  renderNet(false);
  inspector.home();
  const id=params.get("person")||params.get("item");
  if(id){
    const chosen=inspector.identify(id);
    if(chosen)onPick(chosen);
    else if(s.papers&&!model.worksLoaded){
      inspector.loadItem(id,resolved=>{if(resolved)onPick(resolved);else inspector.home();});
    }
  }
  if(["#catalog","#sources","#workspace"].includes(location.hash))$(location.hash).scrollIntoView({block:"start"});
})().catch(e=>CA.fail(e));
