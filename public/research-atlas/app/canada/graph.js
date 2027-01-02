/* Intra-school network views. All weights come from publications or grant records. */
(() => {
  "use strict";
  const { L, $, label, esc, fids, fields, num, motion } = CA;
  const networkNames = {
    main:L("研究人员与主题","People & topics"),topics:L("研究主题","Topics"),
    papers:L("代表论文","Selected works"),coauthor:L("校内合著","Coauthorship"),
    large:L("大型团队合著","Large teams"),cross:L("跨学科合著","Cross-field papers"),
    similarity:L("研究相似度","Topic similarity"),schools:L("跨校合作","Other schools"),
    companies:L("企业合著","Industry coauthorship"),institutes:L("外部研究机构","Other institutions"),
    grants:L("资助项目","Funded projects"),...fields,
  };
  const kindNames = {
    pair:L("共同署名论文","Coauthored works"),person:L("研究档案","Profile"),byline:L("署名作者","Byline author"),
    topic:L("主题","Topic"),paper:L("论文","Work"),org:L("机构","Institution"),
    grant:L("资助项目","Grant"),school:L("学校","School"),
  };
  const descriptions = {
    main:L("彩色圆点表示研究人员，灰色圆点表示主题。实线表示合著，细线连到研究主题。","Coloured nodes are people. Grey nodes are topics. Solid lines show coauthorship and fine lines connect people to topics."),
    topics:L("按文献数显示主要研究主题。每人连接到最多四个主题。","Leading topics by number of works. Each profile connects to up to four topics."),
    papers:L("从被引较多的文献中选取最多 55 篇。选择论文节点可查原始记录。","Up to 55 frequently cited works. Select a work to open its record."),
    coauthor:L("实线连接在同一篇文献中署名本校的两位研究人员。排除 100 人及以上团队。","Lines connect two profiles that listed this institution on the same work. Teams of 100 or more are excluded."),
    large:L("作者列表达到 100 人的合著单列，名单截断会影响覆盖率。","Works with at least 100 listed authors. Truncated lists may miss contributors."),
    cross:L("同篇文献的两位本校作者分属不同学科，排除大型团队。","Coauthors from different subject groups, excluding large teams."),
    similarity:L("连线代表主题分布相似度。须至少共享两个主题，可能从未合著。","Cosine similarity of topic profiles, requiring at least two common topics. A link need not indicate coauthorship."),
    schools:L("按共同论文数连接本校与其他院校。排除单人多重署名和大型团队。","Shared works with different authors, excluding large teams. Includes eligible other-field works."),
    companies:L("按论文中不同作者的单位识别企业合著。它不能证明商业合同、资助或创业关系。","Company links require a different author on the paper. They do not establish contracts, funding or spin-offs."),
    institutes:L("其他作者署名的医疗、非营利、政府机构和研究设施，排除大型团队。","Healthcare, non-profit, government and research facilities on other authors’ bylines, excluding large teams."),
    grants:L("连接 NSERC 资助项目与记录中的项目负责人。相同项目的历年拨款只计一次。","NSERC projects and named recipients. Annual instalments are combined."),
  };
  const bump=(map,k,n=1)=>map.set(k,(map.get(k)||0)+n);
  const rank=map=>[...map.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
  const pairCode=(a,b)=>[a,b].sort().join("|");
  const ink={ person:"var(--fir)",byline:"var(--fir-lit)",topic:"var(--axis)",paper:"var(--corp)",grant:"var(--a-mat)",org:"var(--corp)",school:"var(--fir)" };
  const fieldInk={26:"var(--math)",31:"var(--phys)",16:"var(--chem)"};
  const hasSignedProfiles=detail=>Object.values(detail.people||{}).some(p=>p.n>0);
  const needsWorks=(model,view)=>["papers","26","31","16"].includes(view)||(["main","topics"].includes(view)&&!hasSignedProfiles(model.detail));
  function network(model, view) {
    const { school, detail, schools, works, localName } = model;
    const { people, topics, coauthor }=detail;
    const nodes=new Map(), edges=new Map();
    const person=(id,weight,field)=>{
      if (!id || id.startsWith("#")) return null;
      const p=people[id];
      return node(id,p?"person":"byline",localName(id),weight??p?.n??1,field||p?.fields[0]);
    };
    function node(id,type,title,n=1,field="") {
      if (!nodes.has(id)) nodes.set(id,{id,type,title,n,field,color:fieldInk[field]||ink[type],degree:0});
      return id;
    }
    function connect(a,b,n,kind){
      if (!a||!b||a===b||!nodes.has(a)||!nodes.has(b))return;
      const code=pairCode(a,b);
      if (edges.has(code))return;
      edges.set(code,{source:a,target:b,n,kind});
      nodes.get(a).degree++; nodes.get(b).degree++;
    }
    const centre = ()=>node(school.slug,"school",label(school),school.core);
    const topicNode = (id,n)=>node(id,"topic",topics[id]?.[0]||id,n);
    const workNode = rec=>node(rec[0],"paper",rec[2]||rec[0],rec[4]||1);
    const addPair=(a,b,v,k)=>connect(person(a),person(b),v,k);
    const allCollabs = ["coauthor","cross","large"].includes(view);
    let caption=descriptions[view], limited=false;
    if (allCollabs) {
      for(const [a,b,n,m] of coauthor){
        const size=view==="large"?m:n;
        if (!size || (view==="cross" && people[a].fields.some(f=>people[b].fields.includes(f))))continue;
        addPair(a,b,size,view);
      }
    } else if(view==="similarity"){
      for(const [a,b,s]of detail.similar)addPair(a,b,s,view);
    } else if(view==="schools"){
      const hub=centre();
      for(const [key,n]of detail.partners)connect(hub,node(key,"school",label(schools[key]),n),n,view);
    } else if(view==="companies"||view==="institutes"){
      const industry=view==="companies";
      const rows=detail.institutions.filter(([id])=>(detail.orgs[id][1]==="company")===industry);
      const keep=rows.slice(0,90);
      limited=rows.length>keep.length;
      for(const [id,n]of keep)node(id,"org",detail.orgs[id][0],n);
      if(industry||rows.length){
        const hub=centre();
        for(const [id,n]of keep)connect(hub,id,n,view);
      }
    } else if(view==="grants"){
      for(const [p,x]of Object.entries(people)){
        for(const g of x.grants)connect(person(p,x.grants.length),node(g[0],"grant",g[1],1),1,"grant");
      }
    } else {
      const field=fids.includes(view)?view:"";
      if(field)caption=L("依据论文主分类划分。主题线反映署名论文，学科之间可能交叉。","Uses primary fields on publications. A person may publish in several fields.");
      if(!field && view!=="papers" && !Array.isArray(works) && hasSignedProfiles(detail)){
        const names=new Map();
        for(const [id,p]of Object.entries(people))if(p.n>0)names.set(id,p.n);
        const topicCounts=new Map(detail.top||[]);
        const ranking=rank(names);
        const cap=view==="topics"?160:420;
        limited=ranking.length>cap;
        for(const [id,n]of ranking.slice(0,cap))person(id,n,"");
        const chosen=new Set(nodes.keys());
        if(view!=="topics"){
          for(const [a,b,n]of coauthor){
            if(n>0&&chosen.has(a)&&chosen.has(b))connect(a,b,n,"coauthor");
          }
        }
        for(const id of chosen){
          const list=(people[id].topics||[]).slice().sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
          const capTopics=view==="topics"?4:(names.size>180?1:2);
          for(const [tid,n]of list.slice(0,capTopics))connect(id,topicNode(tid,topicCounts.get(tid)||n),n,"topic");
          if(view!=="topics" && names.size>180)for(const [tid,n]of list.slice(1,3)){
            if((topicCounts.get(tid)||0)>=15 && n>1)connect(id,topicNode(tid,topicCounts.get(tid)),n,"topic");
          }
        }
      } else {
        const listWorks=works||[];
        let subset=field?listWorks.filter(w=>topics[w[7]]?.[3]===field):listWorks;
        const score=w=>w[4];
        if(view==="papers"){
          const named=subset.filter(w=>w[9].some(id=>people[id]));
          subset=(named.length?named:subset).slice().sort((a,b)=>score(b)-score(a)||b[3].localeCompare(a[3])).slice(0,55);
        }
        const names=new Map(), fallback=new Map(), related=new Map(), cluster=new Map(), topicCounts=new Map();
        for(const w of subset){
          for(const id of w[9]){
            if(id.startsWith("#"))continue;
            bump(fallback,id);
            if(people[id])bump(names,id);
          }
          if(w[7])bump(topicCounts,w[7]);
        }
        const useFallback=names.size===0;
        if(useFallback)caption=L("显示作品署名与主题。作者身份和职称未经院系名录确认。","Bylines and topics. These names do not establish faculty appointments.");
        const ranking=rank(useFallback?fallback:names);
        const cap=view==="topics"?160:420;
        limited=ranking.length>cap;
        for(const [id,n]of ranking.slice(0,cap))person(id,n,field);
        const chosen=new Set(nodes.keys());
        for(const w of subset){
          const local=w[9].filter(id=>chosen.has(id));
          if(view==="papers"){
            const pid=workNode(w);
            for(const id of local)connect(id,pid,1,"paper");
            if(!local.length&&w[7])connect(pid,topicNode(w[7],topicCounts.get(w[7])),1,"topic");
            continue;
          }
          for(const id of local){
            if(!w[7])continue;
            if(!related.has(id))related.set(id,new Map());
            bump(related.get(id),w[7]);
          }
          if(w[8]<100 && view!=="topics"){
            for(let i=0;i<local.length;i++)for(let j=0;j<i;j++)bump(cluster,pairCode(local[i],local[j]));
          }
        }
        if(view!=="papers"){
          for(const [key,n]of cluster){const [a,b]=key.split("|");connect(a,b,n,"coauthor");}
          for(const [id,weights]of related){
            const list=rank(weights);
            const capTopics=view==="topics"?4:(names.size>180?1:2);
            for(const [tid,n]of list.slice(0,capTopics))connect(id,topicNode(tid,topicCounts.get(tid)),n,"topic");
            if(view!=="topics" && names.size>180)for(const [tid,n]of list.slice(1,3)){
              if(topicCounts.get(tid)>=15 && n>1)connect(id,topicNode(tid,topicCounts.get(tid)),n,"topic");
            }
          }
          if(!nodes.size){
            for(const w of subset.slice(0,55)){
              const id=workNode(w);
              if(w[7])connect(id,topicNode(w[7],topicCounts.get(w[7])),1,"topic");
            }
          }
          if(view==="topics" && related.size<2){
            for(const w of subset.slice(0,25)){
              if(w[7])connect(workNode(w),topicNode(w[7],topicCounts.get(w[7])),1,"topic");
            }
          }
        }
      }
    }
    const verts=[...nodes.values()], lines=[...edges.values()];
    const max=Math.log1p(Math.max(1,...verts.map(v=>v.n)));
    for(const v of verts){
      const rel=Math.log1p(Math.max(1,v.n))/max;
      v.r=v.id===school.slug?14:v.type==="topic"?3.2+rel*3.6:(verts.length<36?5:2.8)+rel*5.1;
      v.priority=(v.type==="person"?50:v.type==="byline"?20:0)+Math.sqrt(v.n)+Math.sqrt(v.degree)*4;
    }
    if(limited)caption+=" "+L("为便于阅读，图中只显示高频节点，明细保留全部记录。","High-frequency nodes are shown in the graph. Full records are in the lists.");
    return {verts,lines,caption};
  }
  function graph(model, onPick, onReady) {
    const svg=d3.select("#net"), viewBox=$("#graph-board");
    const WIDTH=780, HEIGHT=494;
    const layer=svg.append("g");
    const linkLayer=layer.append("g").attr("class","graph-links");
    const nodeLayer=layer.append("g").attr("class","graph-points");
    const labelLayer=svg.append("g").attr("class","graph-labels").attr("pointer-events","none");
    const tooltip=$("#network-tip");
    let cur, graphNodes, graphLinks, chosen="", hover="", trans=d3.zoomIdentity;
    let neighbours=new Map(), layoutKey="",idMap=new Map(), paintToken=0;
    const zoom=d3.zoom().scaleExtent([.48,16]).extent([[0,0],[WIDTH,HEIGHT]])
      .filter(e=>e.type!=="wheel"||e.ctrlKey||e.metaKey)
      .on("zoom",e=>{trans=e.transform;layer.attr("transform",trans);annotate();});
    svg.call(zoom).on("dblclick.zoom",null);
    const move=t=>(motion==="smooth"?svg.transition().duration(190):svg).call(zoom.transform,t);
    $("#net-in").onclick=()=>svg.call(zoom.scaleBy,1.5);
    $("#net-out").onclick=()=>svg.call(zoom.scaleBy,2/3);
    $("#net-fit").onclick=()=>move(d3.zoomIdentity);
    function clearStatus(){viewBox.querySelector(".graph-status")?.remove();}
    function setStatus(html,role="status"){
      clearStatus();
      const box=document.createElement("div");
      box.className="graph-status";
      box.setAttribute("role",role);
      box.style.cssText="position:absolute;inset:0;display:grid;place-items:center;padding:20px;background:color-mix(in srgb,var(--surface) 88%,transparent);z-index:3";
      box.innerHTML=html;
      viewBox.appendChild(box);
    }
    function annotate(){
      if(!cur)return;
      const named=[];
      const small=viewBox.clientWidth<560;
      const font=small?21:12;
      const active=hover||chosen;
      const list=cur.verts.slice().sort((a,b)=>Number(b.id===active)-Number(a.id===active)||b.priority-a.priority);
      for(const v of list){
        const [x,y]=trans.apply([v.x,v.y]);
        if(x<0||x>WIDTH||y<0||y>HEIGHT)continue;
        const cap=small?16:v.id===active?42:23;
        const text=v.title.length>cap?v.title.slice(0,cap-1)+"…":v.title;
        const w=Array.from(text).reduce((s,c)=>s+(c.charCodeAt(0)>255?font:font*.56),8);
        for(const sign of [-1,1]){
          const lx=Math.max(5,Math.min(WIDTH-w-5,x-w/2));
          const ly=y+sign*(v.r*trans.k+font*.9);
          if(ly<font||ly>HEIGHT-6||named.some(p=>Math.abs(p.ly-ly)<font+7 && p.lx<lx+w+4 && p.lx+p.w+4>lx))continue;
          named.push({id:v.id,lx,ly,w,text,active:v.id===active});
          break;
        }
        if(named.length>(small?4:12)+Math.min(14,Math.floor(trans.k*2)))break;
      }
      labelLayer.selectAll("text").data(named,n=>n.id).join("text").attr("x",n=>n.lx+3)
        .attr("y",n=>n.ly+font*.34).attr("class",n=>n.active?"selected":"")
        .style("font-size",font+"px").text(n=>n.text);
    }
    function focus(id){
      if(!cur||!graphNodes)return;
      const has=idMap.has(id), linked=neighbours.get(id);
      graphNodes.attr("opacity",n=>!has||n.id===id||linked?.has(n.id)?1:.22)
        .classed("selected",n=>n.id===id);
      graphLinks.attr("opacity",e=>!has?e.base:(e.source.id===id||e.target.id===id ? .92 : .06));
      annotate();
    }
    function select(id,pan=false){
      chosen=id;
      if(!cur)return;
      focus(hover||id);
      const v=idMap.get(id);
      if(v&&pan){
        const [x,y]=trans.apply([v.x,v.y]);
        if(x<22||x>WIDTH-22||y<25||y>HEIGHT-25)
          move(d3.zoomIdentity.translate(WIDTH/2,HEIGHT/2).scale(trans.k).translate(-v.x,-v.y));
      }
    }
    function paintNow(view){
      clearStatus();
      if($("#net-export"))$("#net-export").disabled=false;
      cur=network(model,view);
      const {verts,lines,caption}=cur;
      idMap=new Map(verts.map(n=>[n.id,n]));neighbours=new Map(verts.map(n=>[n.id,new Set()]));
      for(const e of lines){
        neighbours.get(e.source).add(e.target);neighbours.get(e.target).add(e.source);
        e.base=e.kind==="topic" ? .33 : e.kind==="similarity" ? .4 : .47;
      }
      $("#net-caption").textContent=caption;
      $("#net-count").textContent=L(`${num(verts.length)} 个节点 · ${num(lines.length)} 条连线`,`${num(verts.length)} nodes · ${num(lines.length)} links`);
      const n=verts.length;
      const hub=verts.find(v=>v.id===model.school.slug);
      if(hub){hub.fx=WIDTH/2;hub.fy=HEIGHT/2;}
      const radius=n>250?14:n>75?23:43;
      const groupX={26:-.19,16:.19,31:0},groupY={26:-.12,16:-.12,31:.18};
      const sim=d3.forceSimulation(verts).stop()
        .force("links",d3.forceLink(lines).id(n=>n.id)
          .distance(e=>radius*(e.kind==="topic"?1.7:1.2)+16/(1+Math.log1p(e.n)))
          .strength(e=>e.kind==="topic" ? .34 : .55))
        .force("charge",d3.forceManyBody().strength(n>250?-32:-55).theta(1.05))
        .force("place-x",d3.forceX(v=>(.5+(groupX[v.field]||0))*WIDTH).strength(.06))
        .force("place-y",d3.forceY(v=>(.5+(groupY[v.field]||0))*HEIGHT).strength(.08))
        .force("avoid",d3.forceCollide(v=>v.r+2.4).iterations(2));
      sim.tick(n>340?78:112);
      const xRange=d3.extent(verts,d=>d.x), yRange=d3.extent(verts,d=>d.y);
      const sx=d3.scaleLinear().domain(xRange).range([46,WIDTH-46]);
      const sy=d3.scaleLinear().domain(yRange).range([28,HEIGHT-32]);
      if(n<8){
        verts.forEach((v,i)=>{
          const a=i*2*Math.PI/n;
          v.x=WIDTH/2+(n>1?Math.cos(a)*166:0);v.y=HEIGHT/2+(n>1?Math.sin(a)*130:0);
        });
      }else for(const v of verts){v.x=sx(v.x);v.y=sy(v.y);}
      const refresh=()=>{
        graphLinks.attr("x1",e=>e.source.x).attr("y1",e=>e.source.y).attr("x2",e=>e.target.x).attr("y2",e=>e.target.y);
        graphNodes.attr("cx",v=>v.x).attr("cy",v=>v.y);annotate();
      };
      graphLinks=linkLayer.selectAll("line").data(lines).join("line").on("click",null)
        .attr("class",e=>"edge-"+e.kind).attr("stroke-width",e=>Math.min(3.8,.77+Math.log1p(e.n)*.5));
      graphLinks.filter(e=>["coauthor","cross","large"].includes(e.kind))
        .classed("evidence-edge",true).on("click",(event,e)=>{
          const subject=fids.includes(view) ? view : "";
          const team=e.kind==="large"?"large":"regular";
          onPick({type:"pair",id:[team,e.source.id,e.target.id,subject].join("_"),
            title:e.source.title+" × "+e.target.title});
        });
      graphNodes=nodeLayer.selectAll("circle").data(verts,n=>n.id).join("circle")
        .attr("data-node",v=>v.id).attr("r",v=>v.r).attr("fill",v=>v.color)
        .attr("aria-label",v=>v.title).attr("role","button")
        .attr("tabindex",(v,i)=>n<45||i===0?0:-1)
        .on("click",(event,v)=>onPick(v))
        .on("keydown",(e,v)=>{
          if(e.key==="Enter"||e.key===" "){e.preventDefault();onPick(v);}
          if(e.key==="ArrowRight"||e.key==="ArrowLeft"){
            e.preventDefault();
            graphNodes.nodes()[(v.index+(e.key==="ArrowRight"?1:-1)+n)%n]?.focus();
          }
        })
        .on("focus",(e,v)=>{hover=v.id;focus(hover);})
        .on("blur",()=>{hover="";focus(chosen);})
        .on("pointerenter",(e,v)=>{hover=v.id;focus(hover);})
        .on("pointermove",(e,v)=>{
          const r=viewBox.getBoundingClientRect();
          tooltip.hidden=false;
          tooltip.innerHTML=`<b>${esc(v.title)}</b><br>${kindNames[v.type]} · ${num(v.degree)} ${L("条连线","links")}`;
          tooltip.style.left=Math.max(6,Math.min(r.width-tooltip.offsetWidth-5,e.clientX-r.left+8))+"px";
          tooltip.style.top=Math.max(5,e.clientY-r.top-tooltip.offsetHeight-10)+"px";
        })
        .on("pointerleave",()=>{tooltip.hidden=true;hover="";focus(chosen);})
        .call(d3.drag().clickDistance(4).on("drag",(e,v)=>{v.x=e.x;v.y=e.y;refresh();}));
      tooltip.hidden=true;hover="";
      svg.interrupt().call(zoom.transform,d3.zoomIdentity);
      refresh();focus(chosen);
      const legend=[];
      for(const f of fids)if(verts.some(n=>n.field===f))legend.push(CA.pill(f));
      for(const [type,name]of Object.entries(kindNames)){
        if(!verts.some(n=>n.type===type&&!n.field))continue;
        legend.push(`<span class="subject"><i style="--dot:${ink[type]}"></i>${name}</span>`);
      }
      $("#net-legend").innerHTML=legend.join("");
      if(onReady)onReady(cur.verts);
    }
    function paint(view){
      const token=++paintToken;
      layoutKey=view;
      clearStatus();
      if(needsWorks(model,view)&&!model.worksLoaded&&model.ensureWorks){
        cur=null;idMap=new Map();neighbours=new Map();
        linkLayer.selectAll("line").remove();
        nodeLayer.selectAll("circle").remove();
        labelLayer.selectAll("text").remove();
        tooltip.hidden=true;hover="";
        $("#net-count").textContent=L("正在载入论文…","Loading works…");
        $("#net-legend").innerHTML="";
        $("#net-caption").textContent=fids.includes(view)?L("依据论文主分类划分。主题线反映署名论文，学科之间可能交叉。","Uses primary fields on publications. A person may publish in several fields."):(descriptions[view]||"");
        if($("#net-export"))$("#net-export").disabled=true;
        setStatus(`<p class="wait" style="padding:12px">${L("正在载入论文与作者署名…","Loading works and bylines…")}</p>`);
        model.ensureWorks().then(()=>{
          if(token!==paintToken)return;
          paintNow(view);
        },err=>{
          if(token!==paintToken)return;
          $("#net-count").textContent=L("载入失败","Load failed");
          setStatus(`<div class="empty" style="padding:12px"><p>${L("无法载入论文记录。","Could not load works.")} ${esc(err.message)}</p>
            <button type="button" class="soft" data-retry-graph>${L("重新加载","Retry")}</button></div>`,"alert");
          const retry=viewBox.querySelector("[data-retry-graph]");
          if(retry)retry.onclick=()=>paint(view);
        });
        return;
      }
      paintNow(view);
    }
    function download(){
      if(!cur)return;
      CA.csv(model.school.slug+"-"+layoutKey,["source_id","source","target_id","target","kind","weight"],
        cur.lines.map(e=>[e.source.id,e.source.title,e.target.id,e.target.title,e.kind,e.n]));
    }
    new ResizeObserver(annotate).observe(viewBox);
    return {paint,select,download,nodes:()=>cur?.verts || []};
  }
  Object.assign(CA,{graph,network,needsWorks,networkNames,kindNames});
})();
