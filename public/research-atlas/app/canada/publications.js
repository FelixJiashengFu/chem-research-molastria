/* The publication index is deliberately separate from the map and people index. */
(() => {
  const { L, esc, label, fields, fids, url, norm, num, external, doi, OA, pill } = CA;
  function publications(data,texts) {
    const cache = new Map();
    const {schools, years}=data;
    let topics;
    const getTopics=()=>topics ||= CA.load("data/topics.json").catch(e=>{topics=null;throw e;});
    async function getYear(year) {
      if (!cache.has(year)) cache.set(year, Promise.all([CA.load(`data/find-${year}.json`),getTopics()])
        .then(([rows,lookup])=>rows.map(([id,d,title,date,c,topic,keys])=>{
          const tag=lookup[topic];
          const text=norm([id,d,title,tag?.[0],tag?.[2]].join(" "));
          return {id,d,title,date,c,keys,text,topic:tag?.[0]||"",field:fids.includes(tag?.[3])?tag[3]:"other"};
        })).catch(e=>{cache.delete(year);throw e;}));
      return cache.get(year);
    }
    async function find({year,region,field,terms,sort,inScope}) {
      const slices=await Promise.all((year?[year]:years.map(String)).map(getYear));
      const match=t=>terms.some(q=>t.includes(q));
      const matches=new Set(Object.keys(texts).filter(k=>match(texts[k])));
      const rows=[];
      for(const slice of slices){
        for(const r of slice){
          if(field&&r.field!==field)continue;
          if(!r.keys.some(k=>inScope(schools[k])&&(!region||schools[k].province===region)))continue;
          if(terms.length&&!match(r.text)&&!r.keys.some(k=>matches.has(k)))continue;
          rows.push(r);
        }
      }
      const newest=(a,b)=>b.date.localeCompare(a.date)||b.c-a.c;
      if(sort==="cited")rows.sort((a,b)=>b.c-a.c||newest(a,b));
      else if(sort==="oldest")rows.sort((a,b)=>a.date.localeCompare(b.date)||b.c-a.c);
      else rows.sort(newest);
      return rows;
    }
    function format(rows,region,inScope) {
      return `<div class="records works-results">${rows.map(r=>{
        const weight=k=>Number(inScope(schools[k]))*2+Number(schools[k].province===region);
        const ks=r.keys.slice().sort((a,b)=>weight(b)-weight(a));
        const links=ks.map(k=>`<a href="${url(k,{item:r.id})}">${esc(label(schools[k]))}</a>`).join(" · ");
        return `<article class="paper-item"><div class="pub-meta">${pill(r.field)}
          <span>${r.date} · ${num(r.c)} ${L("次被引","citations")}</span></div>
          <a class="record-link" href="${url(ks[0],{item:r.id})}">${esc(r.title||r.id)}</a>
          <p>${esc(r.topic)}</p><div class="pub-bottom"><span>${links}</span>
          <div>${[external(doi(r.d),"DOI"),external(OA(r.id),"OpenAlex")].filter(Boolean).join(" · ")}</div></div></article>`;
      }).join("")}</div>`;
    }
    function download(rows){
      CA.csv("canada-works",["title","date","field","topic","institutions","citations","DOI","OpenAlex"],
        rows.map(r=>[r.title,r.date,r.field,r.topic,r.keys.map(k=>schools[k].name).join(" | "),r.c,doi(r.d),OA(r.id)]));
    }
    return {find,format,download};
  }
  CA.publications=publications;
})();
