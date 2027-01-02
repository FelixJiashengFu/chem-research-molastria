/* Filterable records below a school graph. Keep the paper ID intact on every route. */
(() => {
  "use strict";
  const { L, $, all, fids, fields, esc, norm, num, evidence, icon, pills, tiny, segmented, options,
    pager, csv, pubLinks, projectLink, motion, params, updateQuery, label, url, external, OA, doi }=CA;
  function catalog(model,onPick){
    const {school,schools,detail,localName}=model;
    const {people,topics,orgs}=detail;
    const core=w=>fids.includes(topics[w[7]]?.[3]) ? topics[w[7]][3] : "other";
    const orgEvidence=(w,id)=>Object.hasOwn(w[11],id) && (w[9].length>1 || w[11][id]!==w[9][0]);
    const getWorks=()=>model.works||[];
    const buildPapers=list=>list.map(w=>({w,id:w[0],name:w[2],f:core(w),n:w[4]}));
    function forNode(node){
      const {id,type}=node;
      const works=getWorks();
      if(type==="pair"){
        const [team,a,b,f]=id.split("_");
        return works.filter(w=>w[9].includes(a)&&w[9].includes(b)&&
          (w[8]>=100)===(team==="large")&&(!f||core(w)===f));
      }
      if(type==="school")return works.filter(w=>w[10].includes(id));
      if(type==="topic")return works.filter(w=>w[7]===id);
      if(type==="org")return works.filter(w=>orgEvidence(w,id));
      if(type==="paper")return works.filter(w=>w[0]===id);
      return works.filter(w=>w[9].includes(id));
    }
    function profileTerms(p){
      return norm([p.name,p.campus,p.evidence,...p.topics.map(([k])=>topics[k][0]),...p.grants.map(g=>g[1])].join(" "));
    }
    const researchers=Object.entries(people).map(([id,p])=>({id,...p,text:profileTerms(p)}));
    const funding=researchers.flatMap(p=>p.grants.map(g=>({id:g[0],g,p:p.id,name:g[1],text:norm([p.name,...g].join(" "))})));
    let papers=model.worksLoaded?buildPapers(getWorks()):null;
    const orgList=detail.institutions.map(([id,n])=>({id,n,name:orgs[id][0],type:orgs[id][1],cc:orgs[id][2]}));
    const schoolList=detail.partners.map(([id,n])=>({id,n,name:label(schools[id]),text:norm([id,schools[id].zh,schools[id].name,schools[id].aliases].join(" "))}));
    const coauthors=detail.coauthor.flatMap(([a,b,n,m])=>
      [["regular",n],["large",m]].filter(x=>x[1]>0).map(([team,count])=>({
        id:[team,a,b,""].join("_"),name:people[a].name+" × "+people[b].name,n:count,team,a,b,
      })));
    const tabs=[
      ["people",L("研究档案","Profiles"),researchers],["works",L("论文","Works"),papers||[]],
      ["funding",L("资助","Grants"),funding],["pairs",L("合著组合","Coauthors"),coauthors],["schools",L("院校","Schools"),schoolList],
      ["companies",L("企业","Companies"),orgList.filter(o=>o.type==="company")],
      ["institutes",L("外部机构","Institutions"),orgList.filter(o=>o.type!=="company")],
    ].filter(x=>x[0]==="works"?(papers?papers.length:school.papers||0)>0:x[2].length>0);
    const rows=Object.fromEntries(tabs.map(([id,_,r])=>[id,r]));
    let tab=Object.hasOwn(rows,params.get("tab"))?params.get("tab"):tabs[0][0];
    let field="", q=params.get("search")||"", selection=null, filterIds=null, page=1, sort="", result=[], worksToken=0;
    const size=18;
    const placeholders={people:L("姓名、研究主题或项目","Name, topic or grant"),works:L("标题、DOI、期刊、本校作者或主题","Title, DOI, journal, local author or topic"),
      funding:L("项目、学者、编号或方向","Title, recipient, ID or area")};
    const order=()=>tab==="works"?[["",L("最新发表","Newest")],["cited",L("被引较多","Most cited")],["oldest",L("最早发表","Oldest")]]:
      tab==="funding"?[["",L("最近资助","Recent funding")],["name",L("按标题","Title")]]:
      [["",L("按文献数","Work count")],["name",L("按名称","Name")]];
    const filters=()=>[["",L("全部学科","All fields")],...fids.map(k=>[k,fields[k]]),
      ...(tab==="works"?[["other",fields.other],["large",L("大型团队","Large teams")]]:[])];
    $("#catalog").innerHTML=`<div class="section-row"><h2>${L("研究明细","Records")}</h2>
        <button type="button" id="export-rows" class="plain">${icon("down")}${L("导出筛选结果","Export results")} · CSV</button></div>
      <div class="tabs" id="tabs"></div>
      <div class="tools"><label class="searchbox">${icon("search")}<input type="search" id="record-q" value="${esc(q)}" aria-label="${L("搜索明细","Search records")}"></label>
      <select id="record-field" aria-label="${L("学科或团队规模","Field or team size")}"></select>
      <select id="record-proof" aria-label="${L("来源","Evidence")}">${options([["",L("全部来源","All sources")],["D",L("有院系列名","Department list")],["G",L("有资助记录","Grant record")],["I",evidence.I]],"")}</select>
      <select id="record-sort" aria-label="${L("排序","Sort")}"></select></div>
      <div class="table-meta"><div><b id="match-count" aria-live="polite"></b><button id="clear-records" class="plain" type="button">${L("清除筛选","Reset filters")}</button></div>
        <span id="focus-tag"></span></div><div id="records"></div>`;
    function tabCount(k,r){
      return k==="works"?(papers?papers.length:(school.papers||0)):r.length;
    }
    function controls(){
      $("#tabs").innerHTML=segmented(tabs.map(([k,nm,r])=>[k,nm+" "+num(tabCount(k,r))]),tab,"tab");
      $("#record-q").placeholder=placeholders[tab]||L("搜索名称","Find by name");
      $("#record-field").hidden=!["people","works","funding"].includes(tab);
      $("#record-field").innerHTML=options(filters(),field);
      $("#record-proof").hidden=tab!=="people";
      $("#record-sort").innerHTML=options(order(),sort);
      $("#focus-tag").textContent=selection?selection.title:"";
    }
    function matches(r,term){
      if(filterIds && !filterIds.has(r.id))return false;
      if(field && !(tab==="works"?(field==="large"?r.w[8]>=100:r.f===field):
        tab==="people"?r.fields.includes(field):r.g?.[2]===field))return false;
      if(tab==="people"&&!r.evidence.includes($("#record-proof").value))return false;
      if(!term)return true;
      if(!r.text && tab==="works")r.text=norm([r.w[0],r.w[1],r.w[2],r.w[6],topics[r.w[7]]?.[0],...r.w[9].map(localName)].join(" "));
      return (r.text||norm(r.name)).includes(term)||norm(r.id).includes(term);
    }
    function cmp(a,b){
      if(sort==="name")return a.name.localeCompare(b.name,"en");
      if(tab==="funding")return b.g[6]-a.g[6]||b.g[4]-a.g[4]||a.id.localeCompare(b.id);
      if(tab==="works")return (sort==="cited"?b.n-a.n:0)||(sort==="oldest"?a.w[3].localeCompare(b.w[3]):b.w[3].localeCompare(a.w[3]));
      return b.n-a.n||a.name.localeCompare(b.name,"en");
    }
    const action=(r,type,text)=>`<button type="button" class="record-link" data-id="${esc(r.id)}" data-type="${type}">${esc(text||r.name||r.id)}</button>`;
    function row(r){
      if(tab==="people"){
        const focus=r.topics[0]?topics[r.topics[0][0]][0]:r.grants[0]?.[1];
        return `<article class="record person-record">
          <div class="record-name">${action(r,"person")}<small>${esc(r.campus)}</small></div>
          <div class="field-pills">${pills(r.fields)}</div><div class="theme-text">${esc(focus||L("院系列名","Directory listing"))}</div>
          <div class="status">${tiny(evidence[r.evidence],r.evidence==="I"?"":"profiles")}</div>
          <span class="metric" data-unit="${L("文献","works")}">${num(r.n)}</span></article>`;
      }
      if(tab==="works"){
        const w=r.w;
        const authors=w[9].filter(id=>id.startsWith("A")).map(localName);
        return `<article class="paper-item">
          <div class="pub-meta">${CA.pill(r.f)} <span>${w[3]} · ${esc(w[5])} · ${num(w[4])} ${L("次被引","citations")}</span>
          ${w[8]>=100?tiny(L("大型团队","Large team")):""}</div>
          ${action(r,"paper")}<p>${esc([w[6],topics[w[7]]?.[0]].filter(Boolean).join(" · "))}</p>
          <div class="pub-bottom"><span>${esc(authors.slice(0,7).join(", "))}${authors.length>7?" …":""}</span><div>${pubLinks(w)}</div></div></article>`;
      }
      if(tab==="funding"){
        const g=r.g;
        return `<article class="paper-item"><div class="pub-meta">${CA.pill(g[2])}<span>${esc(g[0])} · ${g[5]}–${g[6]}</span></div>
          ${action(r,"grant")}<div class="pub-bottom"><span>${esc([people[r.p].name,g[8],g[7]].filter(Boolean).join(" · "))}</span><div>${projectLink(g)}</div></div></article>`;
      }
      if(tab==="pairs"){
        return `<article class="record organization-record"><div class="record-name">${action(r,"pair")}</div>
          <span class="metric" data-unit="${L("合著文献","works")}">${num(r.n)}</span>
          ${tiny(r.team==="large"?L("大型团队","Large team"):L("普通合著","Coauthorship"))}</article>`;
      }
      const peer=tab==="schools";
      return `<article class="record organization-record"><div class="record-name">${action(r,peer?"school":"org")}
        <small>${peer?esc(schools[r.id].name):esc([CA.orgNames[r.type],r.cc].filter(Boolean).join(" · "))}</small></div>
        <span class="metric" data-unit="${L("合著文献","shared works")}">${num(r.n)}</span>
        ${peer?`<a href="${url(r.id)}">${L("院校页面","Institution")} →</a>`:external(OA(r.id),"OpenAlex")}</article>`;
    }
    function syncPapers(){
      if(!papers&&model.worksLoaded){
        papers=buildPapers(getWorks());
        rows.works=papers;
      }
    }
    function render(){
      if(tab==="works"&&!model.worksLoaded&&model.ensureWorks){
        const token=++worksToken;
        result=[];
        $("#match-count").textContent=L("正在载入论文…","Loading works…");
        $("#export-rows").disabled=true;
        $("#records").innerHTML=`<p class="wait" role="status">${L("正在载入论文列表…","Loading works…")}</p>`;
        updateQuery({tab:tab===tabs[0][0]?"":tab,search:q});
        model.ensureWorks().then(()=>{
          syncPapers();
          if(token!==worksToken||tab!=="works")return;
          if(selection)filterIds=new Set(forNode(selection).map(w=>w[0]));
          controls();render();
        },err=>{
          if(token!==worksToken||tab!=="works")return;
          $("#match-count").textContent=L("载入失败","Load failed");
          $("#records").innerHTML=`<div class="empty" role="alert"><p>${L("无法载入论文记录。","Could not load works.")} ${esc(err.message)}</p>
            <button type="button" class="soft" data-retry-works>${L("重新加载","Retry")}</button></div>`;
        });
        return;
      }
      if(tab==="works")syncPapers();
      const term=norm(q);
      result=rows[tab].filter(r=>matches(r,term)).sort(cmp);
      page=Math.max(1,Math.min(page,Math.ceil(result.length/size)));
      $("#match-count").textContent=`${num(result.length)} / ${num(rows[tab].length)}`;
      $("#export-rows").disabled=!result.length;
      $("#records").innerHTML=result.length?
        `<div class="records researcher-records">${result.slice((page-1)*size,page*size).map(row).join("")}</div>${pager(result.length,page,size)}`:
        `<div class="empty">${L("没有匹配的记录。请换一个关键词或清除筛选。","No matches. Try another term or clear the filters.")}</div>`;
      updateQuery({tab:tab===tabs[0][0]?"":tab,search:q});
    }
    function change(k,node=null){
      worksToken++;
      tab=k;field=q=sort="";page=1;selection=node;
      filterIds=node&&model.worksLoaded?new Set(forNode(node).map(w=>w[0])):null;
      $("#record-q").value="";$("#record-proof").value="";
      controls();render();
    }
    $("#record-q").oninput=e=>{q=e.target.value;page=1;render();};
    $("#record-field").onchange=e=>{field=e.target.value;page=1;render();};
    $("#record-proof").onchange=()=>{page=1;render();};
    $("#record-sort").onchange=e=>{sort=e.target.value;page=1;render();};
    $("#clear-records").onclick=()=>change(tab);
    $("#tabs").onclick=e=>{const b=e.target.closest("[data-tab]");if(b)change(b.dataset.tab);};
    const go=()=>$("#catalog").scrollIntoView({block:"start",behavior:motion});
    $("#records").onclick=e=>{
      const b=e.target.closest("button");if(!b)return;
      if(b.hasAttribute("data-retry-works")){render();return;}
      if(b.dataset.page){page=Number(b.dataset.page);render();go();return;}
      if(b.dataset.id){
        const type=b.dataset.type,id=b.dataset.id;
        onPick({id,type,title:b.textContent},true);
        $("#panel").scrollIntoView({block:"start",behavior:motion});
      }
    };
    $("#export-rows").onclick=()=>{
      const name=school.slug+"-"+tab;
      if(tab==="works")csv(name,["OpenAlex","DOI","Title","Date","Venue","Type","Field","Topic","Citations","Local authors"],
        result.map(({w,f})=>[OA(w[0]),doi(w[1]),w[2],w[3],w[6],w[5],f,topics[w[7]]?.[0],w[4],w[9].map(localName).join(" | ")]));
      else if(tab==="people")csv(name,["Name","Evidence","Fields","Campus","Works","Projects","Profile","Department","OpenAlex","ORCID"],
        result.map(p=>[p.name,p.evidence,p.fields.join("|"),p.campus,p.n,p.grants.length,p.url,p.sources.join(" | "),p.id.startsWith("A")?OA(p.id):"",p.orcid]));
      else if(tab==="funding")csv(name,["Recipient","ID","Title","Field","Program","Competition","First fiscal year","Last fiscal year","Subject","Department"],
        result.map(r=>[people[r.p].name,...r.g]));
      else if(tab==="pairs")csv(name,["First","Second","Team","Works","Link"],result.map(r=>[people[r.a].name,people[r.b].name,r.team,r.n,new URL(url(school.slug,{item:r.id}),location).href]));
      else csv(name,["Name","Works","Link"],result.map(r=>[r.name,r.n,tab==="schools"?new URL(url(r.id),location).href:OA(r.id)]));
    };
    controls();render();
    return {forNode,showNode(node){change("works",node);go();}};
  }
  CA.catalog=catalog;
})();
