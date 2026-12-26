/* One representative location per institution. Only distinct local authors create an arc. */
(() => {
  "use strict";
  const { $, esc, L, en, label, num, fids, fields, prov, icon, url, condition, motion } = CA;
  const quick = {
    uoft: "Toronto", ubc: "UBC", ucalgary: "Calgary", ualberta: "Alberta", umanitoba: "Manitoba",
    usask: "USask", mcgill: "McGill", uottawa: "Ottawa", dal: "Dalhousie", ulaval: "Laval",
    waterloo: "Waterloo", uvic: "UVic", mun: "Memorial", sfu: "SFU", uqam: "UQAM", queens: "Queen’s",
    western: "Western", unbc: "UNBC", unb: "UNB", york: "York", guelph: "Guelph", mcmaster: "McMaster",
    regina: "Regina", yukon: "Yukon", aurora: "Aurora", arctic: "Nunavut Arctic",
  };
  const cn = {
    uoft: "多伦多", ubc: "UBC", ucalgary: "卡尔加里", ualberta: "阿尔伯塔", umanitoba: "曼尼托巴",
    usask: "萨斯喀彻温", mcgill: "麦吉尔", uottawa: "渥太华", dal: "达尔豪斯",
    ulaval: "拉瓦尔", waterloo: "滑铁卢", uvic: "维多利亚", mun: "纽芬兰纪念", sfu: "西蒙菲莎",
    unbc: "北不列颠哥伦比亚", unb: "新不伦瑞克", york: "约克", guelph: "圭尔夫", mcmaster: "麦克马斯特",
    regina: "里贾纳", yukon: "育空大学", aurora: "极光学院", arctic: "北极学院", western: "西安大略",
  };
  const abbr = s => (en ? quick : cn)[s.slug] || label(s).replace(/大学$/, "").replace(/^University of /, "");
  function makeMap(geo, data, onSelect) {
    const { schools, edges } = data;
    const svg = d3.select("#map");
    const layer = svg.append("g");
    const W = 800, H = 475;
    const project = d3.geoConicConformal().parallels([49, 77]).rotate([96, 0]).center([0, 62])
      .fitExtent([[32, 8], [W - 32, H - 21]], geo);
    const path = d3.geoPath(project);
    const points = Object.values(schools).filter(s => s.xy).map(s => {
      const [x, y] = project(s.xy);
      return { ...s, x, y };
    });
    const lookup = new Map(points.map(s => [s.slug, s]));
    const count = (s, f) => f ? s.fields[f][0] : s.core;
    const edgeWeight = (edge, field) => field ? edge[fids.indexOf(field) + 2] : edge[2] + edge[3] + edge[4];
    const province = layer.append("g").attr("class", "provinces").selectAll("path").data(geo.features)
      .join("path").attr("d", path).attr("data-prov", d => d.properties.code);
    const lineBox = layer.append("g").attr("class", "arc-layer");
    const dotBox = layer.append("g").attr("class", "dot-layer");
    const labelBox = svg.append("g").attr("class", "map-labels").attr("pointer-events", "none");
    const tip = $("#map-tip");
    let current, field = "", candidates, tr = d3.zoomIdentity;
    const weights = new Map();
    const zoom = d3.zoom().scaleExtent([1, 48]).translateExtent([[-70, -45], [W+70, H+45]])
      .extent([[0,0],[W,H]]).filter(e => e.type !== "wheel" || e.ctrlKey || e.metaKey)
      .on("zoom", e => {
        tr = e.transform;
        layer.attr("transform", tr);
        dotBox.selectAll("circle").attr("r", d => radius(d) / tr.k);
        labels();
      });
    svg.call(zoom).on("dblclick.zoom", null);
    function move(t) {
      (motion === "smooth" ? svg.transition().duration(230) : svg).call(zoom.transform, t);
    }
    $("#map-in").onclick = () => svg.call(zoom.scaleBy, 1.65);
    $("#map-out").onclick = () => svg.call(zoom.scaleBy, 1 / 1.65);
    $("#map-fit").onclick = () => move(d3.zoomIdentity);
    const radius = d => d.slug === current?.slug ? 7 : !count(d, field) ? 2.2 :
      2.3 + Math.sqrt(count(d, field) / 1000) * 1.4;
    const point = d => tr.apply([d.x, d.y]);
    function labels() {
      if (!current) return;
      const compact = svg.node().clientWidth < 545;
      const fixed = ["yukon", "aurora", "arctic", "ubc", "ualberta", "usask", "umanitoba", "uoft", "mcgill", "mun", "dal"];
      const keys = [current.slug, ...fixed, ...candidates.map(x => x.s.slug)];
      if (tr.k > 1.6) keys.push(...points.map(s => s.slug));
      const used = [], placed = [];
      for (const key of new Set(keys)) {
        const d = lookup.get(key);
        if (!d) continue;
        const [x, y] = point(d);
        if (x < 1 || x > W || y < 1 || y > H) continue;
        const v = abbr(d);
        if (v.length > 26 && d !== current) continue;
        const text = v.length > 28 ? v.slice(0, 26) + "…" : v;
        const width = (compact ? 1.55 : 1) * Array.from(text).reduce((acc, c) => acc + (c.charCodeAt(0) > 255 ? 13 : 7.5), 9);
        const dirs = x < 315 ? [-1, 1] : [1,-1];
        let chosen;
        for (const dy of (compact ? [-20,29,-51,60] : [-12,20,-31,38,-52,57])) {
          for (const dir of dirs) {
            const dx = Math.abs(dy) < 28 ? 11 : 22;
            const x0 = dir === 1 ? x + dx : x - dx - width, y0 = y + dy - 10;
            const b = [x0,y0-(compact ? 10:0),x0+width,y0+17];
            if (b[0]<1 || b[1]<2 || b[2]>W-5 || b[3]>H-3 || (b[2]>W-(compact?106:60) && b[3]>H-(compact?275:155))) continue;
            if (used.some(r => b[0] < r[2]+3 && b[2] > r[0]-3 && b[1] < r[3]+3 && b[3] > r[1]-3)) continue;
            used.push(b);
            chosen = {key,text,x,y,tx:x0 + 4,ty:y0+13,lx:x + dx*dir,ly:y+dy-2};
            break;
          }
          if (chosen) break;
        }
        if (chosen) placed.push(chosen);
        if (placed.length >= (tr.k > 1.6 ? (compact ? 10 : 21) : (compact ? 8 : 13))) break;
      }
      const groups = labelBox.selectAll("g").data(placed, d => d.key).join(enter => {
        const g = enter.append("g"); g.append("line"); g.append("text"); return g;
      }).attr("class", d => d.key === current.slug ? "picked" : "");
      groups.select("line").attr("x1", d => d.x).attr("x2", d => d.lx)
        .attr("y1", d => d.y).attr("y2", d => d.ly);
      groups.select("text").attr("x", d => d.tx).attr("y", d => d.ty).text(d => d.text);
    }
    function render(k, f, locate = false) {
      current = lookup.get(k) || lookup.get("ucalgary"); field = f;
      weights.clear();
      for (const e of edges) {
        if (e[0] !== current.slug && e[1] !== current.slug) continue;
        const n = edgeWeight(e, f);
        const other = e[0] === current.slug ? e[1] : e[0];
        if (n && lookup.has(other)) weights.set(other, n);
      }
      candidates = [...weights].map(([key,n]) => ({s:lookup.get(key),n}))
        .sort((a,b) => b.n-a.n || a.s.slug.localeCompare(b.s.slug));
      const maxWeight = candidates[0]?.n || 1;
      province.classed("active", g => g.properties.code === current.province);
      lineBox.selectAll("path").data([...candidates].reverse(), d => d.s.slug).join("path")
        .attr("d", ({s}) => {
          const d = Math.hypot(s.x-current.x,s.y-current.y);
          return `M${current.x},${current.y} Q${(current.x+s.x)/2},${(current.y+s.y)/2-Math.min(140, d*0.43)} ${s.x},${s.y}`;
        })
        .attr("class", "route").attr("stroke-width", d => .65 + 2.6 * Math.sqrt(d.n / maxWeight))
        .attr("opacity", d => .16 + .62 * Math.sqrt(d.n / maxWeight));
      const ordered = [...points].sort((a, b) => {
        const rank = s => (s===current?1e7:weights.get(s.slug)?1e5:0) + count(s, f);
        return rank(a) - rank(b);
      });
      dotBox.selectAll("circle").data(ordered, d => d.slug).join("circle")
        .attr("data-school", s => s.slug).attr("cx", s => s.x).attr("cy", s => s.y)
        .attr("class", s => s===current ? "active" : weights.has(s.slug) ? "linked" : count(s,f) ? "other" : "quiet")
        .attr("r", d => radius(d) / tr.k)
        .on("click", (e, s) => { e.stopPropagation(); onSelect(s.slug); })
        .on("pointermove", (e, s) => {
          const host = $("#geo-board").getBoundingClientRect();
          const n = weights.get(s.slug);
          tip.hidden = false;
          tip.innerHTML = `<strong>${esc(label(s))}</strong><br>${esc(s.city || prov(s.province))} · ${num(count(s, f))} ${L("篇","works")}${n ? " · "+num(n)+L(" 篇合著"," shared") : ""}`;
          tip.style.left = Math.max(6, Math.min(host.width - tip.offsetWidth - 7, e.clientX-host.left+10))+"px";
          tip.style.top = Math.max(6,e.clientY-host.top-tip.offsetHeight-14)+"px";
        })
        .on("pointerleave", () => { tip.hidden = true; });
      tip.hidden = true; labels();
      const [x,y] = point(current);
      if (locate || x<0 || x>W || y<0 || y>H) move(d3.zoomIdentity);
      const s = current;
      const pills = fids.map(id => `<div class="field-count f${id}"><span>${fields[id]}</span><b>${num(s.fields[id][0])}</b></div>`).join("");
      const rows = candidates.slice(0,4).map(({s:other,n}) =>
        `<button type="button" data-pick="${other.slug}" class="partner"><span>${esc(label(other))}</span><b>${num(n)}</b></button>`).join("");
      $("#map-card").innerHTML = `<div class="map-focus">
        <div class="minihead">${icon("pin")}${esc(s.city || prov(s.province))} · ${s.province}</div>
        <h2><a href="${url(s.slug)}">${esc(label(s))}</a></h2>
        <p class="quiet-line">${esc(en ? prov(s.province) : s.name)}</p>
        ${s.core ? `<div class="bars">${fids.map(id=>`<i class="f${id}" style="width:${100*s.fields[id][0]/s.core}%"></i>`).join("")}</div><div class="field-grid">${pills}</div>` : `<p>${condition(s)} · ${L("本次未匹配三科论文","No matching work in this snapshot")}</p>`}
        </div>
        <div class="nearby"><div class="small-title"><b>${L("主要合著院校","Frequent partners")}</b><span>${f ? fields[f] : L("三科","All")} · ${L("篇数","Works")}</span></div>
        ${rows || `<p class="note">${L("当前范围内未发现符合条件的跨校合著。","No qualifying cross-institution work in this selection.")}</p>`}</div>
        <a class="primary wide" href="${url(s.slug)}">${s.papers?L("打开研究网络", "Explore research"):L("查看院校资料", "View institution")}${icon("arrow")}</a>`;
    }
    new ResizeObserver(labels).observe(svg.node());
    return {render};
  }
  CA.makeMap = makeMap;
})();
