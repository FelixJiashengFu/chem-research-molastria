// Loaded on demand. Keep snapshot metadata with each selection, even across catalogue updates.
export function csvText(rows) {
  const quote = value => {
    let s = String(value ?? '');
    // Quoting a cell alone does not stop a spreadsheet from evaluating a formula.
    if (/^\s*[=+@-]|^[\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return '\uFEFF' + rows.map(row => row.map(quote).join(',')).join('\r\n') + '\r\n';
}

const limit = 8;
function valid(item) {
  if (!item || typeof item.name !== 'string' || !item.name || typeof item.url !== 'string') return false;
  try {
    const url = new URL(item.url);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
  } catch { return false; }
  return ['language', 'license', 'date', 'revision'].every(k => typeof item[k] === 'string') &&
    ['domains', 'platforms'].every(k => Array.isArray(item[k]) && item[k].length === 2 &&
      item[k].every(v => typeof v === 'string')) &&
    Number.isSafeInteger(item.stars) && item.stars >= 0 && typeof item.archived === 'boolean';
}

export function restoreList(raw) {
  const items = new Map();
  try {
    const data = JSON.parse(raw);
    if (Array.isArray(data)) {
      for (const item of data.slice(0, limit)) if (valid(item)) items.set(item.url, item);
    }
  } catch { /* A damaged local entry must not break catalogue searches. */ }
  return items;
}

export function createComparison({ meta, col, t, en, picks, savedKey }) {
  const $ = id => document.getElementById(id);
  const bar = $('compare'), status = $('compare-status');
  let items = new Map(), persistent = true;
  try { items = restoreList(localStorage.getItem(savedKey)); } catch { persistent = false; }
  const node = (tag, text) => {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    return el;
  };
  const action = (label, fn) => {
    const btn = node('button', label);
    btn.type = 'button';
    btn.onclick = fn;
    return btn;
  };
  const sheet = node('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('./compare.css', import.meta.url).href;
  document.head.append(sheet);
  const dialog = node('dialog');
  dialog.id = 'oci-comparison';
  dialog.setAttribute('aria-labelledby', 'compare-title');
  const title = node('h2');
  title.id = 'compare-title';
  const header = node('header');
  const close = action(t('关闭', 'Close'), () => dialog.close());
  header.append(title, close);
  const note = node('p'), content = node('div'), footer = node('footer');
  content.className = 'compare-grid';
  const fields = [
    [t('软件', 'Project'), item => item.name],
    [t('平台', 'Platform'), item => item.platforms[+en]],
    [t('学科', 'Discipline'), item => item.domains[+en]],
    [t('语言', 'Language'), item => item.language],
    [t('许可证', 'License'), item => item.license],
    [t('星标', 'Stars'), item => item.stars || ''],
    [t('已归档', 'Archived'), item => item.archived ? t('是', 'Yes') : t('否', 'No')],
    [t('快照日期', 'Snapshot'), item => item.date],
  ];
  const download = action(t('导出 CSV', 'Export CSV'), () => {
    const rows = [[...fields.map(([name]) => name), 'URL', 'OpenChemIndex revision']];
    for (const item of items.values()) rows.push([...fields.map(([, get]) => get(item)), item.url, item.revision]);
    const link = node('a');
    link.href = URL.createObjectURL(new Blob([csvText(rows)], { type: 'text/csv;charset=utf-8' }));
    link.download = 'MolAstria-OpenChemIndex.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  });
  footer.append(download);
  dialog.append(header, note, content, footer);
  $('oci').append(dialog);

  function render() {
    title.textContent = t('软件对比', 'Compare software') + ' · ' + items.size;
    note.textContent = (persistent
      ? t('清单保存在此浏览器。', 'Saved in this browser. ')
      : t('存储不可用，清单仅在当前页面有效。', 'Storage unavailable. This list lasts until reload. ')) +
      t('每项显示加入时的快照，使用前请核对项目原址的许可。', 'Each entry reflects its saved snapshot. Check licensing at the project source.');
    const table = node('table'), head = node('thead'), row = node('tr'), body = node('tbody');
    for (const [name] of [...fields, [t('操作', 'Action')]]) {
      const th = node('th', name);
      th.scope = 'col';
      row.append(th);
    }
    head.append(row);
    for (const [i, item] of [...items.values()].entries()) {
      const tr = node('tr'), name = node('th'), link = node('a', item.name);
      name.scope = 'row';
      link.href = item.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      name.append(link);
      tr.append(name);
      for (const [label, get] of fields.slice(1)) {
        const cell = node('td', get(item) || '—');
        cell.dataset.label = label;
        tr.append(cell);
      }
      const cell = node('td');
      const remove = action(t('移除', 'Remove'), () => {
        items.delete(item.url);
        save();
        if (!items.size) {
          dialog.close();
          $('query').focus();
          return;
        }
        render();
        content.querySelectorAll('button')[Math.min(i, items.size - 1)].focus();
      });
      remove.setAttribute('aria-label', remove.textContent + ' · ' + item.name);
      cell.append(remove);
      tr.append(cell);
      body.append(tr);
    }
    table.append(head, body);
    content.replaceChildren(table);
  }
  bar.onclick = () => { render(); dialog.showModal(); };

  function sync() {
    bar.textContent = t('查看对比', 'View comparison') + ' (' + items.size + '/' + limit + ')';
    bar.hidden = !items.size;
    for (const [button, row] of picks) {
      const selected = items.has(row[col.url]);
      button.setAttribute('aria-pressed', String(selected));
      button.textContent = (selected ? '✓ ' : '') + t('加入对比', 'Compare');
    }
  }
  function save() {
    try {
      if (items.size) localStorage.setItem(savedKey, JSON.stringify([...items.values()]));
      else localStorage.removeItem(savedKey);
      persistent = true;
    } catch { persistent = false; }
    status.hidden = persistent;
    status.textContent = persistent ? '' : t('清单仅在当前页面有效，请及时导出。', 'This list lasts until reload. Export it before leaving.');
    sync();
    window.MolAstriaWidgets?.announce(bar.textContent);
  }
  function toggle(row) {
    const url = row[col.url];
    if (items.has(url)) items.delete(url);
    else if (items.size === limit) {
      bar.click();
      note.textContent = t('已选满 8 项。移除一项后可继续添加。', 'All 8 slots are full. Remove an entry to add another.');
      return;
    } else {
      const labels = list => [1, 2].map(lang => list.map(a => a[lang]).join(' / '));
      const item = {
        url, name: row[col.name], language: row[col.language] || '', license: row[col.license] || '',
        stars: row[col.stars] || 0, archived: Boolean(row[col.flags] & 1),
        domains: labels(meta.domains.filter((_, i) => row[col.domains] & (1 << i))),
        platforms: labels(row[col.platforms].map(i => meta.platforms[i])),
        date: meta.date.slice(0, 10), revision: meta.revision,
      };
      if (!valid(item)) {
        status.hidden = false;
        status.textContent = t('无法加入，项目记录不完整。', 'Cannot add this incomplete record.');
        return;
      }
      items.set(url, item);
    }
    save();
  }
  return { sync, toggle };
}
