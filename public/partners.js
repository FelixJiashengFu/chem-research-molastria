/* Official referral URLs only. Leave blank until the program approves MolAstria
   and issues a link. The browser must never contact a partner on page load. */
(() => {
  'use strict';
  const links = {
    paperpal: '',
    scispace: '',
    datacamp: '',
  };
  const id = { paper: 'paperpal', extract: 'scispace', programming: 'datacamp' }[document.body.dataset.section];
  const main = document.querySelector('main');
  if (!main || !links[id] || document.getElementById(id) || window.__MOLASTRIA_DESKTOP__ || window.__CHEM_LOCATION__ || !/^https?:$/.test(location.protocol)) return;

  const en = document.documentElement.lang === 'en';
  const T = (zh, english) => en ? english : zh;
  const offer = {
    paperpal: {
      name: 'Paperpal',
      domains: ['paperpal.com'],
      title: T('投稿前，再读一遍英文摘要', 'One last pass through your abstract'),
      detail: T('用 Paperpal 检查语法和学术措辞。接受修改前，逐一核对化合物名称、单位和结论的语气。例如，不要让“提示”变成“证明”。', 'Use Paperpal to review grammar and phrasing. Check compound names, units and the strength of each claim before accepting edits. “Suggests” and “proves” mean different things.'),
    },
    scispace: {
      name: 'SciSpace',
      domains: ['scispace.com'],
      title: T('找找还有哪些论文做过同类反应', 'Find papers on the same reaction'),
      detail: T('在 SciSpace 里用反应名称和底物关键词查找相关论文。比较收率时，回到原文核对温度、溶剂和测定方法，尤其要分清分离收率和核磁收率。', 'Search SciSpace using the reaction name and substrate. Before comparing yields, check each paper for temperature, solvent and how yield was measured. An isolated yield can differ from an NMR yield.'),
    },
    datacamp: {
      name: 'DataCamp',
      domains: ['datacamp.com', 'datacamp.pxf.io'],
      title: T('用 Python 整理一张实验表', 'Work with experimental data in Python'),
      detail: T('在 DataCamp 学习 pandas，再用一份光谱数据练手。按样品编号和波长分组，计算重复测量的平均吸光度，再为每个样品画出吸收曲线。', 'Practise pandas on DataCamp, then try it on a set of spectra. Group the data by sample and wavelength, average the replicate absorbance readings and plot the spectrum for each sample.'),
    },
  }[id];
  let url;
  try { url = new URL(links[id]); } catch { return; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !offer.domains.some(domain => url.hostname === domain || url.hostname.endsWith('.' + domain))) return;
  const block = document.createElement('aside');
  block.id = id;
  block.className = 'partner-note';
  block.setAttribute('translate', 'no');
  block.setAttribute('aria-labelledby', id + '-heading');
  const add = (tag, text, parent = block) => {
    const el = document.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  };
  add('p', T('推广链接', 'Affiliate link') + ' · ' + offer.name).className = 'partner-label';
  add('h2', offer.title).id = id + '-heading';
  add('p', offer.detail);
  const actions = add('div', '');
  const disclosure = add('p', T('通过这个链接购买付费服务，MolAstria 可能获得佣金。', 'MolAstria may earn a commission if you make a purchase through this link.'), actions);
  disclosure.id = id + '-disclosure';
  const link = add('a', T('访问 ', 'Visit ') + offer.name, actions);
  link.href = url.href;
  link.rel = 'sponsored noopener noreferrer';
  link.target = '_blank';
  link.setAttribute('aria-describedby', disclosure.id);
  const icon = add('i', '', link);
  icon.className = 'ico-ext';
  icon.setAttribute('aria-hidden', 'true');
  main.insertBefore(block, main.querySelector(':scope > .cr-legal'));
})();
