/* The publication index is deliberately separate from the map and people index. */
(() => {
  const { L, esc, label, fields, fids, url, norm, num, external, doi, OA, pill } = CA;
  function publications(data,texts) {
    const cache = new Map();
    const sortedCache = new Map();
    const {schools, years}=data;
    const schoolList=Object.values(schools);
    const fidsSet=new Set(fids);
    let topics;
    const getTopics=()=>topics ||= CA.load("data/topics.json").catch(e=>{topics=null;throw e;});
    const cmpNewest=(a,b)=>a.date<b.date?1:a.date>b.date?-1:b.c-a.c;
    const cmpOldest=(a,b)=>a.date<b.date?-1:a.date>b.date?1:b.c-a.c;
    const cmpCited=(a,b)=>b.c-a.c||cmpNewest(a,b);
    const rowText=r=>(r.text===null&&(r.text=norm([r.id,r.d,r.title,r.topic,r.sub].join(" "))),r.text);
    async function getYear(year) {
      if (!cache.has(year)) cache.set(year, Promise.all([CA.load(`data/find-${year}.json`),getTopics()])
        .then(([raw,lookup])=>{
          const n=raw.length, out=new Array(n);
          for(let i=0;i<n;i++){
            const row=raw[i], tag=lookup[row[5]], f=tag?tag[3]:"";
            out[i]={id:row[0],d:row[1],title:row[2],date:row[3],c:row[4],keys:row[6],topic:tag?tag[0]||"":"",sub:tag?tag[2]||"":"",text:null,field:fidsSet.has(f)?f:"other"};
          }
          return out;
        }).catch(e=>{cache.delete(year);throw e;}));
      return cache.get(year);
    }
    function getSorted(year, slice, sortKey) {
      const key=`${year}:${sortKey}`;
      let sorted=sortedCache.get(key);
      if(!sorted){
        const cmp=sortKey==="oldest"?cmpOldest:sortKey==="cited"?cmpCited:cmpNewest;
        sorted=slice.slice().sort(cmp);
        sortedCache.set(key,sorted);
      }
      return sorted;
    }
    async function find({year,region,field,terms,sort,inScope,limit}) {
      const sortKey=sort==="cited"?"cited":sort==="oldest"?"oldest":"newest";
      const orderedYears=year?[String(year)]:(sortKey==="newest"?years.slice().reverse():years.slice()).map(String);
      const hasTerms=terms.length>0;
      const allScope=!region&&schoolList.every(inScope);
      const unfiltered=!field&&allScope&&!hasTerms;
      const match=t=>terms.some(q=>t.includes(q));
      const matches=hasTerms?new Set(Object.keys(texts).filter(k=>match(texts[k]))):null;
      const rows=[];
      const appendSlice=(y,slice)=>{
        const ordered=getSorted(y,slice,sortKey);
        if(unfiltered){
          for(let i=0;i<ordered.length;i++)rows.push(ordered[i]);
          return;
        }
        for(const r of ordered){
          if(field&&r.field!==field)continue;
          if(!allScope&&!r.keys.some(k=>inScope(schools[k])&&(!region||schools[k].province===region)))continue;
          if(hasTerms&&!r.keys.some(k=>matches.has(k))&&!match(rowText(r)))continue;
          rows.push(r);
        }
      };
      if(limit>0&&!year&&sortKey!=="cited"&&!hasTerms){
        for(let i=0;i<orderedYears.length;i++){
          const y=orderedYears[i], slice=await getYear(y);
          if(unfiltered&&i===0){
            const ordered=getSorted(y,slice,sortKey);
            if(ordered.length>=limit)return ordered;
            for(let j=0;j<ordered.length;j++)rows.push(ordered[j]);
            continue;
          }
          appendSlice(y,slice);
          if(rows.length>=limit)break;
        }
        return rows;
      }
      const slices=await Promise.all(orderedYears.map(getYear));
      for(let i=0;i<orderedYears.length;i++)appendSlice(orderedYears[i],slices[i]);
      if(sortKey==="cited"&&orderedYears.length>1)rows.sort(cmpCited);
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
