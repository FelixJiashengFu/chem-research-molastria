/* Selection details stay attached to the evidence behind a node. */
(() => {
  "use strict";
  const { $, esc, L, num, label, external, url, pill, pills, norm, evidence, kindNames, sources, tiny, OA, doi }=CA;
  const orgNames={company:L("企业","Company"),healthcare:L("医疗机构","Healthcare"),
    government:L("政府机构","Government"),facility:L("科研设施","Facility"),nonprofit:L("非营利机构","Non-profit")};
  const pubLinks = w => [external(doi(w[1]),"DOI"),external(OA(w[0]),"OpenAlex")].filter(Boolean).join(" · ");
  const tags=xs=>xs.map(x=>`<button class="text-tag" type="button" data-ref="${esc(x[0])}">${esc(x[1])}</button>`).join("");
  const networkLink=(id,heading,v="")=>`<button class="partner" type="button" data-ref="${esc(id)}"><span>${esc(heading)}</span><b>${esc(v)}</b></button>`;
  const projectLink=g=>external("https://www.nserc-crsng.gc.ca/opendata/NSERC_FY"+g[6]+"_Expenditures.csv",L("当年原始 CSV","Source CSV")+" · "+g[6]);
  function inspector(model,onPick,tabs){
    const {school,schools,detail,localName}=model;
    const {people,topics,orgs}=detail;
    const info=$("#info"), grants=new Map();
    const users=Object.keys(people).sort((a,b)=>people[b].n-people[a].n || people[a].name.localeCompare(people[b].name));
    let dictionary=null, peopleOnPaper=null;
    function ensureIndex(){
      if(dictionary||!model.worksLoaded)return Boolean(dictionary);
      const works=model.works||[];
      dictionary=new Map(works.map(w=>[w[0],w]));
      peopleOnPaper=new Map();
      for(const w of works)for(const id of w[9]){
        if(!peopleOnPaper.has(id))peopleOnPaper.set(id,[]);
        peopleOnPaper.get(id).push(w);
      }
      return true;
    }
    for(const [p,d] of Object.entries(people))for(const g of d.grants)grants.set(g[0],[g,p]);
    let vertices=[], current, showToken=0, retryAction=null;
    const identify=id=>{
      if(!id)return null;
      ensureIndex();
      const pair=id.match(/^(regular|large)_(A[0-9]+)_(A[0-9]+)_(26|31|16)?$/);
      if(pair){
        const hasA=Object.hasOwn(people,pair[2])||Object.hasOwn(detail.bylines,pair[2])||peopleOnPaper?.has(pair[2]);
        const hasB=Object.hasOwn(people,pair[3])||Object.hasOwn(detail.bylines,pair[3])||peopleOnPaper?.has(pair[3]);
        if(hasA&&hasB)return {id,type:"pair",title:localName(pair[2])+" × "+localName(pair[3])};
      }
      if(Object.hasOwn(people,id))return {id,type:"person",title:people[id].name};
      if(Object.hasOwn(detail.bylines,id))return {id,type:"byline",title:localName(id)};
      if(Object.hasOwn(topics,id))return {id,type:"topic",title:topics[id][0]};
      if(Object.hasOwn(orgs,id))return {id,type:"org",title:orgs[id][0]};
      if(dictionary?.has(id))return {id,type:"paper",title:dictionary.get(id)[2]||id};
      if(Object.hasOwn(schools,id))return {id,type:"school",title:label(schools[id])};
      if(grants.has(id))return {id,type:"grant",title:grants.get(id)[0][1]};
      return null;
    };
    function render(s,keepScroll=false){
      const prev=keepScroll?info.scrollTop:0;
      info.innerHTML=s;
      info.scrollTop=prev;
    }
    const section=(title,content)=>content?`<div class="info-section"><h4>${title}</h4>${content}</div>`:"";
    const worksLoading=()=>`<p class="note" role="status">${L("正在载入论文记录…","Loading works…")}</p>`;
    const worksError=err=>`<div class="empty" role="alert" style="padding:14px 4px"><p>${L("无法载入论文记录。","Could not load works.")} ${esc(err?.message||"")}</p>
      <button type="button" class="soft" data-retry-inspector>${L("重新加载","Retry")}</button></div>`;
    const summary=w=>`<div class="pub-snippet"><button type="button" data-ref="${w[0]}">${esc(w[2]||w[0])}</button>
        <div class="note">${w[3].slice(0,4)} · ${num(w[4])} ${L("次被引","citations")} · ${pubLinks(w)}</div></div>`;
    function listWorks(rows){
      if(!rows.length)return "";
      const sorted=rows.slice().sort((a,b)=>b[4]-a[4]||b[3].localeCompare(a[3]));
      return section(L("代表论文","Selected works"),sorted.slice(0,3).map(summary).join("")+
        `<button class="plain detail-more" type="button" data-show-papers>${L("查看相关论文","Show linked works")} · ${num(rows.length)} →</button>`);
    }
    const home=()=>{
      const token=++showToken;
      current=null;retryAction=null;
      const top = users.filter(id=>people[id].n).slice(0,6);
      const frequent=detail.top.slice(0,5).map(([id,n])=>networkLink(id,topics[id][0],n)).join("");
      const intro=school.people?L(`${num(school.people)} 份档案中，${num(school.signed)} 份匹配到本校署名论文。点击节点可核对来源。`,
        `${num(school.signed)} of ${num(school.people)} profiles have works at this institution. Select a node for its sources.`)
        :L("本校暂只展示论文署名，无法由此确认作者的任职身份。","The available evidence here is byline metadata. It does not identify faculty.");
      if(top.length){
        render(`<h3 class="minihead">${L("校内概览","At a glance")}</h3><p class="intro">${intro}</p>`+
          section(L("按署名文献数","By work count"),
            top.map(id=>networkLink(id,localName(id),num(people[id].n))).join(""))+
          section(L("常见主题","Frequent topics"),frequent));
        return;
      }
      if(ensureIndex()){
        const ids=[...peopleOnPaper.keys()].filter(id=>id.startsWith("A")).slice(0,6);
        render(`<h3 class="minihead">${L("校内概览","At a glance")}</h3><p class="intro">${intro}</p>`+
          section(L("署名作者","Byline authors"),
            ids.map(id=>networkLink(id,localName(id),num(peopleOnPaper.get(id)?.length))).join(""))+
          section(L("常见主题","Frequent topics"),frequent));
        return;
      }
      render(`<h3 class="minihead">${L("校内概览","At a glance")}</h3><p class="intro">${intro}</p>`+
        section(L("署名作者","Byline authors"),school.papers?worksLoading():"")+
        section(L("常见主题","Frequent topics"),frequent));
      if(school.papers&&model.ensureWorks){
        model.ensureWorks().then(()=>{
          if(token!==showToken||current)return;
          ensureIndex();home();
        },err=>{
          if(token!==showToken||current)return;
          retryAction=home;
          render(`<h3 class="minihead">${L("校内概览","At a glance")}</h3><p class="intro">${intro}</p>`+
            section(L("署名作者","Byline authors"),worksError(err))+
            section(L("常见主题","Frequent topics"),frequent));
        });
      }
    };
    const personContent=(id,p,rows,worksState="ready",err=null)=>{
      const total=p?p.n:rows.length;
      const large=p?(p.large||0):(rows.length-rows.filter(r=>r[8]<100).length);
      const links=p?[external(p.url,L("个人主页","Profile")),external(p.orcid,"ORCID"),
        ...p.sources.filter(u=>u!==p.url).map((u,i)=>external(u,L("院系名录","Directory")+(p.sources.length>1?" "+(i+1):"")))]:[];
      if(id.startsWith("A"))links.push(external(OA(id),"OpenAlex"));
      if(p?.quantum)links.push(`<a href="../../na-quantum-chem-map/#p=${id}">${L("北美量化地图","N. America map")} · ${esc(CA.quantum[p.quantum])} →</a>`);
      const peers=detail.coauthor.filter(([a,b,n])=>(id===a||id===b)&&n>0)
        .map(([a,b,n])=>[id===a?b:a,n]).sort((a,b)=>b[1]-a[1]);
      const teams=detail.coauthor.filter(([a,b,n,m])=>(id===a||id===b)&&m>0)
        .map(([a,b,n,m])=>[id===a?b:a,m]).sort((a,b)=>b[1]-a[1]);
      const sharedLinks=(pairs,kind)=>pairs.slice(0,8).map(([key,n])=>
        `<div class="pair-row"><button type="button" data-ref="${key}">${esc(people[key].name)}</button><button type="button" data-ref="${kind}_${id}_${key}_">${num(n)} ${L("篇","works")} →</button></div>`).join("");
      const near=detail.similar.filter(([a,b])=>id===a||id===b)
        .map(([a,b,n])=>[id===a?b:a,n]).sort((a,b)=>b[1]-a[1]);
      const ntags=(p?.topics || []).slice(0,4).map(([t,n])=>[t,topics[t][0]+" · "+n]);
      const counts=p?.years || [];
      const countSummary=(!p&&worksState!=="ready")?"":
        (total?`<p class="intro">${L(`本校署名 ${num(total)} 篇，大型团队 ${num(large)} 篇。`,`${num(total)} works here, ${num(large)} in large teams.`)}
          ${p?.h!=null?`<span class="mono">h = ${num(p.h)}</span> <small>${L("作者全档案","all works")}</small>`:""}</p>`:`<p class="note">${L("未能可靠匹配本校署名的论文。","No reliable byline match in this snapshot.")}</p>`);
      const worksBlock=worksState==="loading"?section(L("代表论文","Selected works"),worksLoading()):
        worksState==="error"?section(L("代表论文","Selected works"),worksError(err)):
        listWorks(rows);
      return `<div class="field-pills">${p?pills(p.fields):""}${tiny(evidence[p?.evidence||"A"],p?.evidence==="I"?"":"profiles")}</div>
        ${p?.campus?`<p class="note">${esc(p.campus)}</p>`:""}
        <div class="links source-list">${links.filter(Boolean).join("")}</div>
        ${p?.evidence==="I"?`<p class="note">${L("依据持续发表和最近署名推断，未核实职称。","Based on publications and affiliation history. Title unverified.")}</p>`:""}
        ${!p?`<p class="note">${L("只确认本校署名，未核实职称。","Byline evidence only. No appointment is implied.")}</p>`:""}
        ${countSummary}
        ${counts.length&&total?`<div class="year-bars" aria-label="${L("按年发表","Works by year")}">${counts.map((n,i)=>
          `<div title="${2019+i} · ${n}"><span>${n}</span><i style="height:${Math.round(n*45/Math.max(...counts,1))}px"></i><small>${String(2019+i).slice(-2)}</small></div>`).join("")}</div>`:""}
        ${section(L("研究主题","Research topics"),tags(ntags))}
        ${section("NSERC",p?.grants.map(g=>networkLink(g[0],g[1],g[4])).join(""))}
        ${section(L("校内合著 · 篇","Local coauthors · works"),sharedLinks(peers,"regular"))}
        ${section(L("大型团队合著","Large teams"),sharedLinks(teams,"large"))}
        ${worksBlock}
        ${section(L("主题相似度","Topic similarity"),near.slice(0,5).map(([key,n])=>networkLink(key,people[key].name,n.toFixed(2))).join(""))}
        ${section(L("企业合著","Company coauthors"),p?.orgs.filter(([k])=>orgs[k]?.[1]==="company").slice(0,6).map(([key,n])=>networkLink(key,orgs[key][0],n)).join(""))}`;
    };
    function show(node){
      const token=++showToken;
      current=node;retryAction=null;
      const {id,type,title}=node;
      const head=`<button type="button" class="plain detail-back" data-home>← ${L("校内概览","Overview")}</button>
        <span class="minihead">${kindNames[type]}</span><h3 class="info-name">${esc(title)}</h3>`;
      if(type==="pair"){
        const [team,a,b,field]=id.split("_");
        const pairLinks=tags([[a,localName(a)],[b,localName(b)]]);
        const renderPair=(keepScroll=false)=>{
          const rows=tabs.forNode(node);
          render(head+`<p class="note">${team==="large"?L("大型团队","Large teams"):L("少于 100 名署名作者","Fewer than 100 authors")} · ${field?CA.fields[field]+" · ":""}${num(rows.length)} ${L("篇","works")}</p>`+
            pairLinks+listWorks(rows),keepScroll);
        };
        if(ensureIndex()){renderPair();return;}
        render(head+pairLinks+section(L("代表论文","Selected works"),worksLoading()));
        model.ensureWorks?.().then(()=>{
          if(token!==showToken)return;
          ensureIndex();renderPair(true);
        },err=>{
          if(token!==showToken)return;
          retryAction=()=>show(node);
          render(head+pairLinks+section(L("代表论文","Selected works"),worksError(err)),true);
        });
        return;
      }
      if(type==="person"||type==="byline"){
        const p=people[id];
        if(ensureIndex()||(p&&!p.n)){
          render(head+personContent(id,p,peopleOnPaper?.get(id)||[],"ready"));return;
        }
        render(head+personContent(id,p,[],"loading"));
        model.ensureWorks?.().then(()=>{
          if(token!==showToken)return;
          ensureIndex();
          render(head+personContent(id,p,peopleOnPaper.get(id)||[],"ready"),true);
        },err=>{
          if(token!==showToken)return;
          retryAction=()=>show(node);
          render(head+personContent(id,p,[],"error",err),true);
        });
        return;
      }
      if(type==="paper"){
        const renderPaper=(keepScroll=false)=>{
          const w=dictionary?.get(id);
          if(!w){render(head+`<p class="note">${L("未找到该论文记录。","Work record not found.")}</p>`,keepScroll);return;}
          const links=w[9].filter(a=>a.startsWith("A")).map(a=>[a,localName(a)]);
          render(head+`<p class="note">${esc(w[6])} · ${w[3]} · ${num(w[4])} ${L("次被引","citations")}</p>
          <div class="links source-list">${pubLinks(w)}</div>${w[8]>=100?tiny(L("大型合作，作者列表可能截断","Large team, bylines may be truncated")):""}`+
            section(L("本校署名","Local bylines"),tags(links))+
            section(L("研究主题","Primary topic"),w[7]?tags([[w[7],topics[w[7]][0]]]):"")+
            section(L("其他院校","Other institutions"),tags(w[10].map(k=>[k,label(schools[k])]))),keepScroll);
        };
        if(ensureIndex()){renderPaper();return;}
        render(head+worksLoading());
        model.ensureWorks?.().then(()=>{
          if(token!==showToken)return;
          ensureIndex();renderPaper(true);
        },err=>{
          if(token!==showToken)return;
          retryAction=()=>show(node);
          render(head+worksError(err),true);
        });
        return;
      }
      if(type==="grant"){
        const [g,p]=grants.get(id);
        render(head+`<p class="note">${g[0]} · ${esc(g[8])}</p>${pill(g[2])}
          <p class="intro">${L("竞赛年","Competition")} ${g[4]} · ${L("记录财年","Fiscal years")} ${g[5]}–${g[6]}</p>
          ${networkLink(p,people[p].name,"→")}
          <div class="links source-list">${external(sources.nserc,"NSERC")}${projectLink(g)}</div>`);
        return;
      }
      if(type==="school"&&id===school.slug){home();return;}
      const source=type==="topic"?`<p class="note">${esc(topics[id][2])} · ${external(OA(id),"OpenAlex")}</p>`:
        type==="org"?`<p class="note">${esc(orgNames[orgs[id][1]])} · ${esc(orgs[id][2])} · ${external(OA(id),"OpenAlex")}</p>`:
        `<a class="soft" href="${url(id)}">${L("打开院校页面","View institution")} →</a>`;
      const renderLinked=(keepScroll=false)=>{
        const rows=tabs.forNode(node);
        const counts=new Map();
        for(const w of rows)for(const a of w[9]){
          if(!people[a]||type==="org"&&w[11][id]===a)continue;
          counts.set(a,(counts.get(a)||0)+1);
        }
        const strong=[...counts].sort((a,b)=>b[1]-a[1]).slice(0,7);
        render(head+source+`<p class="intro">${num(rows.length)} ${L("篇相关文献","linked works")}</p>`+
          section(L("本校研究人员","Local researchers"),strong.map(([k,n])=>networkLink(k,people[k].name,n)).join(""))+listWorks(rows),keepScroll);
      };
      if(ensureIndex()){renderLinked();return;}
      render(head+source+section(L("代表论文","Selected works"),worksLoading()));
      model.ensureWorks?.().then(()=>{
        if(token!==showToken)return;
        ensureIndex();renderLinked(true);
      },err=>{
        if(token!==showToken)return;
        retryAction=()=>show(node);
        render(head+source+section(L("代表论文","Selected works"),worksError(err)),true);
      });
    }
    function loadItem(id,onResolved){
      const token=++showToken;
      current=null;retryAction=null;
      const head=`<button type="button" class="plain detail-back" data-home>← ${L("校内概览","Overview")}</button>`;
      render(head+worksLoading());
      model.ensureWorks?.().then(()=>{
        if(token!==showToken)return;
        ensureIndex();
        onResolved(identify(id));
      },err=>{
        if(token!==showToken)return;
        retryAction=()=>loadItem(id,onResolved);
        render(head+worksError(err));
      });
    }
    function results(q){
      const needle=norm(q);
      if(!needle){home();return;}
      ensureIndex();
      const bylineKeys=peopleOnPaper?peopleOnPaper.keys():Object.keys(detail.bylines||{});
      const unique=new Set([...vertices.map(v=>v.id),...users,...bylineKeys]);
      const hits=[...unique].map(identify).filter(node=>node&&norm(node.title+" "+node.id).includes(needle));
      render(`<div class="small-title"><b>${num(hits.length)} ${L("项匹配","matches")}</b></div>`+
        hits.slice(0,80).map(node=>networkLink(node.id,node.title,kindNames[node.type])).join("")+
        (hits.length?"":`<p class="note">${L("可在下方明细中搜索论文或资助课题。","Search the lists below for titles or grants.")}</p>`));
    }
    info.onclick=e=>{
      if(e.target.closest("[data-retry-inspector]")){
        if(retryAction)retryAction();
        else if(current)show(current);
        return;
      }
      const v=e.target.closest("[data-ref]");
      if(v)onPick(identify(v.dataset.ref),true);
      if(e.target.closest("[data-show-papers]")&&current){
        if($("#workspace").classList.contains("wideview"))$("#net-full").click();
        tabs.showNode(current);
      }
    };
    return {show,home,results,identify,loadItem,nodes:rows=>{vertices=rows;}};
  }
  Object.assign(CA,{inspector,pubLinks,projectLink,orgNames,networkLink});
})();
